package com.vidlyrics.studio.media

import com.vidlyrics.core.AudioRoutes
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CancellationException
import kotlin.math.min

internal const val MIX_RATE = 44_100
internal fun samplesAt(us: Long): Long = us * MIX_RATE / 1_000_000L
internal fun sampleTime(frames: Long): Long = frames * 1_000_000L / MIX_RATE
internal fun checkCancelled(cancelled: () -> Boolean) {
    if (cancelled()) throw CancellationException("Operation cancelled")
}

/** Seekable, bounded-memory PCM scratch format, also playable via Media3. */
internal class PcmWaveWriter(file: File) : AutoCloseable {
    private val out = RandomAccessFile(file, "rw")
    private val buffer = ByteBuffer.allocate(16_384).order(ByteOrder.LITTLE_ENDIAN)
    var frames: Long = 0
        private set

    init { out.setLength(0); out.seek(44) }

    fun write(samples: FloatArray, count: Int) {
        require(count in 0..samples.size)
        var offset = 0
        while (offset < count) {
            val n = min(count - offset, buffer.capacity() / 2)
            buffer.clear()
            for (i in offset until offset + n) {
                val value = samples[i].takeIf(Float::isFinite) ?: 0f
                buffer.putShort((value.coerceIn(-1f, 1f) * 32767f).toInt().toShort())
            }
            out.write(buffer.array(), 0, 2 * n)
            offset += n
        }
        frames += count
    }

    fun silenceUntil(target: Long) {
        if (target <= frames) return
        // A new file extended by seek/setLength reads as zero on Android's app storage.
        out.setLength(44 + target * 2)
        out.seek(44 + target * 2)
        frames = target
    }

    override fun close() {
        out.use {
            val bytes = Math.toIntExact(frames * 2)
            val header = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
            header.put("RIFF".toByteArray(Charsets.US_ASCII)).putInt(36 + bytes)
                .put("WAVEfmt ".toByteArray(Charsets.US_ASCII)).putInt(16)
                .putShort(1).putShort(1).putInt(MIX_RATE).putInt(MIX_RATE * 2).putShort(2).putShort(16)
                .put("data".toByteArray(Charsets.US_ASCII)).putInt(bytes)
            out.seek(0); out.write(header.array())
        }
    }
}

/** Deliver exactly one sample clock for voice and music, including gaps or a shorter bed. */
internal fun streamBodyMix(audio: File?, voice: File?, routes: AudioRoutes, startUs: Long, endUs: Long,
                           scratchDir: File, cancelled: () -> Boolean, sink: (FloatArray, Int) -> Unit) {
    val length = (samplesAt(endUs) - samplesAt(startUs)).coerceAtLeast(0)
    if (length == 0L) return
    val voicePcm = if (routes.voice) File.createTempFile("voice-pcm-", ".wav", scratchDir) else null
    try {
        if (voicePcm != null) PcmWaveWriter(voicePcm).use { writer ->
            val info = decodeMono(requireNotNull(voice), writer::write, cancelled, MIX_RATE, startUs, endUs)
            checkCancelled(cancelled)
            require(info.framesDecoded > 0) { "Narration could not be decoded in this range." }
        }
        voicePcm?.let { RandomAccessFile(it, "r") }.use { speech ->
            speech?.seek(44)
            val pcm = ByteArray(16_384)
            val voiceSamples = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN)
            var offset = 0L
            fun mix(samples: FloatArray, count: Int, gain: Float) {
                checkCancelled(cancelled)
                val n = min(count.toLong(), length - offset).toInt()
                if (n <= 0) return
                val remainingBytes = speech?.let { it.length() - it.filePointer } ?: 0L
                val spoken = min(remainingBytes / 2, n.toLong()).toInt()
                if (spoken > 0) speech!!.readFully(pcm, 0, spoken * 2)
                voiceSamples.rewind()
                for (i in 0 until n) {
                    val speechValue = if (i < spoken) voiceSamples.getShort() / 32768f * routes.voiceGain else 0f
                    samples[i] = (samples[i] * gain + speechValue).coerceIn(-1f, 1f)
                }
                sink(samples, n)
                offset += n
            }
            if (routes.master) {
                val info = decodeMono(requireNotNull(audio), { samples, count -> mix(samples, count, routes.musicGain) },
                    cancelled, MIX_RATE, startUs, endUs)
                checkCancelled(cancelled)
                require(info.framesDecoded > 0) { "The original audio could not be decoded in this range." }
            }
            val tail = FloatArray(8192)
            while (offset < length) mix(tail, tail.size, 0f)
        }
    } finally { voicePcm?.delete() }
}
