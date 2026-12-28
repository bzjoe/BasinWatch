package com.example.ui.components

import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.drawable.BitmapDrawable
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.graphics.createBitmap
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.example.model.FloodRiskLevel
import com.example.model.LatLon
import com.example.model.RiverGauge
import com.example.model.WatershedBoundary
import org.osmdroid.events.MapEventsReceiver
import org.osmdroid.tileprovider.tilesource.OnlineTileSourceBase
import org.osmdroid.tileprovider.tilesource.TileSourceFactory
import org.osmdroid.util.GeoPoint
import org.osmdroid.util.MapTileIndex
import org.osmdroid.views.CustomZoomButtonsController
import org.osmdroid.views.MapView
import org.osmdroid.views.overlay.MapEventsOverlay
import org.osmdroid.views.overlay.Marker
import org.osmdroid.views.overlay.Polygon
import java.util.Locale

enum class MapBaseLayer(val label: String) {
  USGS_TOPO("USGS Topo"),
  STREET("Street"),
}

private val UsgsTopoTileSource =
  object :
    OnlineTileSourceBase(
      "USGSTopo",
      0,
      16,
      256,
      "",
      arrayOf("https://basemap.nationalmap.gov/arcgis/rest/services/USGSTopo/MapServer/tile/"),
    ) {
    override fun getTileURLString(pMapTileIndex: Long): String {
      val z = MapTileIndex.getZoom(pMapTileIndex)
      val y = MapTileIndex.getY(pMapTileIndex)
      val x = MapTileIndex.getX(pMapTileIndex)
      return "$baseUrl$z/$y/$x"
    }
  }

@Composable
fun WatershedMapView(
  userLocation: LatLon,
  watershed: WatershedBoundary,
  gauges: List<RiverGauge>,
  selectedGaugeId: String?,
  baseLayer: MapBaseLayer,
  inspectMode: Boolean,
  recenterSignal: Int,
  onSelectGauge: (String) -> Unit,
  onInspectMapPoint: (Double, Double) -> Unit,
  modifier: Modifier = Modifier,
) {
  val context = LocalContext.current
  val lifecycleOwner = LocalLifecycleOwner.current

  val mapView = remember {
    MapView(context).apply {
      setMultiTouchControls(true)
      zoomController.setVisibility(CustomZoomButtonsController.Visibility.NEVER)
      controller.setZoom(11.5)
      controller.setCenter(GeoPoint(userLocation.lat, userLocation.lon))
    }
  }

  DisposableEffect(lifecycleOwner, mapView) {
    val observer = LifecycleEventObserver { _, event ->
      when (event) {
        Lifecycle.Event.ON_RESUME -> mapView.onResume()
        Lifecycle.Event.ON_PAUSE -> mapView.onPause()
        else -> Unit
      }
    }
    lifecycleOwner.lifecycle.addObserver(observer)
    onDispose {
      lifecycleOwner.lifecycle.removeObserver(observer)
      mapView.onDetach()
    }
  }

  AndroidView(
    factory = { mapView },
    modifier = modifier,
    update = { map ->
      val targetTileSource =
        when (baseLayer) {
          MapBaseLayer.USGS_TOPO -> UsgsTopoTileSource
          MapBaseLayer.STREET -> TileSourceFactory.MAPNIK
        }
      if (map.tileProvider.tileSource.name() != targetTileSource.name()) {
        map.setTileSource(targetTileSource)
      }

      map.overlays.clear()

      // Tap / Long-press map inspection overlay
      val eventsOverlay =
        MapEventsOverlay(
          object : MapEventsReceiver {
            override fun singleTapConfirmedHelper(p: GeoPoint?): Boolean {
              if (inspectMode && p != null) {
                onInspectMapPoint(p.latitude, p.longitude)
                return true
              }
              return false
            }

            override fun longPressHelper(p: GeoPoint?): Boolean {
              if (p != null) {
                onInspectMapPoint(p.latitude, p.longitude)
                return true
              }
              return false
            }
          },
        )
      map.overlays.add(eventsOverlay)

      // 1. HUC-12 Watershed Boundary Polygon(s)
      watershed.rings.forEach { ring ->
        if (ring.size >= 3) {
          val polygon = Polygon(map).apply {
            points = ring.map { GeoPoint(it.lat, it.lon) }
            fillPaint.color = Color.argb(46, 0, 119, 182)
            outlinePaint.color = Color.rgb(0, 119, 182)
            outlinePaint.strokeWidth = 5f
            title = "${watershed.name} (HUC-12 ${watershed.huc12})"
            snippet = String.format(Locale.US, "Drainage area: %.2f sq mi", watershed.areaSqMi)
          }
          map.overlays.add(polygon)
        }
      }

      // 2. River Gauge Markers color-coded by flood stage
      gauges.forEach { gauge ->
        val isSelected = gauge.siteCode == selectedGaugeId
        val marker = Marker(map).apply {
          position = GeoPoint(gauge.lat, gauge.lon)
          setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
          icon = createGaugeDrawable(context, gauge.currentRisk, isSelected)
          title = "USGS ${gauge.siteCode} • ${gauge.name}"
          val stageLabel =
            gauge.currentStageFt?.let { String.format(Locale.US, "%.2f ft", it) } ?: "N/A"
          val flowLabel =
            gauge.currentFlowCfs?.let { String.format(Locale.US, "%.0f cfs", it) } ?: "N/A"
          snippet = "Stage: $stageLabel | Flow: $flowLabel (${gauge.currentRisk.shortBadge})"
          setOnMarkerClickListener { m, _ ->
            onSelectGauge(gauge.siteCode)
            m.showInfoWindow()
            true
          }
        }
        map.overlays.add(marker)
      }

      // 3. User GPS / Inspected Location Marker
      val userMarker = Marker(map).apply {
        position = GeoPoint(userLocation.lat, userLocation.lon)
        setAnchor(Marker.ANCHOR_CENTER, Marker.ANCHOR_CENTER)
        icon = createLocationPinDrawable(context)
        title = "Monitored Point"
        snippet =
          String.format(
            Locale.US,
            "%.4f, %.4f • HUC-12 %s",
            userLocation.lat,
            userLocation.lon,
            watershed.huc12,
          )
      }
      map.overlays.add(userMarker)

      // Recenter when location or recenterSignal changes
      val tagKey = "last_center_${userLocation.lat}_${userLocation.lon}_$recenterSignal"
      if (map.tag != tagKey) {
        map.tag = tagKey
        map.controller.animateTo(GeoPoint(userLocation.lat, userLocation.lon))
      }

      map.invalidate()
    },
  )
}

private fun createGaugeDrawable(
  context: android.content.Context,
  risk: FloodRiskLevel,
  selected: Boolean,
): BitmapDrawable {
  val size = if (selected) 56 else 44
  val bmp = createBitmap(size, size)
  val canvas = Canvas(bmp)
  val cx = size / 2f
  val cy = size / 2f

  if (selected) {
    val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
      color = Color.argb(90, 0, 168, 232)
      style = Paint.Style.FILL
    }
    canvas.drawCircle(cx, cy, size * 0.48f, haloPaint)
  }

  val borderPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.WHITE
    style = Paint.Style.FILL
  }
  canvas.drawCircle(cx, cy, size * 0.36f, borderPaint)

  val fillPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = risk.colorHex.toInt()
    style = Paint.Style.FILL
  }
  canvas.drawCircle(cx, cy, size * 0.28f, fillPaint)

  return BitmapDrawable(context.resources, bmp)
}

private fun createLocationPinDrawable(context: android.content.Context): BitmapDrawable {
  val size = 54
  val bmp = createBitmap(size, size)
  val canvas = Canvas(bmp)
  val cx = size / 2f
  val cy = size / 2f

  val halo = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.argb(65, 0, 119, 182)
    style = Paint.Style.FILL
  }
  canvas.drawCircle(cx, cy, 24f, halo)

  val ring = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.WHITE
    style = Paint.Style.FILL
  }
  canvas.drawCircle(cx, cy, 13f, ring)

  val core = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.rgb(11, 31, 51)
    style = Paint.Style.FILL
  }
  canvas.drawCircle(cx, cy, 9f, core)

  return BitmapDrawable(context.resources, bmp)
}
