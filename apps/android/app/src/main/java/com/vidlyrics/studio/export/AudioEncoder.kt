package com.vidlyrics.studio.export

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import com.vidlyrics.studio.media.MIX_RATE
import com.vidlyrics.studio.media.checkCancelled
import com.vidlyrics.studio.media.sampleTime
import java.io.File
import java.nio.ByteOrder
import kotlin.math.min

internal fun aacFormat(bitrate: Int): MediaFormat = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, MIX_RATE, 1).apply {
    setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
    setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
    setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16 * 1024)
}

/** Encode audio to a small disk-backed M4A before video. No codec thread can deadlock the other track. */
internal fun encodeAac(file: File, encoderName: String, bitrate: Int, cancelled: () -> Boolean,
                       write: (sink: (FloatArray, Int) -> Unit) -> Unit) {
    val codec = MediaCodec.createByCodecName(encoderName)
    var muxer: MediaMuxer? = null
    var track = -1
    var running = false
    var muxStarted = false
    var frames = 0L
    val info = MediaCodec.BufferInfo()
    fun drain(timeout: Long): Boolean {
        checkCancelled(cancelled)
        while (true) {
            when (val index = codec.dequeueOutputBuffer(info, timeout)) {
                MediaCodec.INFO_TRY_AGAIN_LATER -> return false
                MediaCodec.INFO_OUTPUT_FORMAT_CHANGED -> {
                    check(!muxStarted) { "AAC encoder changed its output format twice." }
                    track = checkNotNull(muxer).addTrack(codec.outputFormat)
                    checkNotNull(muxer).start()
                    muxStarted = true
                }
                else -> if (index >= 0) {
                    val end = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                    try {
                        if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                            check(muxStarted)
                            val data = checkNotNull(codec.getOutputBuffer(index))
                            data.position(info.offset); data.limit(info.offset + info.size)
                            checkNotNull(muxer).writeSampleData(track, data, info)
                        }
                    } finally { codec.releaseOutputBuffer(index, false) }
                    if (end) return true
                }
            }
        }
    }
    fun inputBuffer(): Int {
        repeat(500) {
            checkCancelled(cancelled)
            val index = codec.dequeueInputBuffer(10_000)
            if (index >= 0) return index
            drain(0)
        }
        error("AAC encoder stopped accepting samples.")
    }
    try {
        muxer = MediaMuxer(file.absolutePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        codec.configure(aacFormat(bitrate), null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        codec.start(); running = true
        write { samples, count ->
            var sent = 0
            while (sent < count) {
                val index = inputBuffer()
                val data = checkNotNull(codec.getInputBuffer(index)).order(ByteOrder.LITTLE_ENDIAN)
                data.clear()
                val n = min(data.remaining() / 2, count - sent)
                check(n > 0)
                for (i in sent until sent + n) {
                    val value = samples[i].takeIf(Float::isFinite) ?: 0f
                    data.putShort((value.coerceIn(-1f, 1f) * 32767f).toInt().toShort())
                }
                codec.queueInputBuffer(index, 0, n * 2, sampleTime(frames), 0)
                frames += n
                sent += n
                drain(0)
            }
        }
        check(frames > 0) { "No audio samples were produced." }
        codec.queueInputBuffer(inputBuffer(), 0, 0, sampleTime(frames), MediaCodec.BUFFER_FLAG_END_OF_STREAM)
        var finished = false
        repeat(500) { if (!finished) finished = drain(10_000) }
        check(finished && muxStarted) { "AAC encoder did not finish." }
        muxer.stop()
        muxStarted = false
    } finally {
        if (muxStarted) runCatching { muxer?.stop() }
        runCatching { muxer?.release() }
        if (running) runCatching { codec.stop() }
        runCatching { codec.release() }
    }
}
