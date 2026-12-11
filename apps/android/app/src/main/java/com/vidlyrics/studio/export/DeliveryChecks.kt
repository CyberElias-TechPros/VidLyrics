package com.vidlyrics.studio.export

import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import com.vidlyrics.core.*
import com.vidlyrics.studio.media.MIX_RATE
import java.io.File
import kotlin.math.abs

internal data class DeviceDelivery(val videoEncoder: String?, val audioEncoder: String?, val errors: List<String>)

internal fun videoFormat(settings: ExportSettings): MediaFormat = MediaFormat.createVideoFormat(
    codecMime(settings.codec), settings.width, settings.height).apply {
    setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
    setInteger(MediaFormat.KEY_BIT_RATE, settings.videoBitrate)
    setInteger(MediaFormat.KEY_FRAME_RATE, settings.fps)
    setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 2)
}

internal fun probeDelivery(settings: ExportSettings, plan: DeliveryPlan, availableBytes: Long): DeviceDelivery {
    if (plan.errors.isNotEmpty()) return DeviceDelivery(null, null, plan.errors)
    val encoders = runCatching { MediaCodecList(MediaCodecList.REGULAR_CODECS) }.getOrNull()
    val video = runCatching { encoders?.findEncoderForFormat(videoFormat(settings)) }.getOrNull()
    val audio = if (plan.routes.audible) runCatching {
        encoders?.findEncoderForFormat(aacFormat(settings.audioBitrate))
    }.getOrNull() else null
    val errors = buildList {
        if (video == null) add("This device reports no ${settings.codec.wire.uppercase()} encoder for ${settings.width}×${settings.height} at ${settings.fps} fps. Try a 720p H.264 proof.")
        if (plan.routes.audible && audio == null) add("This device reports no AAC encoder for the selected audio bitrate.")
        val voiceBytes = if (plan.routes.voice) samplesForSpace(plan.durationUs) * 2 else 0
        if (availableBytes < plan.estimate.outputBytes * 2 + voiceBytes + 32L * 1024 * 1024) add("Free storage or choose a shorter, lower-resolution range.")
    }
    return DeviceDelivery(video, audio, errors)
}

private fun samplesForSpace(us: Long) = us * MIX_RATE / 1_000_000L

/** Read the actual muxed file, after stop(), before any public save/share. */
internal fun verifyMp4(file: File, settings: ExportSettings, plan: DeliveryPlan) {
    require(file.isFile && file.length() > 0) { "The video file is empty." }
    val extractor = MediaExtractor()
    try {
        extractor.setDataSource(file.absolutePath)
        var video = 0
        var audio = 0
        for (index in 0 until extractor.trackCount) {
            val format = extractor.getTrackFormat(index)
            val mime = format.getString(MediaFormat.KEY_MIME).orEmpty()
            when {
                mime.startsWith("video/") -> {
                    video++
                    require(mime == codecMime(settings.codec)) { "The delivered video codec did not match the selected codec." }
                    require(format.getInteger(MediaFormat.KEY_WIDTH) == settings.width &&
                        format.getInteger(MediaFormat.KEY_HEIGHT) == settings.height) { "The delivered video dimensions did not match the cut." }
                }
                mime.startsWith("audio/") -> {
                    audio++
                    require(mime == MediaFormat.MIMETYPE_AUDIO_AAC) { "The delivered audio is not AAC." }
                }
                else -> error("Unexpected track in the MP4.")
            }
            val duration = format.getLong(MediaFormat.KEY_DURATION)
            val tolerance = maxOf(100_000L, 2 * 1_000_000L / settings.fps)
            require(duration > 0 && abs(duration - plan.durationUs) <= tolerance) { "The delivered ${mime.substringBefore('/')} duration did not match the cut." }
            extractor.selectTrack(index)
            extractor.seekTo(0, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
            require(extractor.sampleTime >= 0 && extractor.sampleTrackIndex == index) { "The MP4 contains an empty track." }
            extractor.unselectTrack(index)
        }
        require(video == 1 && audio == (if (plan.routes.audible) 1 else 0)) {
            "The MP4 does not contain the expected video and audio tracks."
        }
    } finally { extractor.release() }
}
