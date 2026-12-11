package com.vidlyrics.studio.export

import android.graphics.Bitmap
import android.graphics.Canvas
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMuxer
import com.vidlyrics.core.*
import com.vidlyrics.studio.media.*
import com.vidlyrics.studio.render.AndroidTextMeasurer
import com.vidlyrics.studio.render.FramePainter
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.CancellationException

data class RenderOutcome(val file: File? = null, val error: AppError? = null, val cancelled: Boolean = false) {
    val ok: Boolean get() = file != null && error == null
}

typealias RenderProgress = (framesDone: Long, framesTotal: Long, etaSeconds: Long, phase: RenderPhase) -> Unit

/** Use the same frame state and painter as preview. No unverified or degraded MP4 is delivered. */
class VideoExporter {
    fun render(project: Project, audioFile: File?, analysis: AudioAnalysis?, voiceoverFile: File?, output: File,
               painter: FramePainter, onProgress: RenderProgress = { _, _, _, _ -> },
               shouldCancel: () -> Boolean = { false }): RenderOutcome {
        if (shouldCancel()) {
            output.delete()
            return RenderOutcome(cancelled = true)
        }
        val settings = project.export
        val plan = deliveryPlan(project) { id ->
            (id == project.audio?.assetId && audioFile?.isFile == true) ||
                (id == project.voiceover?.assetId && voiceoverFile?.isFile == true) ||
                (id == project.design.background.assetId && painter.hasArtwork(project))
        }
        val dir = requireNotNull(output.parentFile)
        val device = probeDelivery(settings, plan, dir.usableSpace)
        if (device.errors.isNotEmpty()) {
            output.delete()
            return RenderOutcome(error = AppError("PREFLIGHT", "Review delivery settings", device.errors.first(),
                recovery = listOf(RecoveryRoute.LOWER_RESOLUTION, RecoveryRoute.SHORTER_RANGE)))
        }
        var audioTemp: File? = null
        var verified = false
        var stage = "prepare audio"
        try {
            checkCancelled(shouldCancel)
            if (plan.routes.audible) {
                onProgress(0, plan.frames, plan.estimate.etaSeconds, RenderPhase.PREPARING)
                audioTemp = File.createTempFile("edit-audio-", ".m4a", dir)
                val intro = project.design.intro.takeIf { it.enabled }?.durationUs ?: 0L
                val bodySamples = samplesAt(settings.rangeEndUs) - samplesAt(settings.rangeStartUs)
                encodeAac(audioTemp, checkNotNull(device.audioEncoder), settings.audioBitrate, shouldCancel) { sink ->
                    val zero = FloatArray(4096)
                    fun silence(samples: Long) {
                        var remaining = samples
                        while (remaining > 0) {
                            val n = minOf(remaining, zero.size.toLong()).toInt()
                            sink(zero, n); remaining -= n
                        }
                    }
                    silence(samplesAt(intro))
                    streamBodyMix(audioFile, voiceoverFile, plan.routes, settings.rangeStartUs, settings.rangeEndUs, dir, shouldCancel, sink)
                    silence(samplesAt(plan.durationUs) - bodySamples - samplesAt(intro))
                }
            }
            stage = "encode video"
            renderFrames(project, analysis, audioTemp, output, painter, plan, checkNotNull(device.videoEncoder), onProgress, shouldCancel)
            stage = "verify the finished MP4"
            onProgress(plan.frames, plan.frames, 0, RenderPhase.VALIDATING)
            checkCancelled(shouldCancel)
            verifyMp4(output, settings, plan)
            checkCancelled(shouldCancel)
            verified = true
            return RenderOutcome(file = output)
        } catch (_: CancellationException) {
            return RenderOutcome(cancelled = true)
        } catch (error: AudioDecodeException) {
            return RenderOutcome(error = error.error)
        } catch (error: Exception) {
            return RenderOutcome(error = AppError("RENDER_FAILED", "Couldn't $stage",
                error.message ?: "Your project is unchanged. Try a lower resolution or a shorter range.",
                recovery = listOf(RecoveryRoute.LOWER_RESOLUTION, RecoveryRoute.SHORTER_RANGE, RecoveryRoute.RETRY)))
        } catch (oom: OutOfMemoryError) {
            return RenderOutcome(error = AppError("RENDER_OOM", "The device ran out of memory", "Try a 720p proof or a shorter range.",
                recovery = listOf(RecoveryRoute.LOWER_RESOLUTION), technical = oom.message))
        } finally {
            audioTemp?.delete()
            if (!verified) output.delete()
        }
    }

    private fun renderFrames(project: Project, analysis: AudioAnalysis?, audio: File?, output: File,
                             painter: FramePainter, plan: DeliveryPlan, encoder: String,
                             progress: RenderProgress, cancelled: () -> Boolean) {
        val settings = project.export
        val (width, height, fps) = Triple(settings.width, settings.height, settings.fps)
        val scene = buildScene(project, BuildSceneOptions(durationUs = settings.rangeEndUs - settings.rangeStartUs,
            offsetUs = settings.globalOffsetUs - settings.rangeStartUs, width = width, height = height, fps = fps,
            spectrum = analysis?.spectrum, beatGrid = analysis?.beatGrid, sourceStartUs = settings.rangeStartUs))
        val measure = AndroidTextMeasurer.factory(project.design.typography.fontStack)
        val codec = MediaCodec.createByCodecName(encoder)
        var muxer: MediaMuxer? = null
        var surface: android.view.Surface? = null
        var egl: EglBridge? = null
        var bitmap: Bitmap? = null
        var audioSource: MediaExtractor? = null
        val audioBuffer = if (audio != null) ByteBuffer.allocateDirect(64 * 1024) else null
        var audioTrack = -1
        var videoTrack = -1
        var muxing = false
        var running = false
        val info = MediaCodec.BufferInfo()
        val aacInfo = MediaCodec.BufferInfo()
        val startedAt = System.nanoTime()

        fun copyAudio(upToUs: Long) {
            val reader = audioSource ?: return
            val buffer = checkNotNull(audioBuffer)
            while (reader.sampleTime in 0..upToUs) {
                checkCancelled(cancelled)
                buffer.clear()
                val count = reader.readSampleData(buffer, 0)
                if (count < 0) break
                aacInfo.set(0, count, reader.sampleTime,
                    if (reader.sampleFlags and MediaExtractor.SAMPLE_FLAG_SYNC != 0) MediaCodec.BUFFER_FLAG_KEY_FRAME else 0)
                buffer.position(0); buffer.limit(count)
                checkNotNull(muxer).writeSampleData(audioTrack, buffer, aacInfo)
                reader.advance()
            }
        }
        fun drain(timeoutUs: Long): Boolean {
            while (true) {
                checkCancelled(cancelled)
                when (val index = codec.dequeueOutputBuffer(info, timeoutUs)) {
                    MediaCodec.INFO_TRY_AGAIN_LATER -> return false
                    MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                        val writer = checkNotNull(muxer)
                        check(!muxing) { "Video encoder changed format twice." }
                        videoTrack = writer.addTrack(codec.outputFormat)
                        audioSource?.let { audioTrack = writer.addTrack(it.getTrackFormat(0)) }
                        writer.start(); muxing = true
                    }
                    else -> if (index >= 0) {
                        val done = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                        try {
                            if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                                check(muxing)
                                val buffer = checkNotNull(codec.getOutputBuffer(index))
                                buffer.position(info.offset); buffer.limit(info.offset + info.size)
                                copyAudio(info.presentationTimeUs)
                                checkNotNull(muxer).writeSampleData(videoTrack, buffer, info)
                            }
                        } finally { codec.releaseOutputBuffer(index, false) }
                        if (done) return true
                    }
                }
            }
        }
        try {
            if (audio != null) {
                audioSource = MediaExtractor()
                audioSource.setDataSource(audio.absolutePath)
                require(audioSource.trackCount == 1 && audioSource.getTrackFormat(0).getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_AUDIO_AAC)
                audioSource.selectTrack(0)
            }
            muxer = MediaMuxer(output.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            codec.configure(videoFormat(settings), null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
            surface = codec.createInputSurface()
            codec.start(); running = true
            egl = EglBridge(surface, width, height)
            bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bitmap)
            progress(0, plan.frames, plan.estimate.etaSeconds, RenderPhase.RENDERING)
            for (frame in 0 until plan.frames) {
                checkCancelled(cancelled)
                val time = Time.frameToUs(frame, fps)
                painter.draw(canvas, computeFrameState(scene, time, measure), scene, project)
                egl.render(bitmap, time * 1_000)
                drain(0)
                if (frame % 10 == 0L || frame == plan.frames - 1) {
                    val elapsed = (System.nanoTime() - startedAt) / 1_000_000_000.0
                    val eta = (elapsed / (frame + 1) * (plan.frames - frame - 1)).toLong()
                    progress(frame + 1, plan.frames, eta, RenderPhase.RENDERING)
                }
            }
            codec.signalEndOfInputStream()
            var eos = false
            repeat(500) { if (!eos) eos = drain(10_000L) }
            check(eos && muxing) { "Video encoder did not finish." }
            progress(plan.frames, plan.frames, 0, RenderPhase.MUXING)
            copyAudio(Long.MAX_VALUE)
            muxer.stop()
            muxing = false
        } finally {
            if (muxing) runCatching { muxer?.stop() }
            runCatching { muxer?.release() }
            runCatching { audioSource?.release() }
            runCatching { egl?.release() }
            if (running) runCatching { codec.stop() }
            runCatching { codec.release() }
            runCatching { surface?.release() }
            bitmap?.recycle()
        }
    }
}
