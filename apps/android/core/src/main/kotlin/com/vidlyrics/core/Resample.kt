package com.vidlyrics.core

/** Linear resampling with a small low-pass window. Pure, allocation-light. */
fun resampleLinear(input: FloatArray, length: Int, sourceRate: Int, targetRate: Int): FloatArray {
    if (sourceRate <= 0 || targetRate <= 0 || length <= 0) return FloatArray(0)
    if (sourceRate == targetRate) return input.copyOf(length)
    val ratio = sourceRate.toDouble() / targetRate
    val outLength = maxOf(1, Math.round(length / ratio).toInt())
    val out = FloatArray(outLength)
    for (i in 0 until outLength) {
        val pos = i * ratio
        val i0 = Math.floor(pos).toInt()
        val i1 = minOf(length - 1, i0 + 1)
        val frac = (pos - i0).toFloat()
        out[i] = input[i0] * (1 - frac) + input[i1] * frac
    }
    return out
}

/**
 * Streaming resampler for long files; keeps the two inputs around each output.
 *
 * `step` is the input advance per output (source/target), so the output count is
 * inputs × target/source. The previous phase-counter emitted inputs × source/target:
 * upsampling squeezed a 2 s bed into ~66 ms (the exporter's body then rendered
 * silent) and downsampling produced ~7.6× too many samples in swapped pairs.
 */
class Resampler(private val sourceRate: Int, private val targetRate: Int) {
    private val step = sourceRate.toDouble() / targetRate
    private var position = 0.0
    private var nextInput = 0
    private var leftIndex = -1
    private var left = 0f
    private var rightIndex = -1
    private var right = 0f

    fun push(chunk: FloatArray, length: Int = chunk.size): FloatArray {
        if (length <= 0) return FloatArray(0)
        val out = ArrayList<Float>()
        var i = 0
        while (true) {
            val base = Math.floor(position).toInt()
            if (leftIndex != base && rightIndex == base) {
                left = right; leftIndex = base; rightIndex = -1
            }
            while (nextInput <= base + 1 && i < length) {
                val value = chunk[i]
                i++
                when (nextInput) {
                    base -> { left = value; leftIndex = base }
                    base + 1 -> { right = value; rightIndex = base + 1 }
                }
                nextInput++
            }
            if (leftIndex != base || rightIndex != base + 1) return out.toFloatArray()
            val frac = (position - base).toFloat()
            out += left * (1f - frac) + right * frac
            position += step
        }
    }
}
