package com.vidlyrics.studio.media

import android.content.Context
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import com.vidlyrics.core.*
import com.vidlyrics.studio.data.ProjectStore
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import java.io.File
import java.util.Locale
import java.util.UUID
import kotlin.coroutines.coroutineContext

/** Only installed, offline Android voices are eligible. No network fallback. */
class TextToSpeechVoiceover(private val context: Context, private val store: ProjectStore) {
    suspend fun narrateCut(project: Project, progress: (Int, Int) -> Unit): Project = withContext(Dispatchers.IO) {
        val lines = project.lyrics.lines.sortedBy { it.start }
        require(lines.size in 1..120) { "Use up to 120 scenes for one narration pass." }
        require(isStoryboard(project)) { "Use the Script or Timed JSON recipe to narrate full scenes." }
        val temporary = mutableListOf<File>()
        val mix = File.createTempFile("narration-", ".wav", context.cacheDir)
        try {
            var voiceName = ""
            val durations = usingVoice(project.meta.language) { tts ->
                voiceName = "android-tts:${tts.voice?.name.orEmpty()}".take(128)
                lines.mapIndexed { i, line ->
                    progress(i + 1, lines.size)
                    val clip = File.createTempFile("speech-", ".wav", context.cacheDir).also(temporary::add)
                    speak(tts, narrationText(line), clip)
                    probeAudio(clip, "audio/wav").durationUs
                }
            }
            val slots = planNarration(project, durations)
            val active = coroutineContext
            val duration = PcmWaveWriter(mix).use { writer ->
                slots.forEachIndexed { i, slot ->
                    active.ensureActive()
                    val start = samplesAt(slot.startUs)
                    val end = samplesAt(slot.endUs)
                    writer.silenceUntil(start)
                    val info = decodeMono(temporary[i], { data, n ->
                        val take = minOf(n.toLong(), end - writer.frames).coerceAtLeast(0).toInt()
                        writer.write(data, take)
                    }, { !active.isActive }, MIX_RATE)
                    require(info.framesDecoded > 0) { "Scene ${i + 1} returned empty audio." }
                }
                active.ensureActive()
                sampleTime(writer.frames)
            }
            val fitted = project.copy(lyrics = project.lyrics.copy(lines = slots.map { it.line }))
            val asset = store.adoptAsset(mix, "narration.wav", "audio/wav")
            withFullBodyRange(fitted.copy(voiceover = VoiceoverMeta(asset.assetId, asset.fileName, asset.mimeType,
                asset.bytes, asset.contentHash, MIX_RATE, duration, voiceName, narrationSignature(fitted),
                enabled = true, musicGain = .3, speechGain = 1.0, createdAt = System.currentTimeMillis())))
        } finally {
            temporary.forEach { it.delete() }
            mix.delete()
        }
    }

    /** A spoken guide over the beginning of a lyric cut. */
    suspend fun guide(text: String, language: String): VoiceoverMeta = withContext(Dispatchers.IO) {
        val output = File.createTempFile("guide-", ".wav", context.cacheDir)
        try {
            val name = usingVoice(language) { tts ->
                speak(tts, text, output)
                "android-tts:${tts.voice?.name.orEmpty()}".take(128)
            }
            val probe = probeAudio(output, "audio/wav")
            val asset = store.adoptAsset(output, "voiceover.wav", "audio/wav")
            VoiceoverMeta(asset.assetId, asset.fileName, asset.mimeType, asset.bytes, asset.contentHash, probe.sampleRate,
                probe.durationUs, name, "android-guide:${asset.contentHash}", true, .38, 1.0, System.currentTimeMillis())
        } finally { output.delete() }
    }

    private suspend fun <T> usingVoice(language: String, block: suspend (TextToSpeech) -> T): T {
        val status = CompletableDeferred<Int>()
        val tts = TextToSpeech(context) { status.complete(it) }
        try {
            require(withTimeoutOrNull(15_000) { status.await() } == TextToSpeech.SUCCESS) {
                "Android text-to-speech is unavailable. Install an offline voice in system settings."
            }
            val locale = Locale.forLanguageTag(language.ifBlank { "en" })
            val voice = tts.voices.orEmpty().asSequence().filter {
                !it.isNetworkConnectionRequired && it.locale.language == locale.language &&
                    TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED !in it.features.orEmpty()
            }.sortedWith(compareByDescending<android.speech.tts.Voice> { it.locale == locale }
                .thenByDescending { it.quality }.thenBy { it.name }).firstOrNull()
            require(voice != null && tts.setVoice(voice) == TextToSpeech.SUCCESS) {
                "No installed offline voice for ${locale.displayLanguage.ifBlank { language }}. Install one in system settings or build without narration."
            }
            return block(tts)
        } finally {
            runCatching { tts.stop() }
            runCatching { tts.shutdown() }
        }
    }

    private suspend fun speak(tts: TextToSpeech, text: String, out: File) {
        require(text.isNotBlank()) { "Add something to speak." }
        require(text.length <= TextToSpeech.getMaxSpeechInputLength()) { "Shorten the spoken text in this scene." }
        coroutineContext.ensureActive()
        val id = UUID.randomUUID().toString()
        val done = CompletableDeferred<Boolean>()
        tts.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) = Unit
            override fun onDone(utteranceId: String?) { if (utteranceId == id) done.complete(true) }
            @Deprecated("Legacy engine callback")
            override fun onError(utteranceId: String?) { if (utteranceId == id) done.complete(false) }
            override fun onError(utteranceId: String?, errorCode: Int) { if (utteranceId == id) done.complete(false) }
            override fun onStop(utteranceId: String?, interrupted: Boolean) { if (utteranceId == id) done.complete(false) }
        })
        require(tts.synthesizeToFile(text, Bundle(), out, id) == TextToSpeech.SUCCESS &&
            withTimeoutOrNull(45_000) { done.await() } == true && out.length() > 44) {
            "The offline voice returned no audio. Try a different installed voice or build without narration."
        }
    }
}
