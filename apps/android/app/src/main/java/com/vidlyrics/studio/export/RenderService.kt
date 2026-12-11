package com.vidlyrics.studio.export

import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.FileProvider
import com.vidlyrics.core.AppError
import com.vidlyrics.core.Project
import com.vidlyrics.core.encodeProjectString
import com.vidlyrics.core.parseProjectString
import com.vidlyrics.core.Time
import com.vidlyrics.core.suggestedFileName
import com.vidlyrics.studio.MainActivity
import com.vidlyrics.studio.R
import com.vidlyrics.studio.VidLyricsApp
import com.vidlyrics.studio.data.ProjectStore
import com.vidlyrics.studio.render.AssetProvider
import com.vidlyrics.studio.render.FramePainter
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import java.io.File
import kotlin.coroutines.coroutineContext
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext

/**
 * A foreground service owns long renders. Android can (and will) kill a plain
 * coroutine when the screen turns off; a foreground service with an ongoing
 * notification is the platform-correct answer to the web app's "background tab
 * throttling killed my render" failure mode. Cancellation is cooperative.
 */
class RenderService : Service() {

    companion object {
        const val ACTION_START = "com.vidlyrics.studio.RENDER_START"
        const val ACTION_CANCEL = "com.vidlyrics.studio.RENDER_CANCEL"
        private const val EXTRA_PROJECT_ID = "projectId"
        private const val EXTRA_SNAPSHOT = "snapshot"
        private const val EXTRA_PROOF = "proof"

        suspend fun enqueue(context: Context, project: Project, proof: Boolean) {
            check(RenderRepository.begin(project.id, proof)) { "Finish or stop the current render first." }
            var snapshot: File? = null
            try {
                withContext(Dispatchers.IO) {
                    val dir = File(context.cacheDir, "render-inputs").apply { mkdirs() }
                    snapshot = File.createTempFile("cut-", ".json", dir)
                    checkNotNull(snapshot).writeText(encodeProjectString(project))
                }
                val intent = Intent(context, RenderService::class.java).apply {
                    action = ACTION_START
                    putExtra(EXTRA_PROJECT_ID, project.id)
                    putExtra(EXTRA_SNAPSHOT, checkNotNull(snapshot).name)
                    putExtra(EXTRA_PROOF, proof)
                }
                context.startForegroundService(intent)
            } catch (error: Exception) {
                snapshot?.delete()
                RenderRepository.update(RenderStatus(phase = RenderPhase.FAILED, projectId = project.id, proof = proof,
                    message = "Couldn't queue render"))
                throw error
            }
        }
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var renderJob: kotlinx.coroutines.Job? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_CANCEL) {
            if (RenderRepository.status.value.active) {
                RenderRepository.requestCancel()
                updateNotification(RenderRepository.status.value.copy(message = "Stopping render…"))
            } else stopSelf()
            return START_NOT_STICKY
        }
        if (renderJob?.isActive == true) return START_NOT_STICKY
        if (intent?.action != ACTION_START) { stopSelf(); return START_NOT_STICKY }
        val projectId = intent.getStringExtra(EXTRA_PROJECT_ID) ?: run { stopSelf(); return START_NOT_STICKY }
        val name = intent.getStringExtra(EXTRA_SNAPSHOT)?.takeIf { it.matches(Regex("cut-[A-Za-z0-9-]+[.]json")) }
            ?: run { stopSelf(); return START_NOT_STICKY }
        val file = File(cacheDir, "render-inputs/$name")
        val proof = intent.getBooleanExtra(EXTRA_PROOF, false)
        try {
            showForeground(RenderRepository.status.value)
        } catch (error: Exception) {
            file.delete()
            RenderRepository.update(RenderStatus(phase = RenderPhase.FAILED, projectId = projectId, proof = proof,
                message = "Android couldn't start the foreground render. Keep VidLyrics open and try again."))
            stopSelf()
            return START_NOT_STICKY
        }
        renderJob = scope.launch { doRender(projectId, file, proof, startId) }
        return START_NOT_STICKY
    }

    private suspend fun doRender(projectId: String, snapshot: File, proof: Boolean, startId: Int) {
        var output: File? = null
        var keepOutput = false
        val active = coroutineContext
        fun cancelled() = !active.isActive || RenderRepository.cancelled.get()
        var terminal: RenderStatus? = null
        fun publish(status: RenderStatus) {
            val scoped = status.copy(projectId = projectId, proof = proof)
            if (status.active) {
                RenderRepository.update(scoped)
                updateNotification(scoped)
            } else terminal = scoped
        }
        try {
            val project = parseProjectString(snapshot.readText())
            require(project.id == projectId)
            val store: ProjectStore = (application as VidLyricsApp).projectStore
            val analysis = project.audio?.let { store.readAnalysis(it.contentHash) }
            val painter = FramePainter(AssetProvider(store))
            val target = OutputDelivery.tempOutput(this)
            output = target
            val outcome = VideoExporter().render(project, store.audioFile(project), analysis, store.voiceoverFile(project), target, painter,
                onProgress = { done, total, eta, phase ->
                    publish(RenderStatus(phase = phase, progress = if (total > 0) done.toFloat() / total else 0f,
                        framesDone = done, framesTotal = total, etaSeconds = eta, message = when (phase) {
                            RenderPhase.PREPARING -> "Preparing the audio mix…"
                            RenderPhase.MUXING -> "Finishing the MP4…"
                            RenderPhase.VALIDATING -> "Checking the MP4 tracks and duration…"
                            else -> "Frame $done of $total · ${Time.formatDuration(eta * 1_000_000L)} left"
                        }))
                }, shouldCancel = ::cancelled)
            when {
                outcome.cancelled || cancelled() -> publish(RenderStatus(phase = RenderPhase.CANCELLED,
                    message = "Render stopped. Nothing was saved."))
                !outcome.ok -> publish(RenderStatus(phase = RenderPhase.FAILED, error = outcome.error,
                    message = outcome.error?.title ?: "Render failed"))
                else -> {
                    val name = suggestedFileName(project, if (proof) "-proof.mp4" else ".mp4")
                    val privateUri = FileProvider.getUriForFile(this, "$packageName.fileprovider", target)
                    val galleryUri = if (proof) null else OutputDelivery.insertIntoMediaStore(this, target, name, ::cancelled)
                    if (galleryUri == null && cancelled()) {
                        publish(RenderStatus(phase = RenderPhase.CANCELLED, message = "Render stopped. Nothing was saved."))
                    } else {
                        keepOutput = galleryUri == null
                        val frames = RenderRepository.status.value.framesTotal
                        publish(RenderStatus(phase = RenderPhase.COMPLETE, progress = 1f, framesDone = frames,
                            framesTotal = frames, resultUri = galleryUri ?: privateUri, resultBytes = target.length(), fileName = name,
                            message = when {
                                proof -> "Verified proof · kept in the app until you save or share it"
                                galleryUri != null -> "Verified MP4 · saved to Movies/VidLyrics"
                                else -> "Verified MP4 · use Save copy to choose a location"
                            }))
                    }
                }
            }
        } catch (error: Exception) {
            if (cancelled()) publish(RenderStatus(phase = RenderPhase.CANCELLED, message = "Render stopped. Nothing was saved."))
            else publish(RenderStatus(phase = RenderPhase.FAILED, message = "Couldn't deliver the video",
                error = AppError("DELIVERY_FAILED", "Couldn't deliver the video", error.message ?: "Try again.")))
        } finally {
            snapshot.delete()
            if (!keepOutput) output?.delete()
            withContext(NonCancellable + Dispatchers.Main.immediate) {
                stopForeground(STOP_FOREGROUND_REMOVE)
                renderJob = null
                stopSelfResult(startId)
                terminal?.let { status ->
                    RenderRepository.update(status)
                    updateNotification(status)
                }
            }
        }
    }

    private fun showForeground(status: RenderStatus) {
        val notification = buildNotification(status)
        val foregroundType = if (android.os.Build.VERSION.SDK_INT >= 35) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING else ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
        ServiceCompat.startForeground(this, VidLyricsApp.RenderChannel.NOTIFICATION_ID, notification, foregroundType)
    }

    @Suppress("MissingPermission")
    private fun updateNotification(status: RenderStatus) {
        try { NotificationManagerCompat.from(this).notify(VidLyricsApp.RenderChannel.NOTIFICATION_ID, buildNotification(status)) }
        catch (_: Exception) { Unit }
    }

    private fun buildNotification(status: RenderStatus): android.app.Notification {
        val open = PendingIntent.getActivity(this, 0,
            Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val cancel = PendingIntent.getService(this, 1,
            Intent(this, RenderService::class.java).setAction(ACTION_CANCEL),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val percent = (status.progress * 100).toInt().coerceIn(0, 100)
        return NotificationCompat.Builder(this, VidLyricsApp.RenderChannel.ID)
            .setSmallIcon(R.drawable.ic_stat_render)
            .setContentTitle(getString(R.string.render_in_progress))
            .setContentText(status.message.ifEmpty { "$percent% complete" })
            .setContentIntent(open)
            .setOngoing(status.active)
            .setOnlyAlertOnce(true)
            .setProgress(100, percent, status.phase == RenderPhase.PREPARING)
            .apply {
                if (status.active) addAction(R.drawable.ic_stat_render, getString(R.string.notification_cancel), cancel)
                if (status.phase == RenderPhase.COMPLETE) {
                    setContentTitle(getString(R.string.render_complete))
                    setProgress(0, 0, false)
                }
                if (status.phase == RenderPhase.FAILED) setContentTitle(getString(R.string.render_failed))
            }
            .build()
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
