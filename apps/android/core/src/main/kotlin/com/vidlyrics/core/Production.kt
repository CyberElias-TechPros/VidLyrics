package com.vidlyrics.core

import java.security.MessageDigest
import java.text.BreakIterator
import java.util.Locale
import kotlin.math.ceil

const val MAX_DRAFT_TEXT = 200_000
const val MAX_DRAFT_DURATION_US = 1_200_000_000L
const val SCRIPT_GAP_US = 180_000L

/** Recipes only create editable cuts. They never authorize a render. */
sealed interface DraftSource {
    data class Song(val text: String, val fileName: String? = null, val keepCurrentLyrics: Boolean = false) : DraftSource
    data class Script(val text: String) : DraftSource
    data class Spec(val text: String) : DraftSource
    data object Current : DraftSource
}

data class DraftCut(val project: Project, val notes: List<String> = emptyList())

fun isStoryboard(project: Project): Boolean = project.lyrics.source in setOf(LyricSource.SCRIPT, LyricSource.SPEC)

/** Build a new cut without writing files, touching the editor, or modifying the previous cut. */
fun composeDraft(base: Project, source: DraftSource, soundtrack: AudioMeta? = null): DraftCut {
    val notes = mutableListOf<String>()
    val fresh = base.copy(audio = soundtrack ?: base.audio, voiceover = null,
        export = base.export.copy(globalOffsetUs = 0, rangeStartUs = 0, rangeEndUs = 0))
    val cut = when (source) {
        DraftSource.Current -> base.copy(audio = soundtrack ?: base.audio)
        is DraftSource.Song -> {
            val duration = fresh.audio?.durationUs ?: error("Choose the original recording for this song.")
            if (source.keepCurrentLyrics) {
                require(!isStoryboard(base) && base.lyrics.lines.isNotEmpty()) { "Add lyrics before using the Song recipe." }
                notes += "Kept the current lyric lines and timings. Check sync against the selected recording."
                fresh.copy(export = fresh.export.copy(globalOffsetUs = base.export.globalOffsetUs))
            } else {
                checkDraftText(source.text)
                val parsed = parseLyrics(source.fileName ?: "lyrics.txt", source.text)
                require(parsed.format != LyricFormat.PROJECT && parsed.lines.isNotEmpty()) {
                    parsed.warnings.firstOrNull() ?: "Choose a supported lyric file or paste lyrics."
                }
                require(parsed.lines.size <= 5000 && parsed.lines.none { it.text.length > 4000 }) {
                    "Use at most 5,000 lyric lines and 4,000 characters per line."
                }
                notes += parsed.warnings
                val (lines, sections) = if (parsed.lines.any { it.start != null }) {
                    // Match by source position, not by text. Repeated choruses have distinct timestamps.
                    val timed = parsed.lines.filter { it.start != null && it.text.isNotBlank() }.sortedBy { it.start }
                    val result = timed.mapIndexed { index, cue ->
                        val start = cue.start!!.coerceAtLeast(0)
                        val end = maxOf(start + 1, cue.end ?: timed.getOrNull(index + 1)?.start ?: (start + 2_000_000))
                        val line = createLine(cue.text).copy(start = start, end = end,
                            source = TimingSource.ALIGN, confidence = 0.9)
                        line.copy(words = if (cue.words.isEmpty()) interpolateWords(line, start, end)
                        else cue.words.mapIndexed { i, word ->
                            val wordStart = word.start.coerceIn(start, end)
                            Word("${line.id}_w$i", word.text, normalizeForMatch(word.text), wordStart,
                                word.end.coerceIn(wordStart, end), 0.9, TimingSource.ALIGN)
                        })
                    }
                    result to emptyList()
                } else linesFromText(source.text, duration)
                fresh.copy(meta = fresh.meta.copy(title = fresh.meta.title.ifBlank { parsed.meta.title.orEmpty() },
                    artist = fresh.meta.artist.ifBlank { parsed.meta.artist.orEmpty() }),
                    lyrics = LyricsState(if (source.fileName == null) LyricSource.USER else LyricSource.FILE,
                        source.text, source.fileName, lines), sections = sections)
            }
        }
        is DraftSource.Script -> {
            checkDraftText(source.text)
            val texts = splitScript(source.text, fresh.meta.language)
            require(texts.size <= 2000) { "Use at most 2,000 scenes." }
            var cursor = 0L
            val lines = texts.map { text ->
                val start = cursor
                val end = start + readingTime(text)
                cursor = end + SCRIPT_GAP_US
                timedDraftLine(text, start, end, explicit = false)
            }
            fresh.copy(lyrics = LyricsState(LyricSource.SCRIPT, source.text, null, lines), sections = emptyList(),
                design = fresh.design.copy(karaoke = fresh.design.karaoke.copy(mode = KaraokeMode.NONE)))
        }
        is DraftSource.Spec -> compileNativeSpec(fresh, source.text)
    }
    require(cut.lyrics.lines.any { it.text.isNotBlank() }) { "Add at least one readable line or scene." }
    require(bodyDurationUs(cut) in 1..MAX_DRAFT_DURATION_US) { "A draft must be 20 minutes or shorter." }
    return DraftCut(if (source == DraftSource.Current && base.export.rangeEndUs in (base.export.rangeStartUs + 1)..bodyDurationUs(cut)) cut
        else withFullBodyRange(cut), notes.distinct())
}

internal fun checkDraftText(text: String) {
    require(text.isNotBlank()) { "Add text before building the draft." }
    require(text.length <= MAX_DRAFT_TEXT) { "Use at most 200,000 characters." }
}

private fun splitScript(text: String, language: String): List<String> {
    val sentences = BreakIterator.getSentenceInstance(Locale.forLanguageTag(language))
    return text.lineSequence().flatMap { line ->
        sentences.setText(line)
        val parts = mutableListOf<String>()
        var start = sentences.first()
        var end = sentences.next()
        while (end != BreakIterator.DONE) {
            val sentence = line.substring(start, end).trim()
            if (sentence.isNotEmpty()) {
                // Keep long paragraphs legible without splitting emoji or combined characters.
                val clusters = graphemes(sentence)
                var offset = 0
                while (offset < clusters.size) {
                    var limit = minOf(clusters.size, offset + 140)
                    if (limit < clusters.size) {
                        val space = (limit - 1 downTo offset + 70).firstOrNull { clusters[it].isBlank() }
                        if (space != null) limit = space + 1
                    }
                    clusters.subList(offset, limit).joinToString("").trim().takeIf(String::isNotBlank)?.let(parts::add)
                    offset = limit
                }
            }
            start = end
            end = sentences.next()
        }
        parts.asSequence()
    }.toList()
}

internal fun readingTime(text: String): Long =
    Time.fromSeconds((highlightTokens(text).size * 60.0 / 165 + 0.45).coerceIn(1.4, 15.0))

internal fun timedDraftLine(text: String, start: Long, end: Long, explicit: Boolean): Line {
    val line = createLine(text).copy(start = start, end = end,
        source = if (explicit) TimingSource.HUMAN else TimingSource.ESTIMATE,
        confidence = if (explicit) 1.0 else 0.3)
    return line.copy(words = interpolateWords(line, start, end))
}

/** In storyboard recipes a music bed ends with the cut, not the other way round. */
fun bodyDurationUs(project: Project): Long = maxOf(
    if (isStoryboard(project)) 0 else project.audio?.durationUs ?: 0,
    project.voiceover?.takeIf { it.enabled }?.durationUs ?: 0,
    (project.lyrics.lines.maxOfOrNull { it.end } ?: 0).coerceAtMost(Long.MAX_VALUE / 2) + project.export.globalOffsetUs,
    0)

fun cardDurationUs(project: Project): Long = (if (project.design.intro.enabled) project.design.intro.durationUs else 0) +
    (if (project.design.outro.enabled) project.design.outro.durationUs else 0)

fun withFullBodyRange(project: Project): Project = project.copy(export = project.export.copy(
    rangeStartUs = 0, rangeEndUs = bodyDurationUs(project)))

/** Proof is a separate render recipe, not an edit to the project's range or resolution. */
fun proofCut(project: Project, fromUs: Long): Project {
    val duration = bodyDurationUs(project)
    val start = fromUs.coerceIn(0, maxOf(0, duration - 1_000_000))
    val (width, height) = compositionSize(project.design)
    val scale = minOf(1.0, 1280.0 / maxOf(width, height), 720.0 / minOf(width, height))
    return project.copy(export = project.export.copy(width = evenize((width * scale).toInt()),
        height = evenize((height * scale).toInt()), fps = 30, codec = CodecId.H264, videoBitrate = 4_000_000,
        rangeStartUs = start, rangeEndUs = minOf(duration, start + 10_000_000L)))
}

/** Swap adjacent, non-overlapping storyboard scenes and keep their durations and intervening pause. */
fun moveStoryScene(project: Project, lineId: String, direction: Int): Project {
    if (!isStoryboard(project) || direction !in listOf(-1, 1)) return project
    val lines = project.lyrics.lines.sortedBy { it.start }.toMutableList()
    val index = lines.indexOfFirst { it.id == lineId }
    val adjacent = index + direction
    if (index < 0 || adjacent !in lines.indices) return project
    val start = minOf(index, adjacent)
    val a = lines[start]
    val b = lines[start + 1]
    if (a.locked || b.locked || a.end <= a.start || b.end <= b.start || a.end > b.start ||
        (start > 0 && lines[start - 1].end > a.start) || (start + 2 < lines.size && lines[start + 2].start < b.end)) return project
    fun relocate(line: Line, time: Long): Line {
        val shift = time - line.start
        return line.copy(start = time, end = line.end + shift, words = line.words.map { w ->
            w.copy(start = (w.start + shift).coerceAtLeast(0L), end = (w.end + shift).coerceAtLeast(0L))
        })
    }
    lines[start] = relocate(b, a.start)
    lines[start + 1] = relocate(a, lines[start].end + b.start - a.end)
    return project.copy(lyrics = project.lyrics.copy(lines = lines))
}

data class NarrationSlot(val line: Line, val startUs: Long, val endUs: Long)

/** Fit measured speech to prose, or preserve a spec's scene boundaries exactly. */
fun planNarration(project: Project, durationsUs: List<Long>): List<NarrationSlot> {
    require(isStoryboard(project)) { "Build a script or timed JSON cut first." }
    val lines = project.lyrics.lines.sortedBy { it.start }
    require(lines.size == durationsUs.size) { "Narration did not return every scene." }
    require(project.export.globalOffsetUs == 0L) { "Set the global caption offset to zero before generating narration." }
    var previousEnd = 0L
    return lines.mapIndexed { index, line ->
        val duration = durationsUs[index]
        require(duration > 0) { "Scene ${index + 1} returned no speech." }
        val fixed = project.lyrics.source == LyricSource.SPEC || line.locked || line.source in listOf(TimingSource.HUMAN, TimingSource.TAP)
        val start = if (fixed) line.start else previousEnd + if (index == 0) 0L else SCRIPT_GAP_US
        val end = if (fixed) line.end else start + maxOf(1_000_000L, duration + 160_000L)
        require(start + duration <= end) { "Scene ${index + 1} is too short for its narration. Extend it or shorten the spoken text." }
        require(start >= previousEnd) { "Scene ${index + 1} overlaps the previous narrated scene. Move it later or shorten the previous speech." }
        require(end <= MAX_DRAFT_DURATION_US) { "Narration would make the cut longer than 20 minutes." }
        previousEnd = end
        val fitted = if (fixed) line else {
            val retimed = line.copy(start = start, end = end)
            retimed.copy(words = interpolateWords(retimed, start, end))
        }
        NarrationSlot(fitted, start, start + duration)
    }
}

fun narrationText(line: Line): String = line.narration?.takeIf(String::isNotBlank) ?: line.text

private const val NARRATION_PREFIX = "android-timeline:"

fun narrationSignature(project: Project): String {
    val fields = jArr(listOf(jStr(project.meta.language), jNum(project.export.globalOffsetUs), jArr(project.lyrics.lines.sortedBy { it.start }.map {
        jArr(listOf(jStr(narrationText(it)), jNum(it.start), jNum(it.end)))
    })))
    val digest = MessageDigest.getInstance("SHA-256").digest(Json.stringify(fields, false).toByteArray(Charsets.UTF_8))
    return NARRATION_PREFIX + digest.joinToString("") { "%02x".format(it) }
}

fun narrationIsCurrent(project: Project): Boolean = project.voiceover?.let { voice ->
    voice.sourceSignature != "portable-stale" &&
        (!voice.sourceSignature.startsWith(NARRATION_PREFIX) || voice.sourceSignature == narrationSignature(project))
} ?: true

data class AudioRoutes(val master: Boolean, val voice: Boolean, val musicGain: Float, val voiceGain: Float) {
    val audible: Boolean get() = master || voice
}

fun audioRoutes(project: Project, startUs: Long = project.export.rangeStartUs, includeAudio: Boolean = project.export.includeAudio): AudioRoutes {
    val voice = project.voiceover?.takeIf { it.enabled }
    val musicGain = (voice?.musicGain ?: 1.0).toFloat()
    val voiceGain = (voice?.speechGain ?: 0.0).toFloat()
    return AudioRoutes(includeAudio && musicGain > 0 && (project.audio?.durationUs ?: 0) > startUs,
        includeAudio && voiceGain > 0 && (voice?.durationUs ?: 0) > startUs, musicGain, voiceGain)
}

data class DeliveryPlan(val durationUs: Long, val frames: Long, val routes: AudioRoutes,
                        val estimate: RenderEstimate, val errors: List<String>, val warnings: List<String>)

/** The board, export panel, and actual renderer evaluate the same gate. */
fun deliveryPlan(project: Project, assetExists: (String) -> Boolean): DeliveryPlan {
    val settings = project.export
    val routes = audioRoutes(project)
    val duration = (settings.rangeEndUs - settings.rangeStartUs).coerceAtLeast(0) + cardDurationUs(project)
    val estimate = estimateRender(settings.copy(rangeStartUs = 0, rangeEndUs = duration, includeAudio = routes.audible))
    val frames = ceil(duration / 1_000_000.0 * settings.fps).toLong()
    val problems = validateExportSettings(settings).toMutableList()
    if (settings.rangeStartUs < 0 || settings.rangeEndUs > bodyDurationUs(project)) problems += "Choose a range inside the cut."
    if (duration > MAX_DRAFT_DURATION_US + cardDurationUs(project)) problems += "Render at most 20 minutes of the cut at a time."
    if (project.lyrics.lines.none { it.text.isNotBlank() }) problems += "Add lyrics or scenes before rendering."
    if (routes.master && project.audio?.let { !assetExists(it.assetId) } == true) problems += "Re-link the original audio, or turn off Include audio."
    if (routes.voice) {
        if (!narrationIsCurrent(project)) problems += "The spoken text or timing changed. Rebuild narration or remove the voiceover."
        if (project.voiceover?.let { !assetExists(it.assetId) } == true) problems += "The voiceover file is missing. Rebuild narration or remove it."
    }
    val bg = project.design.background
    if (bg.kind == BackgroundKind.IMAGE && (bg.assetId == null || !assetExists(bg.assetId))) {
        problems += "Re-link the background artwork or select a different background."
    }
    if (settings.codec !in listOf(CodecId.H264, CodecId.HEVC)) problems += "Choose H.264 or HEVC for MP4."
    val notes = estimate.warnings.toMutableList()
    if (!routes.audible) notes += if (settings.includeAudio) "No audio plays in this range; this MP4 will be silent." else "Audio is turned off for this MP4."
    if (project.lyrics.lines.any { it.source == TimingSource.ESTIMATE && it.end + settings.globalOffsetUs > settings.rangeStartUs &&
            it.start + settings.globalOffsetUs < settings.rangeEndUs }) notes += "Review estimated timing with a short proof before delivery."
    return DeliveryPlan(duration, frames, routes, estimate.copy(frames = frames), problems, notes)
}
