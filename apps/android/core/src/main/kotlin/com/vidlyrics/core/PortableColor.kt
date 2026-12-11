package com.vidlyrics.core

import kotlin.math.roundToInt

private val cssRgb = Regex("""^(rgb|rgba)\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(\d+(?:\.\d*)?|\.\d+)\s*)?\)$""", RegexOption.IGNORE_CASE)
private val cssHex = Regex("[a-fA-F0-9]{3,8}")

/** Convert shared CSS colour tokens to Android ARGB without rewriting the cut. */
fun portableColor(raw: String): Int? {
    val value = raw.trim()
    if (value.equals("transparent", ignoreCase = true)) return 0
    if (value.startsWith('#')) {
        val digits = value.drop(1)
        if (!cssHex.matches(digits)) return null
        val hex = if (digits.length in 3..4) digits.map { "$it$it" }.joinToString("") else digits
        if (hex.length != 6 && hex.length != 8) return null
        val n = hex.toLong(16).toInt()
        return if (hex.length == 6) n or 0xff000000.toInt() else (n ushr 8) or (n shl 24)
    }
    val parts = cssRgb.matchEntire(value)?.groupValues ?: return null
    val partsAlpha = parts[5]
    if (parts[1].equals("rgba", ignoreCase = true) != partsAlpha.isNotEmpty()) return null
    val a = if (partsAlpha.isEmpty()) 1.0 else partsAlpha.toDoubleOrNull()?.takeIf { it in 0.0..1.0 } ?: return null
    val (r, g, b) = parts.subList(2, 5).map { it.toInt() }
    if (r > 255 || g > 255 || b > 255) return null
    return ((255 * a).roundToInt() shl 24) or (r shl 16) or (g shl 8) or b
}

/** Android v2 stores eight-digit hex in ARGB order; keep legacy colours intact. */
fun nativePaintColor(raw: String): Int? {
    val value = raw.trim()
    return if (value.length == 9 && value.startsWith('#') && cssHex.matches(value.drop(1))) {
        value.drop(1).toLong(16).toInt()
    } else portableColor(value)
}
