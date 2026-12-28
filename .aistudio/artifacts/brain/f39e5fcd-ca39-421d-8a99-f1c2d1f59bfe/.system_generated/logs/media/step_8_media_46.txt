package com.example.data

import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import com.example.data.local.AlertRecordDao
import com.example.data.local.AlertRecordEntity
import com.example.data.local.AuditRecordFactory
import com.example.data.local.UserPreferencesRepository
import com.example.hydrology.HydrologyEngine
import com.example.model.LatLon
import com.example.model.RunoffProfile
import com.example.model.WatershedSnapshot
import com.example.network.HydroApiClient
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.suspendCancellableCoroutine
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.coroutines.resume

class WatershedRepository(
  private val context: Context,
  private val apiClient: HydroApiClient,
  private val alertDao: AlertRecordDao,
  val prefs: UserPreferencesRepository,
) {

  val auditRecords: Flow<List<AlertRecordEntity>> = alertDao.observeAllRecords()

  private val fusedClient by lazy { LocationServices.getFusedLocationProviderClient(context) }

  @SuppressLint("MissingPermission")
  suspend fun fetchDeviceGpsLocation(): Pair<LatLon, Float?>? =
    suspendCancellableCoroutine { cont ->
      val cts = CancellationTokenSource()
      cont.invokeOnCancellation { cts.cancel() }

      fusedClient
        .getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, cts.token)
        .addOnSuccessListener { loc: Location? ->
          if (loc != null) {
            cont.resume(LatLon(loc.latitude, loc.longitude) to loc.accuracy)
          } else {
            fusedClient.lastLocation
              .addOnSuccessListener { last ->
                if (last != null) {
                  cont.resume(LatLon(last.latitude, last.longitude) to last.accuracy)
                } else {
                  cont.resume(null)
                }
              }
              .addOnFailureListener { cont.resume(null) }
          }
        }
        .addOnFailureListener {
          fusedClient.lastLocation
            .addOnSuccessListener { last ->
              if (last != null) {
                cont.resume(LatLon(last.latitude, last.longitude) to last.accuracy)
              } else {
                cont.resume(null)
              }
            }
            .addOnFailureListener { cont.resume(null) }
        }
    }

  suspend fun loadWatershedSnapshot(
    location: LatLon,
    accuracyMeters: Float?,
    locationSourceLabel: String,
    runoffProfile: RunoffProfile,
    preferredGaugeId: String? = null,
  ): WatershedSnapshot = coroutineScope {
    prefs.saveLocation(location, accuracyMeters)

    val watershedDeferred = async { apiClient.fetchWatershedBoundary(location.lat, location.lon) }
    val gaugesDeferred = async { apiClient.fetchNearbyGauges(location.lat, location.lon) }
    val alertsDeferred = async { apiClient.fetchActiveNwsAlerts(location.lat, location.lon) }
    val precipDeferred = async { apiClient.fetchPrecipForecast(location.lat, location.lon) }

    val watershed = watershedDeferred.await()
    val gauges = gaugesDeferred.await()
    val alerts = alertsDeferred.await()
    val precipBundle = precipDeferred.await()

    val selectedGauge =
      preferredGaugeId?.let { id -> gauges.firstOrNull { it.siteCode == id } }
        ?: gauges.firstOrNull()

    val nowMillis = System.currentTimeMillis()
    val calculation =
      HydrologyEngine.calculate(
        watershed = watershed,
        selectedGauge = selectedGauge,
        precipForecast = precipBundle.hourlyForecast,
        activeAlerts = alerts,
        curveNumber = runoffProfile.curveNumber,
        nowMillis = nowMillis,
      )

    val isoUtc =
      SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US)
        .apply { timeZone = TimeZone.getTimeZone("UTC") }
        .format(Date(nowMillis))

    WatershedSnapshot(
      location = location,
      locationAccuracyMeters = accuracyMeters,
      locationSourceLabel = locationSourceLabel,
      capturedAtIso = isoUtc,
      watershed = watershed,
      nwsOffice = precipBundle.office,
      nwsGridpoint = precipBundle.gridpoint,
      precipSourceLabel = precipBundle.sourceLabel,
      activeNwsAlerts = alerts,
      nearbyGauges = gauges,
      selectedGaugeId = selectedGauge?.siteCode,
      precipForecast = precipBundle.hourlyForecast,
      calculation = calculation,
    )
  }

  fun recalculateForGaugeAndProfile(
    snapshot: WatershedSnapshot,
    gaugeId: String?,
    profile: RunoffProfile,
  ): WatershedSnapshot {
    val selected =
      gaugeId?.let { id -> snapshot.nearbyGauges.firstOrNull { it.siteCode == id } }
        ?: snapshot.nearbyGauges.firstOrNull()
    val calc =
      HydrologyEngine.calculate(
        watershed = snapshot.watershed,
        selectedGauge = selected,
        precipForecast = snapshot.precipForecast,
        activeAlerts = snapshot.activeNwsAlerts,
        curveNumber = profile.curveNumber,
      )
    return snapshot.copy(selectedGaugeId = selected?.siteCode, calculation = calc)
  }

  suspend fun recordAuditSnapshot(
    snapshot: WatershedSnapshot,
    triggerSource: String,
  ): AlertRecordEntity {
    val record = AuditRecordFactory.fromSnapshot(snapshot, triggerSource)
    val id = alertDao.insert(record)
    return record.copy(id = id)
  }

  suspend fun deleteAuditRecord(id: Long) {
    alertDao.deleteById(id)
  }
}
