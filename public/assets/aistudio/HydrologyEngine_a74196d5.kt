package com.example.hydrology

import com.example.model.FloodRiskLevel
import com.example.model.FloodThresholds
import com.example.model.HourlyPrecipForecast
import com.example.model.HydrologyCalculation
import com.example.model.HydrologyPoint
import com.example.model.RiverGauge
import com.example.model.WatershedBoundary
import com.example.model.WeatherAlertItem
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * Deterministic NRCS TR-55 (SCS Curve Number) + Triangular Unit Hydrograph + Stage-Discharge Rating
 * calculation engine designed for both gauged mainstems and small HUC-12 watersheds.
 */
object HydrologyEngine {

  private const val HOURS_PAST_WINDOW = 24
  private const val HOURS_FORECAST_WINDOW = 48

  fun haversineKm(lat1: Double, lon1: Double, lat2: Double, lon2: Double): Double {
    val earthRadiusKm = 6371.0
    val dLat = Math.toRadians(lat2 - lat1)
    val dLon = Math.toRadians(lon2 - lon1)
    val a =
      sin(dLat / 2) * sin(dLat / 2) +
        cos(Math.toRadians(lat1)) * cos(Math.toRadians(lat2)) * sin(dLon / 2) * sin(dLon / 2)
    val c = 2 * atan2(sqrt(a), sqrt(1 - a))
    return earthRadiusKm * c
  }

  fun classifyStageRisk(
    stageFt: Double?,
    thresholds: FloodThresholds,
  ): FloodRiskLevel {
    if (stageFt == null) return FloodRiskLevel.NORMAL
    val major = thresholds.majorFt
    val moderate = thresholds.moderateFt
    val minor = thresholds.minorFt
    val action = thresholds.actionFt
    return when {
      major != null && stageFt >= major -> FloodRiskLevel.MAJOR
      moderate != null && stageFt >= moderate -> FloodRiskLevel.MODERATE
      minor != null && stageFt >= minor -> FloodRiskLevel.MINOR
      action != null && stageFt >= action -> FloodRiskLevel.ACTION
      else -> FloodRiskLevel.NORMAL
    }
  }

  /**
   * Generates hydraulic bankfull reference thresholds when an upstream/small-watershed USGS gauge
   * does not have published NOAA NWPS flood categories.
   */
  fun deriveFallbackThresholds(
    observedStages: List<Double>,
    currentStageFt: Double?,
  ): FloodThresholds {
    val base =
      when {
        observedStages.isNotEmpty() -> observedStages.minOrNull() ?: (currentStageFt ?: 2.0)
        currentStageFt != null -> currentStageFt
        else -> 2.0
      }
    val spread =
      if (observedStages.size >= 2) {
        max(0.8, (observedStages.maxOrNull() ?: base) - base)
      } else {
        1.2
      }
    // Conservative bankfull increments anchored to low-flow baseline
    val action = ((base + max(2.5, spread * 1.4)) * 100).roundToInt() / 100.0
    val minor = ((action + 1.8) * 100).roundToInt() / 100.0
    val moderate = ((minor + 2.5) * 100).roundToInt() / 100.0
    val major = ((moderate + 3.5) * 100).roundToInt() / 100.0
    return FloodThresholds(
      actionFt = action,
      minorFt = minor,
      moderateFt = moderate,
      majorFt = major,
      source = "Hydraulic Bankfull Estimate (Small Watershed)",
    )
  }

  fun computeRateOfRiseFtPerHr(readings: List<Pair<Long, Double>>): Double {
    if (readings.size < 2) return 0.0
    val sorted = readings.sortedBy { it.first }
    val latest = sorted.last()
    val cutoff = latest.first - 3 * 3600_000L
    val anchor = sorted.lastOrNull { it.first <= cutoff } ?: sorted.first()
    val dtHours = (latest.first - anchor.first) / 3600_000.0
    if (dtHours < 0.25) return 0.0
    return (latest.second - anchor.second) / dtHours
  }

  fun calculate(
    watershed: WatershedBoundary,
    selectedGauge: RiverGauge?,
    precipForecast: List<HourlyPrecipForecast>,
    activeAlerts: List<WeatherAlertItem>,
    curveNumber: Int,
    nowMillis: Long = System.currentTimeMillis(),
  ): HydrologyCalculation {
    val areaSqMi = max(1.0, watershed.areaSqMi)
    val cn = curveNumber.coerceIn(40, 98)

    // 1. SCS Potential Maximum Retention (S) & Initial Abstraction (Ia)
    val retentionS = (1000.0 / cn) - 10.0
    val initialAbstraction = 0.2 * retentionS

    // 2. Small-watershed Time of Concentration (Tc) scaled by drainage area (hours)
    // Smaller HUC-12 basins (10-40 sq mi) concentrate faster (1.3 - 3.5 hrs)
    val tcHours = (0.85 * areaSqMi.pow(0.38)).coerceIn(0.8, 18.0)
    val lagHours = 0.6 * tcHours
    val timeToPeakUnit = max(0.5, 0.5 + lagHours) // for 1-hr unit storm
    val unitPeakFactor = (484.0 * areaSqMi) / timeToPeakUnit // cfs per inch of excess runoff

    // Build hourly forecast buckets for 48 hours from nowMillis
    val hourMillis = 3600_000L
    val currentHourEpoch = (nowMillis / hourMillis) * hourMillis
    val hourlyPrecip = DoubleArray(HOURS_FORECAST_WINDOW) { idx ->
      val start = currentHourEpoch + idx * hourMillis
      val end = start + hourMillis
      precipForecast
        .filter { it.epochMillis in start until end }
        .sumOf { it.precipInches }
    }

    val total24h = hourlyPrecip.take(24).sum()
    val total48h = hourlyPrecip.sum()

    // 3. Incremental SCS Excess Runoff per hour
    var cumulativeP = 0.0
    var prevCumulativeQ = 0.0
    val excessPerHour = DoubleArray(HOURS_FORECAST_WINDOW)
    for (h in 0 until HOURS_FORECAST_WINDOW) {
      cumulativeP += hourlyPrecip[h]
      val cumQ =
        if (cumulativeP > initialAbstraction) {
          val excess = cumulativeP - initialAbstraction
          (excess * excess) / (excess + retentionS)
        } else {
          0.0
        }
      excessPerHour[h] = max(0.0, cumQ - prevCumulativeQ)
      prevCumulativeQ = cumQ
    }
    val excess24h = excessPerHour.take(24).sum()

    // 4. Triangular Unit Hydrograph Convolution for hourly runoff discharge ΔQ(t)
    val recessionRatio = 1.67
    val baseDurationHrs = (timeToPeakUnit * (1.0 + recessionRatio)).coerceAtLeast(2.0)
    val kernelLen = (baseDurationHrs.toInt() + 2).coerceIn(3, 36)
    val unitKernel = DoubleArray(kernelLen)
    for (k in 0 until kernelLen) {
      val t = k + 0.5
      unitKernel[k] =
        when {
          t <= timeToPeakUnit -> unitPeakFactor * (t / timeToPeakUnit)
          t < baseDurationHrs ->
            unitPeakFactor * (1.0 - (t - timeToPeakUnit) / (baseDurationHrs - timeToPeakUnit))
          else -> 0.0
        }
    }

    val runoffCfs = DoubleArray(HOURS_FORECAST_WINDOW)
    for (h in 0 until HOURS_FORECAST_WINDOW) {
      val excess = excessPerHour[h]
      if (excess > 0.0) {
        for (k in 0 until kernelLen) {
          val targetHour = h + k
          if (targetHour < HOURS_FORECAST_WINDOW) {
            runoffCfs[targetHour] += excess * unitKernel[k]
          }
        }
      }
    }

    // 5. Stage-Discharge Rating Curve Projection anchored to nearest gauge (or micro-basin synthetic depth)
    val baselineStage = selectedGauge?.currentStageFt ?: 1.8
    val baselineFlow = max(15.0, selectedGauge?.currentFlowCfs ?: (areaSqMi * 1.6))
    val currentRateOfRise = selectedGauge?.rateOfRiseFtPerHr ?: 0.0
    val distanceAttenuation =
      if (selectedGauge != null) {
        (1.0 / (1.0 + (selectedGauge.distanceKm / 45.0))).coerceIn(0.35, 1.0)
      } else {
        0.75
      }

    // Momentum decay from observed dH/dt over first 4 hours
    val predictedStage = DoubleArray(HOURS_FORECAST_WINDOW)
    var peakStage = baselineStage
    var peakHourIdx = 0
    for (h in 0 until HOURS_FORECAST_WINDOW) {
      val momentumDelta =
        if (currentRateOfRise > 0.0) {
          currentRateOfRise * min(h + 1.0, 4.0) * (0.85.pow(h * 0.25))
        } else {
          currentRateOfRise * min(h + 1.0, 2.0) * 0.35
        }
      // Power-law rating curve delta: ΔH = c * ((Q0 + ΔQ)/Q0)^0.40 - c
      val effectiveDeltaQ = runoffCfs[h] * distanceAttenuation
      val ratio = (baselineFlow + effectiveDeltaQ) / baselineFlow
      val ratingScale = max(1.6, baselineStage * 0.48)
      val runoffStageDelta = ratingScale * (ratio.pow(0.40) - 1.0)

      val stageAtH = max(0.1, baselineStage + momentumDelta + runoffStageDelta)
      predictedStage[h] = stageAtH
      if (stageAtH > peakStage) {
        peakStage = stageAtH
        peakHourIdx = h
      }
    }

    // 6. Build 72h unified timeline (-24h observed + +48h forecast)
    val labelFormat = SimpleDateFormat("HH:mm", Locale.US).apply {
      timeZone = TimeZone.getDefault()
    }
    val timeline = mutableListOf<HydrologyPoint>()
    val gaugeReadings = selectedGauge?.readings24h.orEmpty()

    for (offset in -HOURS_PAST_WINDOW until 0) {
      val bucketStart = currentHourEpoch + offset * hourMillis
      val bucketEnd = bucketStart + hourMillis
      val matching = gaugeReadings.filter { it.epochMillis in bucketStart until bucketEnd }
      val avgStage = matching.mapNotNull { it.stageFt }.takeIf { it.isNotEmpty() }?.average()
      val obsPrecip = matching.mapNotNull { it.precipIn }.sum()
      timeline.add(
        HydrologyPoint(
          epochMillis = bucketStart,
          label = labelFormat.format(Date(bucketStart)),
          observedStageFt = avgStage,
          predictedStageFt = null,
          precipInches = obsPrecip,
        )
      )
    }

    // Anchor point at T=0 connects observed to forecast smoothly
    timeline.add(
      HydrologyPoint(
        epochMillis = currentHourEpoch,
        label = "Now",
        observedStageFt = baselineStage,
        predictedStageFt = baselineStage,
        precipInches = hourlyPrecip.firstOrNull() ?: 0.0,
      )
    )

    for (h in 1 until HOURS_FORECAST_WINDOW) {
      val bucketEpoch = currentHourEpoch + h * hourMillis
      timeline.add(
        HydrologyPoint(
          epochMillis = bucketEpoch,
          label = labelFormat.format(Date(bucketEpoch)),
          observedStageFt = null,
          predictedStageFt = predictedStage[h],
          precipInches = hourlyPrecip[h],
        )
      )
    }

    val thresholds =
      selectedGauge?.thresholds
        ?: deriveFallbackThresholds(listOf(baselineStage), baselineStage)
    val stageRisk = classifyStageRisk(peakStage, thresholds)

    // Elevate risk if an active NWS Flood/Flash Flood Warning directly covers this point
    val nwsAlertRisk =
      activeAlerts.maxOfOrNull { alert ->
        val ev = alert.event.lowercase(Locale.US)
        when {
          "flash flood warning" in ev || "flood emergency" in ev -> FloodRiskLevel.MAJOR
          "flood warning" in ev -> FloodRiskLevel.MODERATE
          "flood watch" in ev || "flood advisory" in ev -> FloodRiskLevel.ACTION
          else -> FloodRiskLevel.NORMAL
        }
      } ?: FloodRiskLevel.NORMAL

    val finalRisk =
      if (nwsAlertRisk.severityOrder > stageRisk.severityOrder) nwsAlertRisk else stageRisk

    // Confidence score reflects gauge proximity & watershed polygon availability
    var confidence = 94
    if (selectedGauge == null) {
      confidence -= 32
    } else {
      if (selectedGauge.distanceKm > 25.0) confidence -= 12
      if (selectedGauge.distanceKm > 60.0) confidence -= 14
      if ("Estimate" in selectedGauge.thresholds.source) confidence -= 6
    }
    if (watershed.isEstimatedFallback) confidence -= 10
    if (precipForecast.isEmpty()) confidence -= 15
    confidence = confidence.coerceIn(35, 98)

    val peakRunoff = runoffCfs.maxOrNull() ?: 0.0
    val methodology =
      buildString {
        append("NRCS TR-55 (CN=$cn, S=${"%.2f".format(Locale.US, retentionS)} in) ")
        append("over HUC-12 ${watershed.huc12} (${"%.1f".format(Locale.US, areaSqMi)} sq mi, ")
        append("Tc=${"%.1f".format(Locale.US, tcHours)} hr). ")
        if (selectedGauge != null) {
          append("Routed onto USGS ${selectedGauge.siteCode} (${"%.1f".format(Locale.US, selectedGauge.distanceKm)} km) ")
          append("via Q^0.40 stage-discharge relation.")
        } else {
          append("Un-gauged small-watershed synthetic depth profile.")
        }
      }

    return HydrologyCalculation(
      watershedAreaSqMi = areaSqMi,
      curveNumber = cn,
      timeOfConcentrationHrs = tcHours,
      totalForecastPrecip24hIn = total24h,
      totalForecastPrecip48hIn = total48h,
      excessRunoff24hIn = excess24h,
      peakRunoffCfs = peakRunoff,
      baselineStageFt = baselineStage,
      projectedPeakStageFt = peakStage,
      timeToPeakHrs = if (abs(peakStage - baselineStage) < 0.05) 0.0 else (peakHourIdx + 1).toDouble(),
      projectedRiskLevel = finalRisk,
      confidenceScorePct = confidence,
      methodologySummary = methodology,
      timeline = timeline,
    )
  }
}
