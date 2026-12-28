package com.example.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.BasinWatchApplication
import com.example.data.local.AlertRecordEntity
import com.example.data.local.UserSettings
import com.example.model.FloodRiskLevel
import com.example.model.LatLon
import com.example.model.RunoffProfile
import com.example.model.WatershedSnapshot
import com.example.notifications.FloodNotificationHelper
import com.example.notifications.WatershedMonitorWorker
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

sealed interface DashboardUiState {
  data object NeedsLocationPermission : DashboardUiState
  data class Loading(val statusMessage: String) : DashboardUiState
  data class Ready(val snapshot: WatershedSnapshot) : DashboardUiState
  data class Error(val message: String, val lastLocation: LatLon?) : DashboardUiState
}

class WatershedViewModel(application: Application) : AndroidViewModel(application) {

  private val app = application as BasinWatchApplication
  private val repository = app.repository

  private val _uiState = MutableStateFlow<DashboardUiState>(DashboardUiState.Loading("Initializing hydrologic telemetry..."))
  val uiState: StateFlow<DashboardUiState> = _uiState.asStateFlow()

  val userSettings: StateFlow<UserSettings> =
    repository.prefs.settingsFlow.stateIn(
      scope = viewModelScope,
      started = SharingStarted.WhileSubscribed(5000),
      initialValue = UserSettings(),
    )

  val auditRecords: StateFlow<List<AlertRecordEntity>> =
    repository.auditRecords.stateIn(
      scope = viewModelScope,
      started = SharingStarted.WhileSubscribed(5000),
      initialValue = emptyList(),
    )

  private val _statusBanner = MutableStateFlow<String?>(null)
  val statusBanner: StateFlow<String?> = _statusBanner.asStateFlow()

  fun clearBanner() {
    _statusBanner.value = null
  }

  fun onLocationPermissionMissing() {
    viewModelScope.launch {
      val saved = repository.prefs.getCurrentSettings()
      if (saved.lastLat != null && saved.lastLon != null) {
        loadForCoordinates(
          location = LatLon(saved.lastLat, saved.lastLon),
          accuracyMeters = saved.lastAccuracyMeters,
          sourceLabel = "Saved Monitored Coordinate",
        )
      } else {
        _uiState.value = DashboardUiState.NeedsLocationPermission
      }
    }
  }

  fun refreshFromDeviceGps() {
    viewModelScope.launch {
      _uiState.value = DashboardUiState.Loading("Acquiring GPS fix & resolving HUC-12 watershed...")
      val gps = repository.fetchDeviceGpsLocation()
      if (gps != null) {
        loadForCoordinates(
          location = gps.first,
          accuracyMeters = gps.second,
          sourceLabel = "Device GPS",
        )
      } else {
        val saved = repository.prefs.getCurrentSettings()
        if (saved.lastLat != null && saved.lastLon != null) {
          loadForCoordinates(
            location = LatLon(saved.lastLat, saved.lastLon),
            accuracyMeters = saved.lastAccuracyMeters,
            sourceLabel = "Last Known GPS (Fix Unavailable)",
          )
        } else {
          _uiState.value =
            DashboardUiState.Error(
              message = "Unable to acquire GPS fix. Ensure device location is enabled or inspect coordinates manually in Alerts.",
              lastLocation = null,
            )
        }
      }
    }
  }

  fun inspectCoordinates(lat: Double, lon: Double, label: String = "Inspected Coordinate") {
    viewModelScope.launch {
      loadForCoordinates(
        location = LatLon(lat.coerceIn(-85.0, 85.0), lon.coerceIn(-179.9, 179.9)),
        accuracyMeters = null,
        sourceLabel = label,
      )
    }
  }

  private suspend fun loadForCoordinates(
    location: LatLon,
    accuracyMeters: Float?,
    sourceLabel: String,
  ) {
    _uiState.value = DashboardUiState.Loading("Querying USGS WBD, NWIS Gauges & NOAA QPF...")
    try {
      val settings = repository.prefs.getCurrentSettings()
      val snapshot =
        repository.loadWatershedSnapshot(
          location = location,
          accuracyMeters = accuracyMeters,
          locationSourceLabel = sourceLabel,
          runoffProfile = settings.runoffProfile,
        )
      _uiState.value = DashboardUiState.Ready(snapshot)

      // Automatically persist & notify if live risk meets or exceeds configured threshold
      val risk = snapshot.calculation.projectedRiskLevel
      if (risk.severityOrder >= settings.minAlertLevel.severityOrder) {
        val now = System.currentTimeMillis()
        val shouldNotify =
          risk.severityOrder > settings.lastNotifiedLevelOrder ||
            (now - settings.lastNotifiedEpochMillis > 3600_000L)
        if (shouldNotify) {
          val saved = repository.recordAuditSnapshot(snapshot, "AUTO_MONITOR")
          FloodNotificationHelper.sendFloodAlertNotification(
            context = app.applicationContext,
            riskLevel = risk,
            watershedName = snapshot.watershed.name,
            huc12 = snapshot.watershed.huc12,
            projectedPeakStageFt = snapshot.calculation.projectedPeakStageFt,
            precip24hIn = snapshot.calculation.totalForecastPrecip24hIn,
            verificationCode = saved.verificationCode,
          )
          repository.prefs.recordNotificationDispatched(risk.severityOrder, now)
        }
      }
    } catch (e: Exception) {
      _uiState.value =
        DashboardUiState.Error(
          message = e.localizedMessage ?: "Failed to retrieve hydrologic telemetry. Check network connectivity.",
          lastLocation = location,
        )
    }
  }

  fun selectGauge(siteCode: String) {
    val current = (_uiState.value as? DashboardUiState.Ready)?.snapshot ?: return
    val profile = userSettings.value.runoffProfile
    val updated = repository.recalculateForGaugeAndProfile(current, siteCode, profile)
    _uiState.value = DashboardUiState.Ready(updated)
  }

  fun updateRunoffProfile(profile: RunoffProfile) {
    viewModelScope.launch {
      repository.prefs.setRunoffProfile(profile)
      val current = (_uiState.value as? DashboardUiState.Ready)?.snapshot ?: return@launch
      val updated = repository.recalculateForGaugeAndProfile(current, current.selectedGaugeId, profile)
      _uiState.value = DashboardUiState.Ready(updated)
    }
  }

  fun updateMinAlertLevel(level: FloodRiskLevel) {
    viewModelScope.launch {
      repository.prefs.setMinAlertLevel(level)
      _statusBanner.value = "Alert threshold set to ${level.displayName}."
    }
  }

  fun setBackgroundMonitoring(enabled: Boolean) {
    viewModelScope.launch {
      repository.prefs.setBackgroundMonitoring(enabled)
      WatershedMonitorWorker.schedule(app.applicationContext, enabled)
      _statusBanner.value =
        if (enabled) "15-minute background watershed watch enabled." else "Background watch paused."
    }
  }

  fun captureCertifiedSnapshot() {
    val snapshot = (_uiState.value as? DashboardUiState.Ready)?.snapshot ?: return
    viewModelScope.launch {
      val record = repository.recordAuditSnapshot(snapshot, "MANUAL_CERTIFIED_SNAPSHOT")
      _statusBanner.value = "Certified audit record ${record.verificationCode} saved to Ledger."
    }
  }

  fun sendTestUrgentAlert() {
    val snapshot = (_uiState.value as? DashboardUiState.Ready)?.snapshot
    viewModelScope.launch {
      val watershedName = snapshot?.watershed?.name ?: "Active Monitored Sub-Watershed"
      val huc12 = snapshot?.watershed?.huc12 ?: "PENDING-HUC12"
      val peak = snapshot?.calculation?.projectedPeakStageFt ?: 12.40
      val precip = snapshot?.calculation?.totalForecastPrecip24hIn ?: 2.85
      val level =
        snapshot?.calculation?.projectedRiskLevel?.takeIf { it != FloodRiskLevel.NORMAL }
          ?: FloodRiskLevel.MINOR

      val posted =
        FloodNotificationHelper.sendFloodAlertNotification(
          context = app.applicationContext,
          riskLevel = level,
          watershedName = watershedName,
          huc12 = huc12,
          projectedPeakStageFt = peak,
          precip24hIn = precip,
          verificationCode = "TEST-DISPATCH",
        )
      _statusBanner.value =
        if (posted) {
          "Urgent flood notification dispatched."
        } else {
          "Enable notification permission to receive urgent alerts."
        }
    }
  }

  fun deleteAuditRecord(id: Long) {
    viewModelScope.launch {
      repository.deleteAuditRecord(id)
    }
  }
}
