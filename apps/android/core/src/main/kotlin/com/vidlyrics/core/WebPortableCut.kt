package com.vidlyrics.core

internal fun unsupported(feature: String): Nothing = throw ProjectValidationException(listOf(
    "Android cannot preserve $feature. Open this cut on the web, or remove that feature and save a new portable project."))

private val duckDefaults = jObj("enabled" to jBool(true), "amount" to jNum(0.35), "attackUs" to jNum(120_000), "releaseUs" to jNum(300_000))

/** Normalize only fields with an explicit native equivalent or a known no-op default. */
internal fun prepareWebCut(raw: JsonValue): JsonValue {
    val source = raw.asObject ?: throw IllegalArgumentException("Invalid portable cut.")
    val design = raw.get("design")
    val gaps = unsupportedProjectFeatures(raw)
    if (gaps.isNotEmpty()) unsupported(gaps.joinToString(", "))
    if (raw.get("audioCues")?.asArray != emptyList<JsonValue>()) unsupported("that audio track layout")
    if (raw.get("characters")?.asArray != emptyList<JsonValue>()) unsupported("character artwork presets")
    if (raw.get("export")?.string("codec") != "h264") {
        throw IllegalArgumentException("Select H.264 on the web before transferring this cut to Android.")
    }
    if (design?.get("motion")?.string("enter") in setOf("zoom", "spring", "wordCascade")) unsupported("this entrance animation")
    // 'solid' is the native default word fill: strip it so requireNoLostFields
    // sees no unknown key. Any other fill style is a web-only render mode.
    design?.obj("typography")?.string("fill")?.let { fill -> if (fill != "solid") unsupported("this word fill style") }
    val buses = raw.obj("audioBuses") ?: unsupported("these audio buses")
    if (buses.keys != setOf("music", "dialogue", "ambience", "sfx")) unsupported("these audio buses")
    val neutral = jObj("gain" to jNum(1), "muted" to jBool(false), "solo" to jBool(false))
    for ((role, value) in buses) {
        val bus = value.asObject ?: unsupported("these audio buses")
        if (JsonValue.Obj(bus - "ducking") != neutral || (role != "music" && "ducking" in bus)) unsupported("custom audio buses")
        bus["ducking"]?.let { duck ->
            val values = duck.asObject ?: unsupported("custom music ducking")
            val enabled = duck.get("enabled")?.asBoolean ?: unsupported("custom music ducking")
            if (JsonValue.Obj(values + ("enabled" to jBool(true))) != duckDefaults) unsupported("custom music ducking")
            val voice = raw.get("voiceover")
            if (enabled && raw.get("audio")?.asObject != null && voice?.bool("enabled") == true &&
                voice.double("speechGain") > 0 && voice.double("musicGain") > 0) {
                throw IllegalArgumentException("Turn off music ducking on the web before transferring a cut that mixes song and narration.")
            }
        }
    }
    val lyrics = raw.obj("lyrics") ?: throw IllegalArgumentException("The portable project is missing its timeline.")
    val lines = raw.get("lyrics")?.get("lines")?.asArray ?: throw IllegalArgumentException("The portable project is missing its scenes.")
    val nativeLines = lines.map { line ->
        val fields = line.asObject ?: throw IllegalArgumentException("Invalid portable lyric line.")
        if ((line.get("speaker") ?: JsonValue.Null) !in listOf(JsonValue.Null, jStr("A"), jStr("B"))) unsupported("this speaker label")
        if (!fields.containsKey("scene")) return@map line
        val scene = line.obj("scene") ?: unsupported("these scene settings")
        // Only caption layout and empty sprite arrays are no-ops. Reject unknown fields before decoding.
        if (scene.any { (key, value) -> key != "narration" && !(key == "layout" && value.asString == "caption") &&
                !(key == "sprites" && value.asArray?.isEmpty() == true) }) unsupported("advanced scene settings")
        val narration = scene["narration"]
        JsonValue.Obj(if (narration == null) fields - "scene" else fields + ("scene" to jObj("narration" to narration)))
    }
    // Non-empty effect stacks were refused by unsupportedProjectFeatures above;
    // an empty `effects: []` is a known no-op, stripped here so requireNoLostFields
    // sees a project the native renderer can reproduce exactly.
    val designFields = design?.asObject
    val cleanedDesign = designFields?.let { d ->
        var out = d
        if ("effects" in out) out = out - "effects"
        val typo = out["typography"]?.asObject
        if (typo != null && "fill" in typo) out = out + ("typography" to JsonValue.Obj(typo - "fill"))
        out
    }
    val fields = (if (cleanedDesign != null && cleanedDesign != designFields)
        source + ("design" to JsonValue.Obj(cleanedDesign))
    else source) - setOf("audioBuses", "audioCues", "characters") + mapOf(
        "formatVersion" to jNum(PROJECT_FORMAT_VERSION), "lyrics" to JsonValue.Obj(lyrics + ("lines" to jArr(nativeLines))))
    val voice = raw.obj("voiceover")
    return JsonValue.Obj(if (voice?.get("voiceIdB") == JsonValue.Null) fields +
        ("voiceover" to JsonValue.Obj(voice - "voiceIdB")) else fields)
}

internal fun adjustWebCut(project: Project, raw: JsonValue): Project {
    // Native v2 uses ARGB hex; the web uses RGBA hex. Keep both legacy renderers' ordering.
    fun colour(token: String): String {
        val argb = portableColor(token) ?: unsupported("a colour value (use hex, rgb or rgba colours)")
        val value = token.trim()
        return if (value.startsWith('#') && value.length in setOf(5, 9)) "#${argb.toUInt().toString(16).padStart(8, '0')}" else token
    }
    val t = project.design.typography
    val bg = project.design.background
    val design = project.design.copy(typography = t.copy(color = colour(t.color), activeColor = colour(t.activeColor),
        shadowColor = colour(t.shadowColor), outlineColor = colour(t.outlineColor)),
        background = bg.copy(colors = bg.colors.map(::colour)), accent = project.design.accent?.let(::colour))
    val lys = project.lyrics.copy(lines = project.lyrics.lines.map { line ->
        line.copy(style = line.style.copy(color = line.style.color?.let(::colour)))
    })
    val settings = project.export
    val body = bodyDurationUs(project)
    if (isStoryboard(project) && (project.audio?.durationUs ?: 0) > body) {
        throw IllegalArgumentException("The web music bed extends past the storyboard. Shorten the bed before transferring to Android.")
    }
    val cards = cardDurationUs(project)
    val full = body + cards
    val end = if (settings.rangeStartUs == 0L && settings.rangeEndUs == 0L && full > 0) maxOf(1_000_000L, full) else settings.rangeEndUs
    val isFull = settings.rangeStartUs == 0L && end == full
    if ((cards > 0 && !isFull) || end > full || (end > 0 && end - settings.rangeStartUs < 200_000L) || settings.rangeStartUs > end) {
        throw IllegalArgumentException("This export range cannot be transferred to Android. Set the range to the full timeline when using cards, or choose a range of at least 200 ms inside the cut.")
    }
    val voice = project.voiceover
    val current = voice != null && settings.globalOffsetUs == 0L && voice.sourceSignature == webNarrationSignature(project, raw)
    if (voice?.enabled == true && !current) {
        throw IllegalArgumentException("Regenerate the web narration with a zero global offset before transferring, or remove it from the cut.")
    }
    val intro = project.design.intro.takeIf { it.enabled }?.durationUs ?: 0
    return project.copy(design = design, lyrics = lys, voiceover = voice?.copy(sourceSignature = if (current) narrationSignature(project) else "portable-stale"),
        ui = project.ui.copy(lastPlayheadUs = maxOf(0, project.ui.lastPlayheadUs - intro)),
        export = settings.copy(rangeEndUs = if (isFull) body else end))
}

/** Web v9 FNV-1a signs UTF-16 cue IDs, spoken text, and integer starts. */
private fun webNarrationSignature(project: Project, raw: JsonValue): String {
    val lines = raw.get("lyrics")?.array("lines").orEmpty()
    val voiceB = project.voiceover?.voiceIdB?.webTrim()?.takeIf(String::isNotEmpty)
    var hash = 0x811c9dc5u
    fun add(value: String) { for (ch in value) hash = (hash xor ch.code.toUInt()) * 0x01000193u }
    if (voiceB != null) add("vb:$voiceB\u001d")
    var hasLine = false
    project.lyrics.lines.forEachIndexed { index, line ->
        val spoken = if (lines[index].get("scene") == null) line.text else line.narration?.webTrim()
            ?: line.text.webTrim().let { if (isInstrumentalMarker(it)) "" else it }
        if (spoken.webTrim().isNotEmpty()) {
            if (hasLine) add("\u001e")
            add("${line.id}\u001f$spoken\u001f${line.start}")
            if (voiceB != null && line.speaker == "B") add("\u001fB")
            hasLine = true
        }
    }
    return hash.toString(16).padStart(8, '0')
}

private fun String.webTrim(): String = trim { it == '\uFEFF' || (it.isWhitespace() && it !in '\u001C'..'\u001F') }
