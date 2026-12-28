package com.example.data.local

import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.RoomDatabase
import com.example.model.FloodRiskLevel
import com.example.model.WatershedSnapshot
import kotlinx.coroutines.flow.Flow
import java.security.MessageDigest
import java.util.Locale

@Entity(tableName = "alert_records")
data class AlertRecordEntity(
  @PrimaryKey(autoGenerate = true) val id: Long = 0L,
  val verificationCode: String,
  val sha256Digest: String,
  val capturedAtIso: String,
  val epochMillis: Long,
  val latitude: Double,
  val longitude: Double,
  val accuracyMeters: Float?,
  val huc12: String,
  val watershedName: String,
  val huc8: String,
  val watershedAreaSqMi: Double,
  val gaugeSiteCode: String?,
  val gaugeName: String?,
  val gaugeDistanceKm: Double?,
  val observedStageFt: Double?,
  val observedFlowCfs: Double?,
  val forecastPrecip24hIn: Double,
  val projectedPeakStageFt: Double,
  val timeToPeakHrs: Double,
  val curveNumber: Int,
  val riskLevel: String,
  val confidencePct: Int,
  val nwsOffice: String?,
  val activeNwsAlertHeadline: String?,
  val triggerSource: String,
  val methodologyNote: String,
)

@Dao
interface AlertRecordDao {
  @Query("SELECT * FROM alert_records ORDER BY epochMillis DESC")
  fun observeAllRecords(): Flow<List<AlertRecordEntity>>

  @Query("SELECT * FROM alert_records WHERE huc12 = :huc12 ORDER BY epochMillis DESC LIMIT 1")
  suspend fun getLatestForHuc(huc12: String): AlertRecordEntity?

  @Insert(onConflict = OnConflictStrategy.REPLACE)
  suspend fun insert(record: AlertRecordEntity): Long

  @Query("DELETE FROM alert_records WHERE id = :id")
  suspend fun deleteById(id: Long)
}

@Database(entities = [AlertRecordEntity::class], version = 1, exportSchema = false)
abstract class AlertAuditDatabase : RoomDatabase() {
  abstract fun alertRecordDao(): AlertRecordDao
}

object AuditRecordFactory {

  fun fromSnapshot(
    snapshot: WatershedSnapshot,
    triggerSource: String,
    nowMillis: Long = System.currentTimeMillis(),
  ): AlertRecordEntity {
    val gauge = snapshot.selectedGauge
    val calc = snapshot.calculation
    val payloadForHash =
      listOf(
        snapshot.capturedAtIso,
        String.format(Locale.US, "%.6f", snapshot.location.lat),
        String.format(Locale.US, "%.6f", snapshot.location.lon),
        snapshot.watershed.huc12,
        gauge?.siteCode ?: "UNGAUGED",
        gauge?.currentStageFt?.let { String.format(Locale.US, "%.2f", it) } ?: "NA",
        String.format(Locale.US, "%.2f", calc.totalForecastPrecip24hIn),
        String.format(Locale.US, "%.2f", calc.projectedPeakStageFt),
        calc.curveNumber.toString(),
        calc.projectedRiskLevel.name,
      ).joinToString("|")

    val digest = sha256Hex(payloadForHash)
    val shortHuc = snapshot.watershed.huc12.take(8)
    val dateCompact = snapshot.capturedAtIso.take(10).replace("-", "")
    val verificationCode = "BW-$dateCompact-$shortHuc-${digest.take(6).uppercase(Locale.US)}"

    return AlertRecordEntity(
      verificationCode = verificationCode,
      sha256Digest = digest,
      capturedAtIso = snapshot.capturedAtIso,
      epochMillis = nowMillis,
      latitude = snapshot.location.lat,
      longitude = snapshot.location.lon,
      accuracyMeters = snapshot.locationAccuracyMeters,
      huc12 = snapshot.watershed.huc12,
      watershedName = snapshot.watershed.name,
      huc8 = snapshot.watershed.huc8,
      watershedAreaSqMi = snapshot.watershed.areaSqMi,
      gaugeSiteCode = gauge?.siteCode,
      gaugeName = gauge?.name,
      gaugeDistanceKm = gauge?.distanceKm,
      observedStageFt = gauge?.currentStageFt,
      observedFlowCfs = gauge?.currentFlowCfs,
      forecastPrecip24hIn = calc.totalForecastPrecip24hIn,
      projectedPeakStageFt = calc.projectedPeakStageFt,
      timeToPeakHrs = calc.timeToPeakHrs,
      curveNumber = calc.curveNumber,
      riskLevel = calc.projectedRiskLevel.name,
      confidencePct = calc.confidenceScorePct,
      nwsOffice = snapshot.nwsOffice,
      activeNwsAlertHeadline = snapshot.activeNwsAlerts.firstOrNull()?.headline,
      triggerSource = triggerSource,
      methodologyNote = calc.methodologySummary,
    )
  }

  fun formatInsuranceDossier(record: AlertRecordEntity): String {
    val risk = runCatching { FloodRiskLevel.valueOf(record.riskLevel) }.getOrDefault(FloodRiskLevel.NORMAL)
    return buildString {
      appendLine("============================================================")
      appendLine("BASINWATCH HYDROLOGIC FLOOD VERIFICATION DOSSIER")
      appendLine("Independent Small-Watershed Telemetry & Risk Audit Record")
      appendLine("============================================================")
      appendLine("Verification ID     : ${record.verificationCode}")
      appendLine("Record Integrity    : SHA-256 ${record.sha256Digest}")
      appendLine("Timestamp (UTC)     : ${record.capturedAtIso}")
      appendLine("Trigger Source      : ${record.triggerSource}")
      appendLine()
      appendLine("--- 1. GEOLOCATION & WATERSHED BOUNDARY (USGS WBD) ---")
      appendLine("GPS Coordinates     : ${String.format(Locale.US, "%.6f, %.6f", record.latitude, record.longitude)}")
      appendLine("GPS Horiz Accuracy  : ${record.accuracyMeters?.let { "${it.toInt()} m" } ?: "Manual / Map Inspection"}")
      appendLine("HUC-12 Sub-Watershed: ${record.huc12} (${record.watershedName})")
      appendLine("HUC-8 Sub-Basin     : ${record.huc8}")
      appendLine("Drainage Area       : ${String.format(Locale.US, "%.2f sq mi", record.watershedAreaSqMi)}")
      appendLine()
      appendLine("--- 2. SENSOR TELEMETRY & PRECIPITATION (USGS NWIS / NOAA) ---")
      appendLine("Reference Gauge     : ${record.gaugeSiteCode ?: "Ungauged Catchment"} — ${record.gaugeName ?: "N/A"}")
      appendLine("Gauge Distance      : ${record.gaugeDistanceKm?.let { String.format(Locale.US, "%.2f km", it) } ?: "N/A"}")
      appendLine("Observed Stage      : ${record.observedStageFt?.let { String.format(Locale.US, "%.2f ft", it) } ?: "N/A"}")
      appendLine("Observed Discharge  : ${record.observedFlowCfs?.let { String.format(Locale.US, "%.0f cfs", it) } ?: "N/A"}")
      appendLine("24h Forecast QPF    : ${String.format(Locale.US, "%.2f in", record.forecastPrecip24hIn)}")
      appendLine("NWS Forecast Office : ${record.nwsOffice ?: "N/A"}")
      appendLine("Active NWS Bulletin : ${record.activeNwsAlertHeadline ?: "None active at capture time"}")
      appendLine()
      appendLine("--- 3. SMALL-WATERSHED HYDROLOGIC CALCULATION ---")
      appendLine("Risk Classification : ${risk.displayName} (NWS Code: ${risk.nwsCategoryCode})")
      appendLine("Projected Peak Stage: ${String.format(Locale.US, "%.2f ft", record.projectedPeakStageFt)}")
      appendLine("Estimated Lead Time : ${String.format(Locale.US, "%.1f hrs", record.timeToPeakHrs)}")
      appendLine("NRCS Curve Number   : CN ${record.curveNumber}")
      appendLine("Model Confidence    : ${record.confidencePct}%")
      appendLine("Methodology         : ${record.methodologyNote}")
      appendLine()
      appendLine("--- 4. DATA PROVENANCE & NOTICE ---")
      appendLine("Telemetry retrieved from public USGS NWIS, USGS National Map WBD,")
      appendLine("and NOAA NWS endpoints. BasinWatch is an independent hydrologic")
      appendLine("monitoring application and is not an official government service.")
      appendLine("============================================================")
    }
  }

  private fun sha256Hex(input: String): String {
    val bytes = MessageDigest.getInstance("SHA-256").digest(input.toByteArray(Charsets.UTF_8))
    return bytes.joinToString("") { "%02x".format(it) }
  }
}
