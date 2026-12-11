package com.vidlyrics.studio.ui

import android.app.Application
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.vidlyrics.studio.VidLyricsApp
import com.vidlyrics.studio.data.ProjectSummary
import com.vidlyrics.studio.data.ProjectStore
import com.vidlyrics.core.Project
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class HomeState(
    val projects: List<ProjectSummary> = emptyList(),
    val loading: Boolean = true,
    val recovery: Project? = null,
    val recoveryDismissed: Boolean = false,
    val projectTransfer: String? = null
)

class HomeViewModel(application: Application) : AndroidViewModel(application) {
    private val app = application as VidLyricsApp
    val store: ProjectStore = app.projectStore
    val settings = app.settings

    private val _state = MutableStateFlow(HomeState())
    val state: StateFlow<HomeState> = _state.asStateFlow()

    private var transfer: Job? = null

    init { refresh() }

    fun refresh() = viewModelScope.launch {
        val projects = store.list()
        val recovery = try { store.loadRecovery() } catch (_: Exception) { null }
        _state.update { it.copy(projects = projects, loading = false, recovery = recovery) }
    }

    fun createProject(onCreated: (String) -> Unit) = viewModelScope.launch {
        val id = com.vidlyrics.core.newId("proj")
        store.save(Project(id = id, createdAt = System.currentTimeMillis(),
            export = com.vidlyrics.core.exportSettingsFromPreset(settings.defaultPreset, 0)))
        settings.lastProjectId = id
        refresh()
        onCreated(id)
    }

    fun importProject(uri: Uri, onResult: (Result<String>) -> Unit) {
        if (transfer?.isActive == true) return
        transfer = viewModelScope.launch {
            _state.update { it.copy(projectTransfer = "Opening project…") }
            try {
                val (project, _) = store.importProjectFile(uri) { progress ->
                    _state.update { it.copy(projectTransfer = progress) }
                }
                settings.lastProjectId = project.id
                refresh()
                onResult(Result.success(project.id))
            } catch (error: CancellationException) { throw error }
            catch (error: Exception) { onResult(Result.failure(error)) }
            finally { _state.update { it.copy(projectTransfer = null) } }
        }
    }

    fun cancelTransfer() { transfer?.cancel() }

    fun delete(id: String) = viewModelScope.launch { store.delete(id); refresh() }
    fun duplicate(id: String) = viewModelScope.launch { store.duplicate(id); refresh() }
    fun restoreRecovery(onOpen: (String) -> Unit, onError: (String) -> Unit) = viewModelScope.launch {
        try {
            val restored = store.restoreRecovery() ?: return@launch
            refresh()
            onOpen(restored.id)
        } catch (error: Exception) {
            onError(error.message ?: "Couldn't restore the recovery file.")
        }
    }
    fun dismissRecovery() = viewModelScope.launch {
        store.clearRecovery()
        _state.value = _state.value.copy(recovery = null, recoveryDismissed = true)
    }
}
