package com.example

import android.app.Application
import androidx.room.Room
import androidx.work.Configuration as WorkConfiguration
import com.example.data.WatershedRepository
import com.example.data.local.AlertAuditDatabase
import com.example.data.local.UserPreferencesRepository
import com.example.network.HydroApiClient
import com.example.notifications.FloodNotificationHelper
import com.example.notifications.WatershedMonitorWorker
import org.osmdroid.config.Configuration as OsmConfiguration
import java.io.File

class BasinWatchApplication : Application(), WorkConfiguration.Provider {

  lateinit var database: AlertAuditDatabase
    private set

  lateinit var repository: WatershedRepository
    private set

  override val workManagerConfiguration: WorkConfiguration
    get() = WorkConfiguration.Builder().build()

  override fun onCreate() {
    super.onCreate()

    // Configure OSMDroid tile cache strictly inside app-private cache directory (no storage perms)
    val osmConfig = OsmConfiguration.getInstance()
    osmConfig.userAgentValue = packageName
    osmConfig.osmdroidBasePath = cacheDir
    osmConfig.osmdroidTileCache = File(cacheDir, "osmdroid/tiles")

    database =
      Room.databaseBuilder(
        applicationContext,
        AlertAuditDatabase::class.java,
        "basinwatch_audit.db",
      ).build()

    val prefs = UserPreferencesRepository(applicationContext)
    val apiClient = HydroApiClient()
    repository = WatershedRepository(applicationContext, apiClient, database.alertRecordDao(), prefs)

    FloodNotificationHelper.ensureChannels(applicationContext)
    WatershedMonitorWorker.schedule(applicationContext, enabled = true)
  }
}
