package com.example.model

import androidx.compose.ui.graphics.Color

enum class FloodRiskLevel(
  val severityOrder: Int,
  val displayName: String,
  val shortBadge: String,
  val nwsCategoryCode: String,
  val guidance: String,
  val colorHex: Long,
) {
  NORMAL(
    severityOrder = 0,
    displayName = "Normal Baseflow",
    shortBadge = "NORMAL",
    nwsCategoryCode = "NONE",
    guidance = "Streamflow and watershed runoff remain below bankfull action levels.",
    colorHex = 0xFF1B8A5A,
  ),
  ACTION(
    severityOrder = 1,
    displayName = "Action Stage / Advisory",
    shortBadge = "ACTION",
    nwsCategoryCode = "ACT",
    guidance = "Bankfull approach detected. Monitor low-lying drainage and basement sump pumps.",
    colorHex = 0xFFD97706,
  ),
  MINOR(
    severityOrder = 2,
    displayName = "Minor Flood Stage",
    shortBadge = "MINOR",
    nwsCategoryCode = "MIN",
    guidance = "Minor overbank flooding expected in low-lying roads, yards, and small tributaries.",
    colorHex = 0xFFEA580C,
  ),
  MODERATE(
    severityOrder = 3,
    displayName = "Moderate Flood Stage",
    shortBadge = "MODERATE",
    nwsCategoryCode = "MOD",
    guidance = "Inundation of structures and secondary roads possible. Document property state & elevate valuables.",
    colorHex = 0xFFDC2626,
  ),
  MAJOR(
    severityOrder = 4,
    displayName = "Major / Flash Flood",
    shortBadge = "MAJOR",
    nwsCategoryCode = "MAJ",
    guidance = "Life-threatening inundation probable. Follow local emergency evacuation directives immediately.",
    colorHex = 0xFF9333EA,
  );

  fun color(): Color = Color(colorHex)
}

enum class RunoffProfile(
  val label: String,
  val curveNumber: Int,
  val description: String,
) {
  URBAN_IMPERVIOUS(
    label = "Urban / Paved",
    curveNumber = 88,
    description = "High impervious cover (CN 88) — rapid flash runoff",
  ),
  SUBURBAN_MIXED(
    label = "Suburban Mixed",
    curveNumber = 78,
    description = "Residential & mixed soil (CN 78) — balanced infiltration",
  ),
  AGRICULTURAL(
    label = "Pasture / Ag",
    curveNumber = 72,
    description = "Cultivated / open grass (CN 72) — moderate retention",
  ),
  FORESTED_NATURAL(
    label = "Forested / Natural",
    curveNumber = 62,
    description = "Dense canopy & permeable loam (CN 62) — high retention",
  ),
}

data class LatLon(val lat: Double, val lon: Double)

data class WatershedBoundary(
  val huc12: String,
  val name: String,
  val huc8: String,
  val huc8Name: String,
  val states: String,
  val areaSqKm: Double,
  val areaSqMi: Double,
  val rings: List<List<LatLon>>,
  val centroid: LatLon,
  val isEstimatedFallback: Boolean = false,
)

data class GaugeReading(
  val timestampIso: String,
  val epochMillis: Long,
  val stageFt: Double?,
  val flowCfs: Double?,
  val precipIn: Double?,
)

data class FloodThresholds(
  val actionFt: Double?,
  val minorFt: Double?,
  val moderateFt: Double?,
  val majorFt: Double?,
  val source: String,
)

data class RiverGauge(
  val siteCode: String,
  val name: String,
  val lat: Double,
  val lon: Double,
  val distanceKm: Double,
  val currentStageFt: Double?,
  val currentFlowCfs: Double?,
  val rateOfRiseFtPerHr: Double,
  val lastObservationIso: String,
  val readings24h: List<GaugeReading>,
  val thresholds: FloodThresholds,
  val currentRisk: FloodRiskLevel,
)

data class HourlyPrecipForecast(
  val epochMillis: Long,
  val isoTime: String,
  val precipInches: Double,
  val probabilityPct: Int?,
)

data class WeatherAlertItem(
  val id: String,
  val event: String,
  val severity: String,
  val headline: String,
  val description: String,
  val effectiveIso: String,
  val expiresIso: String,
  val senderName: String,
)

data class HydrologyPoint(
  val epochMillis: Long,
  val label: String,
  val observedStageFt: Double?,
  val predictedStageFt: Double?,
  val precipInches: Double,
)

data class HydrologyCalculation(
  val watershedAreaSqMi: Double,
  val curveNumber: Int,
  val timeOfConcentrationHrs: Double,
  val totalForecastPrecip24hIn: Double,
  val totalForecastPrecip48hIn: Double,
  val excessRunoff24hIn: Double,
  val peakRunoffCfs: Double,
  val baselineStageFt: Double,
  val projectedPeakStageFt: Double,
  val timeToPeakHrs: Double,
  val projectedRiskLevel: FloodRiskLevel,
  val confidenceScorePct: Int,
  val methodologySummary: String,
  val timeline: List<HydrologyPoint>,
)

data class WatershedSnapshot(
  val location: LatLon,
  val locationAccuracyMeters: Float?,
  val locationSourceLabel: String,
  val capturedAtIso: String,
  val watershed: WatershedBoundary,
  val nwsOffice: String?,
  val nwsGridpoint: String?,
  val precipSourceLabel: String,
  val activeNwsAlerts: List<WeatherAlertItem>,
  val nearbyGauges: List<RiverGauge>,
  val selectedGaugeId: String?,
  val precipForecast: List<HourlyPrecipForecast>,
  val calculation: HydrologyCalculation,
) {
  val selectedGauge: RiverGauge?
    get() = nearbyGauges.firstOrNull { it.siteCode == selectedGaugeId } ?: nearbyGauges.firstOrNull()
}
