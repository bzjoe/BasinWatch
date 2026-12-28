package com.example.network

import com.example.hydrology.HydrologyEngine
import com.example.model.FloodThresholds
import com.example.model.GaugeReading
import com.example.model.HourlyPrecipForecast
import com.example.model.LatLon
import com.example.model.RiverGauge
import com.example.model.WatershedBoundary
import com.example.model.WeatherAlertItem
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.TimeUnit
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min

class HydroApiClient {

  private val client =
    OkHttpClient.Builder()
      .connectTimeout(15, TimeUnit.SECONDS)
      .readTimeout(20, TimeUnit.SECONDS)
      .build()

  data class NwsPrecipBundle(
    val office: String?,
    val gridpoint: String?,
    val hourlyForecast: List<HourlyPrecipForecast>,
    val sourceLabel: String,
  )

  suspend fun fetchWatershedBoundary(lat: Double, lon: Double): WatershedBoundary =
    withContext(Dispatchers.IO) {
      coroutineScope {
        val huc12Deferred = async { queryWbdHuc12(lat, lon) }
        val huc8Deferred = async { queryWbdHuc8(lat, lon) }

        val huc12 = huc12Deferred.await()
        val huc8 = huc8Deferred.await()

        if (huc12 != null) {
          huc12.copy(
            huc8 = huc8?.first ?: huc12.huc12.take(8),
            huc8Name = huc8?.second ?: "Sub-Basin ${huc12.huc12.take(8)}",
          )
        } else {
          // Small synthetic 5km octagonal catchment fallback when outside USGS WBD coverage
          buildFallbackCatchment(lat, lon)
        }
      }
    }

  private fun queryWbdHuc12(lat: Double, lon: Double): WatershedBoundary? {
    return try {
      val url =
        "https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/6/query" +
          "?geometry=$lon,$lat&geometryType=esriGeometryPoint&inSR=4326" +
          "&spatialRel=esriSpatialRelIntersects" +
          "&outFields=huc12,name,areasqkm,areaacres,states&returnGeometry=true&outSR=4326&f=json"
      val json = executeGetJson(url) ?: return null
      val features = json.optJSONArray("features") ?: return null
      if (features.length() == 0) return null
      val feature = features.getJSONObject(0)
      val attrs = feature.optJSONObject("attributes") ?: return null
      val huc12 = attrs.optString("huc12").ifBlank { attrs.optString("HUC12") }
      val name = attrs.optString("name").ifBlank { attrs.optString("NAME", "Local Sub-Watershed") }
      val areaSqKm =
        attrs.optDouble("areasqkm", Double.NaN).takeIf { !it.isNaN() }
          ?: attrs.optDouble("AREASQKM", 28.0)
      val states = attrs.optString("states").ifBlank { attrs.optString("STATES", "US") }

      val rings = mutableListOf<List<LatLon>>()
      val geom = feature.optJSONObject("geometry")
      val ringsJson = geom?.optJSONArray("rings")
      if (ringsJson != null) {
        for (i in 0 until ringsJson.length()) {
          val ringArr = ringsJson.optJSONArray(i) ?: continue
          val pts = mutableListOf<LatLon>()
          // Downsample slightly if polygon is huge so MapView renders smoothly
          val step = max(1, ringArr.length() / 160)
          for (j in 0 until ringArr.length() step step) {
            val pt = ringArr.optJSONArray(j) ?: continue
            if (pt.length() >= 2) {
              pts.add(LatLon(pt.getDouble(1), pt.getDouble(0)))
            }
          }
          if (pts.size >= 3) rings.add(pts)
        }
      }

      val allPts = rings.flatten()
      val centroid =
        if (allPts.isNotEmpty()) {
          LatLon(allPts.map { it.lat }.average(), allPts.map { it.lon }.average())
        } else {
          LatLon(lat, lon)
        }

      WatershedBoundary(
        huc12 = huc12.ifBlank { "LOCAL-HUC12" },
        name = name,
        huc8 = huc12.take(8),
        huc8Name = "Sub-Basin",
        states = states,
        areaSqKm = areaSqKm,
        areaSqMi = areaSqKm * 0.386102,
        rings = rings,
        centroid = centroid,
        isEstimatedFallback = rings.isEmpty(),
      )
    } catch (_: Exception) {
      null
    }
  }

  private fun queryWbdHuc8(lat: Double, lon: Double): Pair<String, String>? {
    return try {
      val url =
        "https://hydro.nationalmap.gov/arcgis/rest/services/wbd/MapServer/4/query" +
          "?geometry=$lon,$lat&geometryType=esriGeometryPoint&inSR=4326" +
          "&spatialRel=esriSpatialRelIntersects&outFields=huc8,name&returnGeometry=false&f=json"
      val json = executeGetJson(url) ?: return null
      val features = json.optJSONArray("features") ?: return null
      if (features.length() == 0) return null
      val attrs = features.getJSONObject(0).optJSONObject("attributes") ?: return null
      val huc8 = attrs.optString("huc8").ifBlank { attrs.optString("HUC8") }
      val name = attrs.optString("name").ifBlank { attrs.optString("NAME") }
      if (huc8.isNotBlank()) huc8 to name else null
    } catch (_: Exception) {
      null
    }
  }

  private fun buildFallbackCatchment(lat: Double, lon: Double): WatershedBoundary {
    val radiusDegLat = 0.032 // ~3.5 km radius (~38 sq km small watershed)
    val radiusDegLon = radiusDegLat / max(0.25, cos(Math.toRadians(lat)))
    val ring =
      (0 until 12).map { i ->
        val angle = 2.0 * Math.PI * i / 12.0
        LatLon(
          lat + radiusDegLat * kotlin.math.sin(angle),
          lon + radiusDegLon * cos(angle),
        )
      }
    return WatershedBoundary(
      huc12 = "MICRO-${String.format(Locale.US, "%.2f", lat)}_${String.format(Locale.US, "%.2f", lon)}",
      name = "Local Micro-Catchment",
      huc8 = "UNASSIGNED",
      huc8Name = "Regional Drainage",
      states = "--",
      areaSqKm = 38.5,
      areaSqMi = 14.8,
      rings = listOf(ring),
      centroid = LatLon(lat, lon),
      isEstimatedFallback = true,
    )
  }

  suspend fun fetchNearbyGauges(lat: Double, lon: Double): List<RiverGauge> =
    withContext(Dispatchers.IO) {
      // Try 0.45 deg (~50km) first; expand to 0.95 deg (~105km) if sparse
      val primary = queryUsgsAndNwps(lat, lon, 0.45)
      if (primary.isNotEmpty()) {
        primary
      } else {
        queryUsgsAndNwps(lat, lon, 0.95)
      }
    }

  private suspend fun queryUsgsAndNwps(
    lat: Double,
    lon: Double,
    deltaDeg: Double,
  ): List<RiverGauge> = coroutineScope {
    val minLat = (lat - deltaDeg).coerceIn(-89.0, 89.0)
    val maxLat = (lat + deltaDeg).coerceIn(-89.0, 89.0)
    val minLon = (lon - deltaDeg).coerceIn(-179.9, 179.9)
    val maxLon = (lon + deltaDeg).coerceIn(-179.9, 179.9)

    val usgsDeferred = async { queryUsgsNwisBbox(minLon, minLat, maxLon, maxLat) }
    val nwpsDeferred = async { queryNoaaNwpsBbox(minLon, minLat, maxLon, maxLat) }

    val usgsMap = usgsDeferred.await()
    val nwpsThresholds = nwpsDeferred.await()

    usgsMap.values
      .mapNotNull { acc ->
        if (acc.stagePoints.isEmpty() && acc.flowPoints.isEmpty()) return@mapNotNull null
        val distanceKm = HydrologyEngine.haversineKm(lat, lon, acc.lat, acc.lon)
        val mergedEpochs =
          (acc.stagePoints.keys + acc.flowPoints.keys + acc.precipPoints.keys).distinct().sorted()
        val readings =
          mergedEpochs.map { epoch ->
            val st = acc.stagePoints[epoch]
            val fl = acc.flowPoints[epoch]
            val pr = acc.precipPoints[epoch]
            GaugeReading(
              timestampIso = acc.isoByEpoch[epoch] ?: "",
              epochMillis = epoch,
              stageFt = st,
              flowCfs = fl,
              precipIn = pr,
            )
          }

        val stagePairs = acc.stagePoints.entries.map { it.key to it.value }.sortedBy { it.first }
        val currentStage = stagePairs.lastOrNull()?.second
        val flowPairs = acc.flowPoints.entries.map { it.key to it.value }.sortedBy { it.first }
        val currentFlow = flowPairs.lastOrNull()?.second
        val lastIso =
          acc.isoByEpoch[mergedEpochs.lastOrNull()] ?: ""

        val officialThresholds = nwpsThresholds[acc.siteCode]
        val thresholds =
          if (officialThresholds != null &&
            (officialThresholds.actionFt != null || officialThresholds.minorFt != null)
          ) {
            officialThresholds
          } else {
            HydrologyEngine.deriveFallbackThresholds(
              observedStages = stagePairs.map { it.second },
              currentStageFt = currentStage,
            )
          }

        val rateOfRise = HydrologyEngine.computeRateOfRiseFtPerHr(stagePairs)
        val risk = HydrologyEngine.classifyStageRisk(currentStage, thresholds)

        RiverGauge(
          siteCode = acc.siteCode,
          name = acc.siteName,
          lat = acc.lat,
          lon = acc.lon,
          distanceKm = distanceKm,
          currentStageFt = currentStage,
          currentFlowCfs = currentFlow,
          rateOfRiseFtPerHr = rateOfRise,
          lastObservationIso = lastIso,
          readings24h = readings,
          thresholds = thresholds,
          currentRisk = risk,
        )
      }
      .sortedBy { it.distanceKm }
      .take(15)
  }

  private class GaugeAccumulator(
    val siteCode: String,
    val siteName: String,
    val lat: Double,
    val lon: Double,
  ) {
    val stagePoints = mutableMapOf<Long, Double>()
    val flowPoints = mutableMapOf<Long, Double>()
    val precipPoints = mutableMapOf<Long, Double>()
    val isoByEpoch = mutableMapOf<Long, String>()
  }

  private fun queryUsgsNwisBbox(
    minLon: Double,
    minLat: Double,
    maxLon: Double,
    maxLat: Double,
  ): Map<String, GaugeAccumulator> {
    val result = mutableMapOf<String, GaugeAccumulator>()
    try {
      val bbox =
        String.format(
          Locale.US,
          "%.4f,%.4f,%.4f,%.4f",
          minLon,
          minLat,
          maxLon,
          maxLat,
        )
      val url =
        "https://waterservices.usgs.gov/nwis/iv/?format=json&bBox=$bbox" +
          "&parameterCd=00065,00060,00045&period=PT24H&siteStatus=active"
      val json = executeGetJson(url) ?: return result
      val valueObj = json.optJSONObject("value") ?: return result
      val timeSeries = valueObj.optJSONArray("timeSeries") ?: return result

      for (i in 0 until timeSeries.length()) {
        val ts = timeSeries.optJSONObject(i) ?: continue
        val sourceInfo = ts.optJSONObject("sourceInfo") ?: continue
        val siteName = sourceInfo.optString("siteName", "USGS Gauge")
        val siteCodes = sourceInfo.optJSONArray("siteCode") ?: continue
        if (siteCodes.length() == 0) continue
        val siteCode = siteCodes.getJSONObject(0).optString("value")
        if (siteCode.isBlank()) continue

        val geoLoc =
          sourceInfo.optJSONObject("geoLocation")?.optJSONObject("geogLocation") ?: continue
        val gLat = geoLoc.optDouble("latitude", Double.NaN)
        val gLon = geoLoc.optDouble("longitude", Double.NaN)
        if (gLat.isNaN() || gLon.isNaN()) continue

        val varCode =
          ts.optJSONObject("variable")
            ?.optJSONArray("variableCode")
            ?.optJSONObject(0)
            ?.optString("value") ?: continue

        val acc =
          result.getOrPut(siteCode) {
            GaugeAccumulator(siteCode, siteName, gLat, gLon)
          }

        val valuesArr = ts.optJSONArray("values")?.optJSONObject(0)?.optJSONArray("value") ?: continue
        for (j in 0 until valuesArr.length()) {
          val entry = valuesArr.optJSONObject(j) ?: continue
          val rawVal = entry.optString("value").toDoubleOrNull() ?: continue
          if (rawVal <= -999.0) continue
          val dt = entry.optString("dateTime")
          val epoch = parseIsoTimestamp(dt) ?: continue
          acc.isoByEpoch[epoch] = dt
          when (varCode) {
            "00065" -> acc.stagePoints[epoch] = rawVal
            "00060" -> acc.flowPoints[epoch] = rawVal
            "00045" -> acc.precipPoints[epoch] = rawVal
          }
        }
      }
    } catch (_: Exception) {
    }
    return result
  }

  private fun queryNoaaNwpsBbox(
    minLon: Double,
    minLat: Double,
    maxLon: Double,
    maxLat: Double,
  ): Map<String, FloodThresholds> {
    val map = mutableMapOf<String, FloodThresholds>()
    try {
      val url =
        String.format(
          Locale.US,
          "https://api.water.noaa.gov/nwps/v1/gauges?bbox.xmin=%.4f&bbox.ymin=%.4f&bbox.xmax=%.4f&bbox.ymax=%.4f&srid=EPSG_4326",
          minLon,
          minLat,
          maxLon,
          maxLat,
        )
      val json = executeGetJson(url) ?: return map
      val gauges = json.optJSONArray("gauges") ?: return map
      for (i in 0 until gauges.length()) {
        val g = gauges.optJSONObject(i) ?: continue
        val usgsId = g.optString("usgsId").trim()
        if (usgsId.isBlank()) continue
        val categories = g.optJSONObject("flood")?.optJSONObject("categories") ?: continue
        val action = parseValidStage(categories.optJSONObject("action"))
        val minor = parseValidStage(categories.optJSONObject("minor"))
        val moderate = parseValidStage(categories.optJSONObject("moderate"))
        val major = parseValidStage(categories.optJSONObject("major"))
        if (action != null || minor != null || moderate != null || major != null) {
          map[usgsId] =
            FloodThresholds(
              actionFt = action,
              minorFt = minor,
              moderateFt = moderate,
              majorFt = major,
              source = "NOAA NWPS Official Flood Stage",
            )
        }
      }
    } catch (_: Exception) {
    }
    return map
  }

  private fun parseValidStage(obj: JSONObject?): Double? {
    if (obj == null) return null
    val stage = obj.optDouble("stage", Double.NaN)
    return if (!stage.isNaN() && stage > -900.0) stage else null
  }

  suspend fun fetchActiveNwsAlerts(lat: Double, lon: Double): List<WeatherAlertItem> =
    withContext(Dispatchers.IO) {
      val list = mutableListOf<WeatherAlertItem>()
      try {
        val url = String.format(Locale.US, "https://api.weather.gov/alerts/active?point=%.4f,%.4f", lat, lon)
        val json = executeGetJson(url, nwsHeaders = true) ?: return@withContext list
        val features = json.optJSONArray("features") ?: return@withContext list
        for (i in 0 until features.length()) {
          val props = features.optJSONObject(i)?.optJSONObject("properties") ?: continue
          val event = props.optString("event")
          // Keep hydrological & severe storm alerts
          val lower = event.lowercase(Locale.US)
          if ("flood" in lower || "rain" in lower || "storm" in lower || "hurricane" in lower || "hydro" in lower) {
            list.add(
              WeatherAlertItem(
                id = props.optString("id", "nws-$i"),
                event = event,
                severity = props.optString("severity", "Moderate"),
                headline = props.optString("headline", event),
                description = props.optString("description", ""),
                effectiveIso = props.optString("effective", ""),
                expiresIso = props.optString("expires", ""),
                senderName = props.optString("senderName", "NOAA National Weather Service"),
              )
            )
          }
        }
      } catch (_: Exception) {
      }
      list
    }

  suspend fun fetchPrecipForecast(lat: Double, lon: Double): NwsPrecipBundle =
    withContext(Dispatchers.IO) {
      // Primary: NOAA NWS Gridpoint QPF
      val nws = queryNwsPrecip(lat, lon)
      if (nws != null && nws.hourlyForecast.isNotEmpty()) {
        return@withContext nws
      }
      // Fallback: Open-Meteo global high-res QPF
      val openMeteo = queryOpenMeteoPrecip(lat, lon)
      NwsPrecipBundle(
        office = nws?.office,
        gridpoint = nws?.gridpoint,
        hourlyForecast = openMeteo,
        sourceLabel = if (openMeteo.isNotEmpty()) "Open-Meteo QPF Fallback" else "QPF Unavailable",
      )
    }

  private fun queryNwsPrecip(lat: Double, lon: Double): NwsPrecipBundle? {
    return try {
      val pointUrl = String.format(Locale.US, "https://api.weather.gov/points/%.4f,%.4f", lat, lon)
      val pointJson = executeGetJson(pointUrl, nwsHeaders = true) ?: return null
      val props = pointJson.optJSONObject("properties") ?: return null
      val office = props.optString("cwa").ifBlank { props.optString("gridId") }
      val gridX = props.optInt("gridX", -1)
      val gridY = props.optInt("gridY", -1)
      val gridLabel = if (gridX >= 0 && gridY >= 0) "$office ($gridX,$gridY)" else office
      val gridDataUrl = props.optString("forecastGridData")
      if (gridDataUrl.isBlank()) {
        return NwsPrecipBundle(office, gridLabel, emptyList(), "NOAA NWS")
      }
      val gridJson = executeGetJson(gridDataUrl, nwsHeaders = true) ?: return null
      val gridProps = gridJson.optJSONObject("properties") ?: return null
      val qpfValues =
        gridProps.optJSONObject("quantitativePrecipitation")?.optJSONArray("values")
          ?: JSONArray()
      val popValues =
        gridProps.optJSONObject("probabilityOfPrecipitation")?.optJSONArray("values")
          ?: JSONArray()

      val popByHour = mutableMapOf<Long, Int>()
      for (i in 0 until popValues.length()) {
        val item = popValues.optJSONObject(i) ?: continue
        val validTime = item.optString("validTime")
        val prob = item.optDouble("value", Double.NaN)
        if (prob.isNaN()) continue
        expandIsoInterval(validTime).forEach { epoch ->
          popByHour[epoch] = prob.toInt()
        }
      }

      val hourlyList = mutableListOf<HourlyPrecipForecast>()
      val isoFmt = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US).apply {
        timeZone = TimeZone.getTimeZone("UTC")
      }
      for (i in 0 until qpfValues.length()) {
        val item = qpfValues.optJSONObject(i) ?: continue
        val validTime = item.optString("validTime")
        val mmTotal = item.optDouble("value", Double.NaN)
        if (mmTotal.isNaN()) continue
        val hours = expandIsoInterval(validTime)
        if (hours.isEmpty()) continue
        val inchesPerHour = max(0.0, (mmTotal / 25.4) / hours.size)
        for (epoch in hours) {
          hourlyList.add(
            HourlyPrecipForecast(
              epochMillis = epoch,
              isoTime = isoFmt.format(java.util.Date(epoch)),
              precipInches = inchesPerHour,
              probabilityPct = popByHour[epoch],
            )
          )
        }
      }

      val sorted = hourlyList.sortedBy { it.epochMillis }.take(72)
      NwsPrecipBundle(
        office = office.ifBlank { null },
        gridpoint = gridLabel.ifBlank { null },
        hourlyForecast = sorted,
        sourceLabel = "NOAA NWS Gridpoint QPF",
      )
    } catch (_: Exception) {
      null
    }
  }

  private fun queryOpenMeteoPrecip(lat: Double, lon: Double): List<HourlyPrecipForecast> {
    return try {
      val url =
        String.format(
          Locale.US,
          "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f" +
            "&hourly=precipitation,precipitation_probability&forecast_days=2&precipitation_unit=inch&timezone=UTC",
          lat,
          lon,
        )
      val json = executeGetJson(url) ?: return emptyList()
      val hourly = json.optJSONObject("hourly") ?: return emptyList()
      val times = hourly.optJSONArray("time") ?: return emptyList()
      val precips = hourly.optJSONArray("precipitation") ?: return emptyList()
      val probs = hourly.optJSONArray("precipitation_probability")
      val out = mutableListOf<HourlyPrecipForecast>()
      for (i in 0 until min(times.length(), precips.length())) {
        val tStr = times.optString(i) + ":00Z"
        val epoch = parseIsoTimestamp(tStr) ?: continue
        val pIn = precips.optDouble(i, 0.0).coerceAtLeast(0.0)
        val prob = probs?.optInt(i, -1)?.takeIf { it >= 0 }
        out.add(
          HourlyPrecipForecast(
            epochMillis = epoch,
            isoTime = tStr,
            precipInches = pIn,
            probabilityPct = prob,
          )
        )
      }
      out
    } catch (_: Exception) {
      emptyList()
    }
  }

  private fun executeGetJson(url: String, nwsHeaders: Boolean = false): JSONObject? {
    val builder = Request.Builder().url(url)
    if (nwsHeaders) {
      builder.header("User-Agent", "BasinWatch-Android/1.0 (hydrology-monitor)")
      builder.header("Accept", "application/geo+json, application/json")
    } else {
      builder.header("User-Agent", "BasinWatch-Android/1.0")
    }
    client.newCall(builder.build()).execute().use { resp ->
      if (!resp.isSuccessful) return null
      val body = resp.body?.string() ?: return null
      return JSONObject(body)
    }
  }

  /**
   * Parses ISO8601 validTime intervals like "2026-12-05T00:00:00+00:00/PT6H" into hourly epoch timestamps.
   */
  internal fun expandIsoInterval(validTime: String): List<Long> {
    val parts = validTime.split("/")
    if (parts.isEmpty()) return emptyList()
    val startEpoch = parseIsoTimestamp(parts[0]) ?: return emptyList()
    val durationHours =
      if (parts.size >= 2) parseIsoDurationHours(parts[1]) else 1
    return (0 until durationHours.coerceIn(1, 24)).map { h ->
      startEpoch + h * 3600_000L
    }
  }

  private fun parseIsoDurationHours(dur: String): Int {
    // Handles PT1H, PT6H, P1D, P1DT6H
    var totalHours = 0
    val dayMatch = Regex("(\\d+)D").find(dur)
    if (dayMatch != null) totalHours += dayMatch.groupValues[1].toIntOrNull()?.times(24) ?: 0
    val hrMatch = Regex("T.*?(\\d+)H").find(dur)
    if (hrMatch != null) totalHours += hrMatch.groupValues[1].toIntOrNull() ?: 0
    return max(1, totalHours)
  }

  internal fun parseIsoTimestamp(raw: String): Long? {
    if (raw.isBlank()) return null
    val patterns =
      listOf(
        "yyyy-MM-dd'T'HH:mm:ss.SSSXXX",
        "yyyy-MM-dd'T'HH:mm:ssXXX",
        "yyyy-MM-dd'T'HH:mm:ss'Z'",
        "yyyy-MM-dd'T'HH:mm'Z'",
      )
    for (p in patterns) {
      try {
        val sdf = SimpleDateFormat(p, Locale.US).apply {
          timeZone = TimeZone.getTimeZone("UTC")
        }
        val parsed = sdf.parse(raw)
        if (parsed != null) return parsed.time
      } catch (_: Exception) {
      }
    }
    return null
  }
}
