package com.vidlyrics.studio.export

import android.net.Uri
import com.vidlyrics.core.AppError
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.util.concurrent.atomic.AtomicBoolean

enum class RenderPhase { IDLE, PREPARING, RENDERING, MUXING, VALIDATING, COMPLETE, FAILED, CANCELLED }

data class RenderStatus(
    val phase: RenderPhase = RenderPhase.IDLE,
    val progress: Float = 0f,
    val framesDone: Long = 0,
    val framesTotal: Long = 0,
    val etaSeconds: Long = 0,
    val message: String = "",
    val error: AppError? = null,
    val resultUri: Uri? = null,
    val resultBytes: Long = 0,
    val projectId: String? = null,
    val fileName: String = "lyric-video.mp4",
    val proof: Boolean = false
) {
    val active: Boolean get() = phase == RenderPhase.PREPARING || phase == RenderPhase.RENDERING || phase == RenderPhase.MUXING || phase == RenderPhase.VALIDATING
}

/** Process-wide render state. A single job at a time, visible to every screen. */
object RenderRepository {
    private val _status = MutableStateFlow(RenderStatus())
    val status: StateFlow<RenderStatus> = _status.asStateFlow()
    val cancelled = AtomicBoolean(false)

    fun update(status: RenderStatus) { _status.value = status }
    @Synchronized
    fun begin(projectId: String, proof: Boolean): Boolean {
        if (_status.value.active) return false
        cancelled.set(false)
        _status.value = RenderStatus(phase = RenderPhase.PREPARING, projectId = projectId, proof = proof,
            message = "Preparing the render snapshot…")
        return true
    }
    fun requestCancel() { cancelled.set(true) }
}
