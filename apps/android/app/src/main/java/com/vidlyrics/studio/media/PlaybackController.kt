package com.vidlyrics.studio.media

import android.content.Context
import android.net.Uri
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.common.PlaybackException
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.source.ConcatenatingMediaSource2
import androidx.media3.exoplayer.source.SilenceMediaSource
import com.vidlyrics.core.Time
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.io.File

data class PlaybackState(
    val positionUs: Long = 0,
    val durationUs: Long = 0,
    val playing: Boolean = false,
    val speed: Float = 1f,
    val ready: Boolean = false,
    val error: String? = null,
    val loopStartUs: Long? = null,
    val loopEndUs: Long? = null
)

/**
 * Playback is the ONLY clock the editor trusts. Tap-sync timestamps and the
 * preview playhead read player.currentPosition (the audio clock), never
 * System.currentTimeMillis(), so a UI stall cannot shift a lyric.
 */
@androidx.annotation.OptIn(UnstableApi::class)
class PlaybackController(private val context: Context) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val player: ExoPlayer = ExoPlayer.Builder(context).build().apply {
        repeatMode = Player.REPEAT_MODE_OFF
    }
    private val _state = MutableStateFlow(PlaybackState())
    val state: StateFlow<PlaybackState> = _state.asStateFlow()
    private var ticker: Job? = null
    private var loopStart: Long? = null
    private var loopEnd: Long? = null
    private var durationUs = 0L

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(isPlaying: Boolean) {
            _state.value = _state.value.copy(playing = isPlaying)
        }
        override fun onPlaybackStateChanged(playbackState: Int) {
            val ready = playbackState == Player.STATE_READY || playbackState == Player.STATE_ENDED
            _state.value = _state.value.copy(ready = ready)
            if (playbackState == Player.STATE_ENDED && loopStart != null && loopEnd != null) {
                player.seekTo((loopStart ?: 0L) / Time.US_PER_MS)
            }
        }
        override fun onPlayerError(error: PlaybackException) {
            _state.value = _state.value.copy(error = "This device could not play the preview audio.", ready = false)
        }
    }

    init { player.addListener(listener) }

    fun prepare(file: File?, mediaDurationUs: Long, bodyDurationUs: Long, positionUs: Long = 0, gain: Float = 1f) {
        clear()
        durationUs = bodyDurationUs.coerceAtLeast(0)
        if (durationUs <= 0) return
        val seek = positionUs.coerceIn(0, durationUs)
        _state.value = _state.value.copy(positionUs = seek, durationUs = durationUs)
        if (file == null || mediaDurationUs <= 0) {
            player.setMediaSource(SilenceMediaSource.Factory().setDurationUs(durationUs).createMediaSource())
        } else {
            val keepUs = minOf(durationUs, mediaDurationUs)
            val item = MediaItem.Builder().setUri(Uri.fromFile(file)).apply {
                if (durationUs < mediaDurationUs) setClippingConfiguration(MediaItem.ClippingConfiguration.Builder()
                    .setEndPositionMs(maxOf(1L, keepUs / Time.US_PER_MS)).build())
            }.build()
            val remaining = durationUs - keepUs
            if (remaining > 1000L) {
                val source = ConcatenatingMediaSource2.Builder().useDefaultMediaSourceFactory(context)
                    .add(item, maxOf(1L, keepUs / Time.US_PER_MS))
                    .add(SilenceMediaSource.Factory().setDurationUs(remaining).createMediaSource())
                    .build()
                player.setMediaSource(source)
            } else player.setMediaItem(item)
        }
        setVolume(gain)
        player.seekTo(seek / Time.US_PER_MS)
        player.prepare()
        startTicker()
    }

    fun clear() {
        ticker?.cancel()
        player.pause()
        player.stop()
        player.clearMediaItems()
        loopStart = null; loopEnd = null
        durationUs = 0L
        _state.value = PlaybackState(speed = _state.value.speed)
    }

    private fun startTicker() {
        ticker?.cancel()
        ticker = scope.launch {
            while (true) {
                if (_state.value.ready) {
                    val posUs = (player.currentPosition * Time.US_PER_MS).coerceIn(0, durationUs)
                    val end = loopEnd
                    if (end != null && posUs >= end) {
                        player.seekTo((loopStart ?: 0) / Time.US_PER_MS)
                    } else {
                        _state.value = _state.value.copy(positionUs = posUs)
                    }
                }
                delay(16L) // ~60 fps playhead updates; scrub stays under one frame
            }
        }
    }

    fun play() {
        if (!_state.value.ready) return
        if (player.playbackState == Player.STATE_ENDED) seek(loopStart ?: 0L)
        player.play()
    }
    fun pause() { player.pause() }
    fun toggle() { if (player.isPlaying) player.pause() else play() }
    fun seek(us: Long) {
        val clamped = us.coerceIn(0, _state.value.durationUs.coerceAtLeast(0))
        player.seekTo(clamped / Time.US_PER_MS)
        _state.value = _state.value.copy(positionUs = clamped)
    }
    fun nudge(deltaUs: Long) = seek(_state.value.positionUs + deltaUs)

    fun setSpeed(speed: Float) {
        val s = speed.coerceIn(0.25f, 2f)
        player.setPlaybackSpeed(s)
        _state.value = _state.value.copy(speed = s)
    }

    fun setLoop(startUs: Long?, endUs: Long?) {
        loopStart = startUs; loopEnd = endUs
        _state.value = _state.value.copy(loopStartUs = startUs, loopEndUs = endUs)
    }

    fun setVolume(volume: Float) { player.volume = volume.coerceIn(0f, 1f) }

    fun release() {
        ticker?.cancel()
        scope.cancel()
        player.removeListener(listener)
        player.release()
    }
}
