package com.example

import com.example.hydrology.HydrologyEngine
import com.example.model.FloodRiskLevel
import com.example.model.FloodThresholds
import com.example.model.HourlyPrecipForecast
import com.example.model.LatLon
import com.example.model.RiverGauge
import com.example.model.WatershedBoundary
import com.example.model.WeatherAlertItem
import com.example.network.HydroApiClient
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HydrologyEngineTest {

  private val smallWatershed =
    WatershedBoundary(
      huc12 = "020700100201",
      name = "Rock Creek Tributary",
      huc8 = "02070010",
      huc8Name = "Middle Potomac-Anacostia",
      states = "MD,DC",
      areaSqKm = 41.4,
      areaSqMi = 16.0,
      rings = emptyList(),
      centroid = LatLon(38.98, -77.08),
    )

  private val sampleGauge =
    RiverGauge(
      siteCode = "01648000",
      name = "ROCK CREEK AT SHERRILL DRIVE",
      lat = 38.97,
      lon = -77.04,
      distanceKm = 3.6,
      currentStageFt = 4.2,
      currentFlowCfs = 180.0,
      rateOfRiseFtPerHr = 0.15,
      lastObservationIso = "2026-12-04T20:00:00Z",
      readings24h = emptyList(),
      thresholds = FloodThresholds(6.0, 8.0, 10.5, 13.0, "NOAA NWPS Official Flood Stage"),
      currentRisk = FloodRiskLevel.NORMAL,
    )

  @Test
  fun `heavy storm precipitation drives rising runoff and stage projection`() {
    val now = 1796440000000L
    val heavyForecast =
      (0 until 8).map { h ->
        HourlyPrecipForecast(
          epochMillis = now + h * 3600_000L,
          isoTime = "2026-12-05T0$h:00:00Z",
          precipInches = 0.65,
          probabilityPct = 95,
        )
      }

    val calc =
      HydrologyEngine.calculate(
        watershed = smallWatershed,
        selectedGauge = sampleGauge,
        precipForecast = heavyForecast,
        activeAlerts = emptyList(),
        curveNumber = 88,
        nowMillis = now,
      )

    assertTrue(calc.totalForecastPrecip24hIn > 5.0)
    assertTrue(calc.excessRunoff24hIn > 2.5)
    assertTrue(calc.projectedPeakStageFt > sampleGauge.currentStageFt!! + 2.0)
    assertTrue(calc.projectedRiskLevel.severityOrder >= FloodRiskLevel.ACTION.severityOrder)
    assertEquals(72, calc.timeline.size)
  }

  @Test
  fun `active flash flood warning escalates risk level to major`() {
    val now = 1796440000000L
    val alert =
      WeatherAlertItem(
        id = "nws-ffw-1",
        event = "Flash Flood Warning",
        severity = "Severe",
        headline = "Flash Flood Warning issued for Montgomery County",
        description = "Life threatening flash flooding",
        effectiveIso = "2026-12-04T20:00:00Z",
        expiresIso = "2026-12-05T02:00:00Z",
        senderName = "NWS Baltimore/Washington",
      )

    val calc =
      HydrologyEngine.calculate(
        watershed = smallWatershed,
        selectedGauge = sampleGauge,
        precipForecast = emptyList(),
        activeAlerts = listOf(alert),
        curveNumber = 78,
        nowMillis = now,
      )

    assertEquals(FloodRiskLevel.MAJOR, calc.projectedRiskLevel)
  }

  @Test
  fun `iso interval duration expands into hourly epochs`() {
    val api = HydroApiClient()
    val hours = api.expandIsoInterval("2026-12-05T00:00:00+00:00/PT6H")
    assertEquals(6, hours.size)
    assertEquals(3600_000L, hours[1] - hours[0])
  }
}
