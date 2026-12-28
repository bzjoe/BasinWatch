package com.example.notifications

import android.content.Context
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.example.BasinWatchApplication
import com.example.model.LatLon
import java.util.concurrent.TimeUnit

class WatershedMonitorWorker(
  appContext: Context,
  workerParams: WorkerParameters,
) : CoroutineWorker(appContext, workerParams) {

  override suspend fun doWork(): Result {
    val app = applicationContext as? BasinWatchApplication ?: return Result.failure()
    val repo = app.repository
    val settings = repo.prefs.getCurrentSettings()

    if (!settings.backgroundMonitoringEnabled) return Result.success()
    val lat = settings.lastLat ?: return Result.success()
    val lon = settings.lastLon ?: return Result.success()

    return try {
      val snapshot =
        repo.loadWatershedSnapshot(
          location = LatLon(lat, lon),
          accuracyMeters = settings.lastAccuracyMeters,
          locationSourceLabel = "Background Watershed Monitor",
          runoffProfile = settings.runoffProfile,
        )

      val risk = snapshot.calculation.projectedRiskLevel
      if (risk.severityOrder >= settings.minAlertLevel.severityOrder) {
        val now = System.currentTimeMillis()
        val cooldownElapsed = now - settings.lastNotifiedEpochMillis > 2 * 3600_000L
        val escalated = risk.severityOrder > settings.lastNotifiedLevelOrder

        if (escalated || cooldownElapsed) {
          val savedRecord = repo.recordAuditSnapshot(snapshot, "BACKGROUND_WORKER")
          FloodNotificationHelper.sendFloodAlertNotification(
            context = applicationContext,
            riskLevel = risk,
            watershedName = snapshot.watershed.name,
            huc12 = snapshot.watershed.huc12,
            projectedPeakStageFt = snapshot.calculation.projectedPeakStageFt,
            precip24hIn = snapshot.calculation.totalForecastPrecip24hIn,
            verificationCode = savedRecord.verificationCode,
          )
          repo.prefs.recordNotificationDispatched(risk.severityOrder, now)
        }
      }
      Result.success()
    } catch (_: Exception) {
      Result.retry()
    }
  }

  companion object {
    private const val UNIQUE_WORK_NAME = "basinwatch_periodic_watershed_monitor"

    fun schedule(context: Context, enabled: Boolean) {
      val wm = WorkManager.getInstance(context)
      if (!enabled) {
        wm.cancelUniqueWork(UNIQUE_WORK_NAME)
        return
      }
      val constraints =
        Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
      val request =
        PeriodicWorkRequestBuilder<WatershedMonitorWorker>(15, TimeUnit.MINUTES)
          .setConstraints(constraints)
          .build()
      wm.enqueueUniquePeriodicWork(
        UNIQUE_WORK_NAME,
        ExistingPeriodicWorkPolicy.KEEP,
        request,
      )
    }
  }
}
