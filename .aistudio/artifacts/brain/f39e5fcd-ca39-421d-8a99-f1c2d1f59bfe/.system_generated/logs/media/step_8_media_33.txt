package com.example

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.HelpOutline
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Verified
import androidx.compose.material.icons.filled.Water
import androidx.compose.material.icons.outlined.Map
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material.icons.outlined.Water
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationRail
import androidx.compose.material3.NavigationRailItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.example.ui.DashboardUiState
import com.example.ui.WatershedViewModel
import com.example.ui.screens.AlertsSettingsScreen
import com.example.ui.screens.HelpScreen
import com.example.ui.screens.InsuranceLedgerScreen
import com.example.ui.screens.MapScreen
import com.example.ui.screens.OverviewScreen
import com.example.ui.theme.BasinWatchTheme
import com.example.ui.theme.JetBrainsMonoFamily

private const val ROUTE_HELP = "help"

private enum class BasinRoute(
  val route: String,
  val label: String,
  val selectedIcon: ImageVector,
  val unselectedIcon: ImageVector,
) {
  OVERVIEW("overview", "Watershed", Icons.Filled.Water, Icons.Outlined.Water),
  MAP("map", "Map", Icons.Filled.Map, Icons.Outlined.Map),
  LEDGER("ledger", "Insurance", Icons.Filled.Verified, Icons.Outlined.Verified),
  ALERTS("alerts", "Alerts", Icons.Filled.Notifications, Icons.Outlined.Notifications),
}

class MainActivity : ComponentActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    enableEdgeToEdge()
    setContent {
      BasinWatchTheme {
        BasinWatchApp()
      }
    }
  }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BasinWatchApp(viewModel: WatershedViewModel = viewModel()) {
  val context = LocalContext.current
  val uiState by viewModel.uiState.collectAsStateWithLifecycle()
  val settings by viewModel.userSettings.collectAsStateWithLifecycle()
  val auditRecords by viewModel.auditRecords.collectAsStateWithLifecycle()
  val bannerMessage by viewModel.statusBanner.collectAsStateWithLifecycle()

  val navController = rememberNavController()
  val navBackStackEntry by navController.currentBackStackEntryAsState()
  val currentRoute = navBackStackEntry?.destination?.route ?: BasinRoute.OVERVIEW.route
  val snackbarHostState = remember { SnackbarHostState() }

  val notificationLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
      if (granted) {
        viewModel.sendTestUrgentAlert()
      }
    }

  val locationLauncher =
    rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
      val fine = results[Manifest.permission.ACCESS_FINE_LOCATION] == true
      val coarse = results[Manifest.permission.ACCESS_COARSE_LOCATION] == true
      if (fine || coarse) {
        viewModel.refreshFromDeviceGps()
      } else {
        viewModel.onLocationPermissionMissing()
      }
    }

  fun hasLocationPermission(): Boolean {
    val fine =
      ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION) ==
        PackageManager.PERMISSION_GRANTED
    val coarse =
      ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION) ==
        PackageManager.PERMISSION_GRANTED
    return fine || coarse
  }

  fun requestLocationAndNotificationPermissions() {
    val perms = mutableListOf(
      Manifest.permission.ACCESS_FINE_LOCATION,
      Manifest.permission.ACCESS_COARSE_LOCATION,
    )
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      perms.add(Manifest.permission.POST_NOTIFICATIONS)
    }
    locationLauncher.launch(perms.toTypedArray())
  }

  LaunchedEffect(Unit) {
    if (hasLocationPermission()) {
      viewModel.refreshFromDeviceGps()
    } else {
      requestLocationAndNotificationPermissions()
    }
  }

  LaunchedEffect(bannerMessage) {
    val msg = bannerMessage
    if (msg != null) {
      snackbarHostState.showSnackbar(msg)
      viewModel.clearBanner()
    }
  }

  fun navigateTo(route: BasinRoute) {
    navController.navigate(route.route) {
      popUpTo(navController.graph.findStartDestination().id) { saveState = true }
      launchSingleTop = true
      restoreState = true
    }
  }

  BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
    val useRail = maxWidth >= 600.dp

    Scaffold(
      contentWindowInsets = WindowInsets.safeDrawing,
      snackbarHost = { SnackbarHost(snackbarHostState) },
      topBar = {
        val isOnHelp = currentRoute == ROUTE_HELP
        TopAppBar(
          navigationIcon = {
            if (isOnHelp) {
              IconButton(
                onClick = { navController.popBackStack() },
                modifier = Modifier.size(48.dp).testTag("help_back_button"),
              ) {
                Icon(
                  imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                  contentDescription = "Back",
                )
              }
            }
          },
          title = {
            Column {
              Text(
                text = "BASINWATCH",
                fontFamily = JetBrainsMonoFamily,
                fontWeight = FontWeight.Bold,
                fontSize = 16.sp,
                letterSpacing = 1.sp,
              )
              val subtitle =
                if (isOnHelp) {
                  "Help & Flood Warning Guide"
                } else {
                  when (val s = uiState) {
                    is DashboardUiState.Ready -> "HUC-12 ${s.snapshot.watershed.huc12}"
                    is DashboardUiState.Loading -> "Syncing USGS/NOAA feeds..."
                    else -> "Hydrologic Flood Telemetry"
                  }
                }
              Text(
                text = subtitle,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
              )
            }
          },
          actions = {
            if (!isOnHelp) {
              IconButton(
                onClick = { navController.navigate(ROUTE_HELP) { launchSingleTop = true } },
                modifier = Modifier.size(48.dp).testTag("topbar_help_button"),
              ) {
                Icon(
                  imageVector = Icons.AutoMirrored.Filled.HelpOutline,
                  contentDescription = "Help and warning guide",
                )
              }
              IconButton(
                onClick = {
                  if (hasLocationPermission()) {
                    viewModel.refreshFromDeviceGps()
                  } else {
                    requestLocationAndNotificationPermissions()
                  }
                },
                modifier = Modifier.size(48.dp).testTag("topbar_refresh_gps"),
              ) {
                Icon(Icons.Default.Refresh, contentDescription = "Refresh GPS telemetry")
              }
            }
          },
          colors =
            TopAppBarDefaults.topAppBarColors(
              containerColor = MaterialTheme.colorScheme.surface,
            ),
        )
      },
      bottomBar = {
        if (!useRail) {
          NavigationBar {
            BasinRoute.entries.forEach { dest ->
              val selected = currentRoute == dest.route
              NavigationBarItem(
                selected = selected,
                onClick = { navigateTo(dest) },
                icon = {
                  Icon(
                    imageVector = if (selected) dest.selectedIcon else dest.unselectedIcon,
                    contentDescription = dest.label,
                  )
                },
                label = { Text(dest.label) },
                modifier = Modifier.testTag("nav_tab_${dest.route}"),
              )
            }
          }
        }
      },
    ) { innerPadding ->
      Row(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
        if (useRail) {
          NavigationRail(modifier = Modifier.fillMaxHeight()) {
            BasinRoute.entries.forEach { dest ->
              val selected = currentRoute == dest.route
              NavigationRailItem(
                selected = selected,
                onClick = { navigateTo(dest) },
                icon = {
                  Icon(
                    imageVector = if (selected) dest.selectedIcon else dest.unselectedIcon,
                    contentDescription = dest.label,
                  )
                },
                label = { Text(dest.label) },
                modifier = Modifier.testTag("rail_tab_${dest.route}"),
              )
            }
          }
        }

        NavHost(
          navController = navController,
          startDestination = BasinRoute.OVERVIEW.route,
          modifier = Modifier.weight(1f).fillMaxHeight(),
        ) {
          composable(BasinRoute.OVERVIEW.route) {
            when (val state = uiState) {
              is DashboardUiState.NeedsLocationPermission ->
                LocationPermissionPrompt(
                  onGrantPermission = { requestLocationAndNotificationPermissions() },
                  onGoToCoordinateInspector = { navigateTo(BasinRoute.ALERTS) },
                )
              is DashboardUiState.Loading ->
                LoadingTelemetryState(message = state.statusMessage)
              is DashboardUiState.Error ->
                ErrorTelemetryState(
                  message = state.message,
                  onRetryGps = { viewModel.refreshFromDeviceGps() },
                  onOpenInspector = { navigateTo(BasinRoute.ALERTS) },
                )
              is DashboardUiState.Ready ->
                OverviewScreen(
                  snapshot = state.snapshot,
                  selectedProfile = settings.runoffProfile,
                  onSelectProfile = viewModel::updateRunoffProfile,
                  onSelectGauge = viewModel::selectGauge,
                  onRefreshGps = {
                    if (hasLocationPermission()) viewModel.refreshFromDeviceGps()
                    else requestLocationAndNotificationPermissions()
                  },
                  onCertifySnapshot = viewModel::captureCertifiedSnapshot,
                  onOpenMap = { navigateTo(BasinRoute.MAP) },
                )
            }
          }

          composable(BasinRoute.MAP.route) {
            when (val state = uiState) {
              is DashboardUiState.Ready ->
                MapScreen(
                  snapshot = state.snapshot,
                  onSelectGauge = viewModel::selectGauge,
                  onInspectMapPoint = { lat, lon ->
                    viewModel.inspectCoordinates(lat, lon, "Map Tap Inspection")
                  },
                  onRefreshGps = {
                    if (hasLocationPermission()) viewModel.refreshFromDeviceGps()
                    else requestLocationAndNotificationPermissions()
                  },
                )
              is DashboardUiState.Loading ->
                LoadingTelemetryState(message = state.statusMessage)
              else ->
                LocationPermissionPrompt(
                  onGrantPermission = { requestLocationAndNotificationPermissions() },
                  onGoToCoordinateInspector = { navigateTo(BasinRoute.ALERTS) },
                )
            }
          }

          composable(BasinRoute.LEDGER.route) {
            InsuranceLedgerScreen(
              records = auditRecords,
              canCaptureNow = uiState is DashboardUiState.Ready,
              onCaptureCertifiedSnapshot = viewModel::captureCertifiedSnapshot,
              onDeleteRecord = viewModel::deleteAuditRecord,
            )
          }

          composable(BasinRoute.ALERTS.route) {
            AlertsSettingsScreen(
              settings = settings,
              onToggleBackgroundMonitoring = viewModel::setBackgroundMonitoring,
              onSelectMinAlertLevel = viewModel::updateMinAlertLevel,
              onRequestNotificationPermission = {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                  notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
              },
              onSendTestAlert = viewModel::sendTestUrgentAlert,
              onInspectCoordinates = { lat, lon, label ->
                viewModel.inspectCoordinates(lat, lon, label)
                navigateTo(BasinRoute.OVERVIEW)
              },
            )
          }

          composable(ROUTE_HELP) {
            HelpScreen(
              activeSnapshot = (uiState as? DashboardUiState.Ready)?.snapshot,
              onGoToAlerts = {
                navController.popBackStack()
                navigateTo(BasinRoute.ALERTS)
              },
            )
          }
        }
      }
    }
  }
}

@Composable
private fun LocationPermissionPrompt(
  onGrantPermission: () -> Unit,
  onGoToCoordinateInspector: () -> Unit,
) {
  Box(
    modifier = Modifier.fillMaxSize().padding(24.dp),
    contentAlignment = Alignment.Center,
  ) {
    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Icon(
        Icons.Default.LocationOn,
        contentDescription = null,
        tint = MaterialTheme.colorScheme.primary,
        modifier = Modifier.size(48.dp),
      )
      Text(
        text = "GPS Required for Local Watershed Detection",
        style = MaterialTheme.typography.headlineSmall,
        textAlign = TextAlign.Center,
      )
      Text(
        text = "BasinWatch uses your device location to resolve your exact USGS HUC-12 sub-watershed, nearby river gauges, and NOAA precipitation alerts.",
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
      )
      Button(
        onClick = onGrantPermission,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("grant_location_button"),
      ) {
        Text("Allow Location & Alerts")
      }
      OutlinedButton(
        onClick = onGoToCoordinateInspector,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("manual_coords_fallback_button"),
      ) {
        Text("Enter Coordinates Manually")
      }
    }
  }
}

@Composable
private fun LoadingTelemetryState(message: String) {
  Box(
    modifier = Modifier.fillMaxSize().padding(24.dp),
    contentAlignment = Alignment.Center,
  ) {
    Column(horizontalAlignment = Alignment.CenterHorizontally) {
      CircularProgressIndicator()
      Spacer(modifier = Modifier.height(16.dp))
      Text(
        text = message,
        style = MaterialTheme.typography.bodyLarge,
        textAlign = TextAlign.Center,
      )
    }
  }
}

@Composable
private fun ErrorTelemetryState(
  message: String,
  onRetryGps: () -> Unit,
  onOpenInspector: () -> Unit,
) {
  Box(
    modifier = Modifier.fillMaxSize().padding(24.dp),
    contentAlignment = Alignment.Center,
  ) {
    Column(
      horizontalAlignment = Alignment.CenterHorizontally,
      verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
      Text(
        text = "Telemetry Sync Interrupted",
        style = MaterialTheme.typography.headlineSmall,
      )
      Text(
        text = message,
        style = MaterialTheme.typography.bodyMedium,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        textAlign = TextAlign.Center,
      )
      Button(
        onClick = onRetryGps,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("retry_gps_button"),
      ) {
        Text("Retry GPS & Telemetry")
      }
      OutlinedButton(
        onClick = onOpenInspector,
        modifier = Modifier.fillMaxWidth().heightIn(min = 48.dp).testTag("error_open_inspector"),
      ) {
        Text("Inspect Specific Coordinates")
      }
    }
  }
}
