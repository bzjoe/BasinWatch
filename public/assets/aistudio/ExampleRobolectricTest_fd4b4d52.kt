package com.example

import android.content.Context
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.test.core.app.ApplicationProvider
import com.example.data.local.AuditRecordFactory
import com.example.hydrology.HydrologyEngine
import com.example.model.FloodRiskLevel
import com.example.model.FloodThresholds
import com.example.model.HourlyPrecipForecast
import com.example.model.LatLon
import com.example.model.RiverGauge
import com.example.model.WatershedBoundary
import com.example.model.WatershedSnapshot
import com.example.ui.screens.HelpScreen
import com.example.ui.theme.BasinWatchTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [36])
class ExampleRobolectricTest {

  @get:Rule val composeTestRule = createComposeRule()

  @Test
  fun `read string from context`() {
    val context = ApplicationProvider.getApplicationContext<Context>()
    val appName = context.getString(R.string.app_name)
    assertEquals("BasinWatch", appName)
  }

  @Test
  fun `audit record factory generates sha256 digest and insurance dossier`() {
    val now = 1796440000000L
    val watershed =
      WatershedBoundary(
        huc12 = "180500040502",
        name = "Stevens Creek",
        huc8 = "18050004",
        huc8Name = "San Francisco Bay",
        states = "CA",
        areaSqKm = 46.6,
        areaSqMi = 18.0,
        rings = emptyList(),
        centroid = LatLon(37.32, -122.06),
      )
    val gauge =
      RiverGauge(
        siteCode = "11169025",
        name = "GUADALUPE R AB HWY 101",
        lat = 37.37,
        lon = -121.93,
        distanceKm = 12.4,
        currentStageFt = 5.2,
        currentFlowCfs = 310.0,
        rateOfRiseFtPerHr = 0.25,
        lastObservationIso = "2026-12-04T20:00:00Z",
        readings24h = emptyList(),
        thresholds = FloodThresholds(9.0, 11.5, 14.0, 17.0, "NOAA NWPS Official Flood Stage"),
        currentRisk = FloodRiskLevel.NORMAL,
      )
    val forecast =
      (0 until 12).map { h ->
        HourlyPrecipForecast(
          epochMillis = now + h * 3600_000L,
          isoTime = "2026-12-05T0$h:00:00Z",
          precipInches = 0.35,
          probabilityPct = 90,
        )
      }
    val calc =
      HydrologyEngine.calculate(
        watershed = watershed,
        selectedGauge = gauge,
        precipForecast = forecast,
        activeAlerts = emptyList(),
        curveNumber = 88,
        nowMillis = now,
      )
    val snapshot =
      WatershedSnapshot(
        location = LatLon(37.32, -122.06),
        locationAccuracyMeters = 8.0f,
        locationSourceLabel = "Device GPS",
        capturedAtIso = "2026-12-04T20:15:00Z",
        watershed = watershed,
        nwsOffice = "MTR",
        nwsGridpoint = "MTR (89,93)",
        precipSourceLabel = "NOAA NWS Gridpoint QPF",
        activeNwsAlerts = emptyList(),
        nearbyGauges = listOf(gauge),
        selectedGaugeId = gauge.siteCode,
        precipForecast = forecast,
        calculation = calc,
      )

    val record = AuditRecordFactory.fromSnapshot(snapshot, "MANUAL_CERTIFIED_SNAPSHOT", now)
    assertEquals(64, record.sha256Digest.length)
    assertTrue(record.verificationCode.startsWith("BW-20261204-18050004-"))

    val dossier = AuditRecordFactory.formatInsuranceDossier(record)
    assertTrue(dossier.contains("HUC-12 Sub-Watershed: 180500040502 (Stevens Creek)"))
    assertTrue(dossier.contains("SHA-256 ${record.sha256Digest}"))
    assertTrue(dossier.contains("USGS"))
  }

  @Test
  fun `help screen displays selected watershed details and flood warning guide`() {
    val now = 1796440000000L
    val watershed =
      WatershedBoundary(
        huc12 = "180500040502",
        name = "Stevens Creek",
        huc8 = "18050004",
        huc8Name = "San Francisco Bay",
        states = "CA",
        areaSqKm = 46.6,
        areaSqMi = 18.0,
        rings = emptyList(),
        centroid = LatLon(37.32, -122.06),
      )
    val gauge =
      RiverGauge(
        siteCode = "11169025",
        name = "GUADALUPE R AB HWY 101",
        lat = 37.37,
        lon = -121.93,
        distanceKm = 12.4,
        currentStageFt = 5.2,
        currentFlowCfs = 310.0,
        rateOfRiseFtPerHr = 0.25,
        lastObservationIso = "2026-12-04T20:00:00Z",
        readings24h = emptyList(),
        thresholds = FloodThresholds(9.0, 11.5, 14.0, 17.0, "NOAA NWPS Official Flood Stage"),
        currentRisk = FloodRiskLevel.NORMAL,
      )
    val calc =
      HydrologyEngine.calculate(
        watershed = watershed,
        selectedGauge = gauge,
        precipForecast = emptyList(),
        activeAlerts = emptyList(),
        curveNumber = 78,
        nowMillis = now,
      )
    val snapshot =
      WatershedSnapshot(
        location = LatLon(37.32, -122.06),
        locationAccuracyMeters = 8.0f,
        locationSourceLabel = "Device GPS",
        capturedAtIso = "2026-12-04T20:15:00Z",
        watershed = watershed,
        nwsOffice = "MTR",
        nwsGridpoint = "MTR (89,93)",
        precipSourceLabel = "NOAA NWS Gridpoint QPF",
        activeNwsAlerts = emptyList(),
        nearbyGauges = listOf(gauge),
        selectedGaugeId = gauge.siteCode,
        precipForecast = emptyList(),
        calculation = calc,
      )

    composeTestRule.setContent {
      BasinWatchTheme {
        HelpScreen(activeSnapshot = snapshot, onGoToAlerts = {})
      }
    }
    composeTestRule.waitForIdle()

    composeTestRule.onNodeWithTag("help_screen_list").assertIsDisplayed()
    composeTestRule.onNodeWithTag("help_active_watershed_card").assertIsDisplayed()
    composeTestRule.onNodeWithText("Stevens Creek (HUC-12 180500040502)").assertIsDisplayed()
    composeTestRule.onNodeWithText("How Flood Warnings Work for Your Watershed").assertIsDisplayed()
  }
}
