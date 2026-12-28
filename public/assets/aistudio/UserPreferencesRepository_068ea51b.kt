package com.example.data.local

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.doublePreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.floatPreferencesKey
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.model.FloodRiskLevel
import com.example.model.LatLon
import com.example.model.RunoffProfile
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map

private val Context.basinDataStore by preferencesDataStore(name = "basinwatch_prefs")

data class UserSettings(
  val lastLat: Double? = null,
  val lastLon: Double? = null,
  val lastAccuracyMeters: Float? = null,
  val runoffProfile: RunoffProfile = RunoffProfile.SUBURBAN_MIXED,
  val minAlertLevel: FloodRiskLevel = FloodRiskLevel.ACTION,
  val backgroundMonitoringEnabled: Boolean = true,
  val lastNotifiedLevelOrder: Int = 0,
  val lastNotifiedEpochMillis: Long = 0L,
)

class UserPreferencesRepository(private val context: Context) {

  private object Keys {
    val LAST_LAT = doublePreferencesKey("last_lat")
    val LAST_LON = doublePreferencesKey("last_lon")
    val LAST_ACC = floatPreferencesKey("last_acc")
    val RUNOFF_PROFILE = stringPreferencesKey("runoff_profile")
    val MIN_ALERT_LEVEL = stringPreferencesKey("min_alert_level")
    val BG_MONITORING = booleanPreferencesKey("bg_monitoring")
    val LAST_NOTIFIED_LEVEL = androidx.datastore.preferences.core.intPreferencesKey("last_notified_level")
    val LAST_NOTIFIED_EPOCH = longPreferencesKey("last_notified_epoch")
  }

  val settingsFlow: Flow<UserSettings> =
    context.basinDataStore.data.map { prefs ->
      UserSettings(
        lastLat = prefs[Keys.LAST_LAT],
        lastLon = prefs[Keys.LAST_LON],
        lastAccuracyMeters = prefs[Keys.LAST_ACC],
        runoffProfile =
          prefs[Keys.RUNOFF_PROFILE]
            ?.let { runCatching { RunoffProfile.valueOf(it) }.getOrNull() }
            ?: RunoffProfile.SUBURBAN_MIXED,
        minAlertLevel =
          prefs[Keys.MIN_ALERT_LEVEL]
            ?.let { runCatching { FloodRiskLevel.valueOf(it) }.getOrNull() }
            ?: FloodRiskLevel.ACTION,
        backgroundMonitoringEnabled = prefs[Keys.BG_MONITORING] ?: true,
        lastNotifiedLevelOrder = prefs[Keys.LAST_NOTIFIED_LEVEL] ?: 0,
        lastNotifiedEpochMillis = prefs[Keys.LAST_NOTIFIED_EPOCH] ?: 0L,
      )
    }

  suspend fun getCurrentSettings(): UserSettings = settingsFlow.first()

  suspend fun saveLocation(location: LatLon, accuracyMeters: Float?) {
    context.basinDataStore.edit { prefs ->
      prefs[Keys.LAST_LAT] = location.lat
      prefs[Keys.LAST_LON] = location.lon
      if (accuracyMeters != null) {
        prefs[Keys.LAST_ACC] = accuracyMeters
      } else {
        prefs.remove(Keys.LAST_ACC)
      }
    }
  }

  suspend fun setRunoffProfile(profile: RunoffProfile) {
    context.basinDataStore.edit { prefs -> prefs[Keys.RUNOFF_PROFILE] = profile.name }
  }

  suspend fun setMinAlertLevel(level: FloodRiskLevel) {
    context.basinDataStore.edit { prefs -> prefs[Keys.MIN_ALERT_LEVEL] = level.name }
  }

  suspend fun setBackgroundMonitoring(enabled: Boolean) {
    context.basinDataStore.edit { prefs -> prefs[Keys.BG_MONITORING] = enabled }
  }

  suspend fun recordNotificationDispatched(levelOrder: Int, epochMillis: Long) {
    context.basinDataStore.edit { prefs ->
      prefs[Keys.LAST_NOTIFIED_LEVEL] = levelOrder
      prefs[Keys.LAST_NOTIFIED_EPOCH] = epochMillis
    }
  }
}
