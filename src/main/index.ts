import { app, BrowserWindow, ipcMain, globalShortcut, screen, powerMonitor, protocol, net } from 'electron'
import { pathToFileURL } from 'url'
import { existsSync } from 'fs'
import {
  createMainWindow,
  getMainWindow,
  getCurrentIslandMode,
  setIslandWindowMode,
  enforceCenteredPosition,
  startActivationMonitor,
  stopActivationMonitor,
  toggleForceVisibleDebug,
  isForceVisibleActive,
  showChargingNotificationWindow,
  hideChargingNotificationWindow,
  showNotificationWindow,
  hideNotificationWindow,
  getHasShownWelcome,
  markWelcomeShown,
  resetWelcomeShownForResume,
  showIslandWindowForWelcome,
  handleRendererReady,
  setMockCursorPoint,
  updateActiveSurfaceRect,
  setWindowPinnedState,
  onWindowModeChange
} from './window'
import {
  createSetupWindow,
  closeSetupWindow,
  minimizeSetupWindow,
  getSetupWindow
} from './setupWindow'
import { setupTray, destroyTray, refreshTrayMenu } from './tray'
import { getSystemStats, startSystemMonitor, stopSystemMonitor } from './services/system'
import {
  initClipboardStorage,
  startClipboardMonitor,
  stopClipboardMonitor,
  setClipboardPollInterval,
  flushClipboardPersistence,
  getClipboardHistory,
  copyText,
  copyImage,
  copyClipboardItem,
  getClipboardImagePreview,
  togglePinClipboardItem,
  removeClipboardItem,
  clearClipboard,
  onClipboardChange
} from './services/clipboard'
import {
  launchTarget,
  initLauncherStorage,
  startAppsIndexer,
  getInstalledApps,
  searchInstalledApps,
  launchApp,
  toggleStarApp,
  onAppsIndexChange,
  flushLauncherPersistence
} from './services/launcher'
import {
  getMediaState,
  controlMedia,
  selectMediaSource,
  startMediaMonitor,
  stopMediaMonitor,
  setMediaPollInterval,
  onMediaChange
} from './services/media'
import { getRoutines, toggleRoutine } from './services/routines'
import {
  executePowerAction,
  openQuickSetting,
  getClosableApps,
  closeAllUserApps
} from './services/power'
import {
  initAppGroupsStorage,
  getAppGroups,
  saveAppGroup,
  deleteAppGroup,
  launchAppGroup
} from './services/appGroups'
import {
  initPreferences,
  getPreferences,
  updatePreferences,
  getResolvedTheme,
  onPreferencesChange,
  onThemeChange
} from './services/preferences'
import {
  resolveActivePalette,
  startWallpaperMonitor,
  stopWallpaperMonitor,
  setWallpaperIdlePollingPaused,
  onDesktopWallpaperChange
} from './services/wallpaper'
import {
  startBatteryMonitor,
  stopBatteryMonitor,
  getBatteryState,
  requestBatteryRefresh
} from './services/battery'
import {
  selectWallpaperFolder,
  getSavedWallpaperImages,
  getWallpaperThumbnailAsync,
  getWallpaperImageMetaAsync,
  applyWallpaperAsDesktop,
  getCurrentDesktopWallpaper,
  getDesktopWallpaperState,
  onWallpaperFolderChange,
  stopWallpaperFolderWatch,
  cleanUpWallpaperTransition,
  getWallpaperTransitionState
} from './services/wallpaperGallery'
import {
  queryQuickSettingsState,
  getCachedQuickSettingsState,
  isQuickSettingsPopulated,
  toggleQuickSettingAction,
  getAvailableWifiNetworks,
  connectWifiNetwork,
  disconnectWifiNetwork,
  getPairedBluetoothDevices,
  getAvailableAudioOutputs,
  setAudioOutputDevice,
  startQuickSettingsMonitor,
  stopQuickSettingsMonitor,
  onQuickSettingsChange,
  updateQuickSettingsFromBattery,
  updateQuickSettingsFromMedia,
  updateQuickSettingsFromTheme,
  setQuickSettingsPollingInterval,
  refreshQuickSettingsState
} from './services/quick-settings'
import { IslandMode, UserPreferences, MediaControlAction, SetupCapabilityItem } from '../shared/types'
import { perfTracker } from '../shared/perf'
import {
  getResourceDiagnosticsSnapshot,
  isDiagnosticsEnabled,
  recordDiagnosticIpc,
  startDiagnosticsSampler,
  stopDiagnosticsSampler
} from './services/diagnostics'

app.setName('is-delulu')

// Enforce single instance lock
const gotTheLock = app.requestSingleInstanceLock()
if (!gotTheLock) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = getMainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
  })

  // NOTE: Do NOT call app.disableHardwareAcceleration().
  // Disabling hardware acceleration on Windows disables DirectComposition alpha blending,
  // which causes transparent windows to render with a solid default gray background brush.
  // Allow natural Chromium background/occlusion throttling when the island window is hidden.

  // Register secure custom schemes before app ready
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'wallpaper-thumb',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        bypassCSP: true,
        stream: true
      }
    },
    {
      scheme: 'atom',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        bypassCSP: true,
        stream: true
      }
    }
  ])

  // App lifecycle
  app.whenReady().then(() => {
    perfTracker.record('main_process_ready')

    // Register wallpaper thumbnail protocol handler
    protocol.handle('wallpaper-thumb', async (request) => {
      try {
        const parsed = new URL(request.url)
        let targetPath = parsed.searchParams.get('file') || ''
        if (!targetPath) {
          targetPath = decodeURIComponent(parsed.pathname)
          if (parsed.host && parsed.host.includes(':')) {
            targetPath = decodeURIComponent(`${parsed.host}${parsed.pathname}`)
          }
        }
        if (process.platform === 'win32' && targetPath.startsWith('/') && !targetPath.startsWith('//')) {
          targetPath = targetPath.slice(1)
        }

        if (!targetPath || !existsSync(targetPath)) {
          return new Response('File not found', { status: 404 })
        }

        // Return native pre-scaled 360x225 thumbnail
        const dataUrl = await getWallpaperThumbnailAsync(targetPath)
        if (dataUrl && dataUrl.startsWith('data:image/png;base64,')) {
          const buffer = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64')
          return new Response(buffer, {
            headers: {
              'Content-Type': 'image/png',
              'Cache-Control': 'public, max-age=86400'
            }
          })
        }

        return net.fetch(pathToFileURL(targetPath).toString())
      } catch (err) {
        console.error('[WallpaperProtocol] Error serving wallpaper-thumb:', err)
        return new Response('Error loading thumbnail', { status: 500 })
      }
    })

    // Register backward-compatible atom protocol handler
    protocol.handle('atom', async (request) => {
      try {
        const parsed = new URL(request.url)
        let targetPath = decodeURIComponent(parsed.pathname)
        if (parsed.host && parsed.host.includes(':')) {
          targetPath = decodeURIComponent(`${parsed.host}${parsed.pathname}`)
        }
        if (process.platform === 'win32' && targetPath.startsWith('/') && !targetPath.startsWith('//')) {
          targetPath = targetPath.slice(1)
        }

        if (targetPath && existsSync(targetPath)) {
          return net.fetch(pathToFileURL(targetPath).toString())
        }
        return new Response('File not found', { status: 404 })
      } catch {
        return new Response('Error loading atom resource', { status: 500 })
      }
    })

    // Initialize persistent user preferences
    const initialPrefs = initPreferences()
    setWindowPinnedState(Boolean(initialPrefs.isPinned))

    const mainWindow = createMainWindow()

    if (!initialPrefs.setupCompleted) {
      console.log('[is-delulu:setup] First launch detected; opening setup wizard window.')
      createSetupWindow()
    }

    try {
      setupTray()
    } catch (trayErr) {
      console.warn('[is-delulu] Tray icon setup deferred:', trayErr)
    }

    // Handshake: renderer signals ready when React root has mounted and drawn the initial frame
    ipcMain.handle('app:renderer-ready', () => {
      handleRendererReady()
    })

    ipcMain.handle('debug:get-perf-milestones', () => {
      return perfTracker.getMilestones()
    })

    ipcMain.on('debug:get-main-start-time', (event) => {
      event.returnValue = perfTracker.getStartTime()
    })

    ipcMain.handle('debug:record-animation-metrics', (_event, metrics) => {
      console.log('[MAIN ANIMATION LOG]', JSON.stringify(metrics))
    })

    // Start background services in phased stages so cold-start and Windows startup
    // remain completely responsive without CPU or disk contention.
    let sysTimer: NodeJS.Timeout | null = null

    // Stage 1: Real-time battery and wallpaper monitor (start immediately on window creation)
    let previousPowerConnected: boolean | null = null
    let previousEnergySaver: boolean | null = null
    let isInitialBatteryCheck = true

    startBatteryMonitor((batteryState) => {
        if (!mainWindow || mainWindow.isDestroyed()) return

        // Instantly synchronize Energy Saver & AC power state into Quick Settings
        updateQuickSettingsFromBattery(batteryState)

        const isConnected = batteryState.isOnAC === true || batteryState.isCharging === true
        const wasConnected = previousPowerConnected
        const isNowConnected = isConnected

        const currentEnergySaver = batteryState.isEnergySaver
        const wasEnergySaver = previousEnergySaver

        if (isInitialBatteryCheck) {
          isInitialBatteryCheck = false
          previousPowerConnected = isNowConnected
          if (currentEnergySaver !== null && currentEnergySaver !== undefined) {
            previousEnergySaver = currentEnergySaver
          }
          console.log(
            `[is-delulu:battery] Initial battery sync: pct=${batteryState.percent}%, AC=${batteryState.isOnAC}, charging=${batteryState.isCharging}, energySaver=${currentEnergySaver}`
          )
          mainWindow.webContents.send('battery:update', batteryState)
          return
        }

        // Genuine plug-in transition: false -> true, strictly excluding startup state
        const isNewPlugIn = wasConnected === false && isNowConnected === true
        previousPowerConnected = isNowConnected

        if (isNewPlugIn) {
          console.log('[is-delulu:battery] Genuine charger connection detected! Automatically revealing window.')
          showChargingNotificationWindow()
        }

        // Energy Saver state transitions: OFF -> ON and ON -> OFF
        let energySaverTransition: 'on' | 'off' | null = null
        if (
          currentEnergySaver !== null &&
          currentEnergySaver !== undefined &&
          wasEnergySaver !== null &&
          wasEnergySaver !== undefined
        ) {
          if (!wasEnergySaver && currentEnergySaver === true) {
            energySaverTransition = 'on'
          } else if (wasEnergySaver === true && currentEnergySaver === false) {
            energySaverTransition = 'off'
          }
        }

        if (currentEnergySaver !== null && currentEnergySaver !== undefined) {
          previousEnergySaver = currentEnergySaver
        }

        const isIslandExpanded = getCurrentIslandMode() === 'expanded'
        if (energySaverTransition && !isIslandExpanded) {
          console.log(
            `[is-delulu:battery] Energy Saver transition ${energySaverTransition === 'on' ? 'OFF -> ON' : 'ON -> OFF'} detected! Revealing window for notification (thresh=${batteryState.energySaverThreshold})`
          )
          showNotificationWindow('energy_saver')
        }

        mainWindow.webContents.send('battery:update', batteryState)
        if (isNewPlugIn) {
          mainWindow.webContents.send('battery:charging-started', batteryState)
        }
        if (energySaverTransition && !isIslandExpanded) {
          mainWindow.webContents.send('battery:energy-saver-changed', {
            mode: energySaverTransition,
            threshold: batteryState.energySaverThreshold
          })
        }
      })

      let stage2Timer: NodeJS.Timeout | null = null
      let activeTab = 'controls'
      const hasQuickSettingsIntegration = (p: UserPreferences): boolean =>
        p.integrations?.wifi !== false ||
        p.integrations?.bluetooth !== false ||
        p.integrations?.audio !== false ||
        p.integrations?.energySaver !== false

      const sendStatsTick = (): void => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          const stats = getSystemStats()
          mainWindow.webContents.send('system:update', stats)
        }
      }

      const syncAdaptiveServicesForState = (explicitMode?: IslandMode): void => {
        const mode = explicitMode ?? getCurrentIslandMode()
        const prefs = getPreferences()

        // 1. Heavy System Telemetry (tasklist/netstat/nvidia-smi): active ONLY when expanded on Stats tab
        const shouldCollectSystemStats =
          prefs.integrations?.systemStats !== false &&
          mode === 'expanded' &&
          activeTab === 'stats'
        if (shouldCollectSystemStats) {
          startSystemMonitor(5000)
          sendStatsTick()
          if (!sysTimer) {
            sysTimer = setInterval(sendStatsTick, 3000)
          }
        } else {
          stopSystemMonitor()
          if (sysTimer) {
            clearInterval(sysTimer)
            sysTimer = null
          }
        }

        // 2. Quick Settings Polling (pause timer when hidden/collapsed; native battery/media/theme push still active)
        if (hasQuickSettingsIntegration(prefs)) {
          if (mode === 'expanded') {
            setQuickSettingsPollingInterval(
              activeTab === 'controls' || activeTab === 'power' ? 1500 : 4000
            )
          } else {
            setQuickSettingsPollingInterval(0)
          }
        }

        // 3. Media Daemon Cadence (600ms expanded live waveform/scrubber, 1800ms collapsed mini, 4000ms hidden)
        if (prefs.integrations?.media !== false) {
          setMediaPollInterval(mode === 'expanded' ? 600 : mode === 'collapsed' ? 1800 : 4000)
        }

        // 4. Clipboard Safety Fallback Poll (native WM_CLIPBOARDUPDATE event listener remains active)
        if (prefs.integrations?.clipboard !== false) {
          setClipboardPollInterval(
            mode === 'expanded' && activeTab === 'clipboard'
              ? 1000
              : mode === 'expanded'
                ? 2500
                : 5000
          )
        }

        // 5. Wallpaper fallback polling paused while hidden (Themes fs.watch remains active)
        setWallpaperIdlePollingPaused(mode === 'hidden')
      }

      const startWallpaperWatcherIfNeeded = (p: UserPreferences): void => {
        if (p.integrations?.wallpaper !== false) {
          startWallpaperMonitor((palette) => {
            const current = getPreferences()
            if (current.accentMode === 'wallpaper' && mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('theme:accent-updated', palette)
            }
          })
        } else {
          stopWallpaperMonitor()
          stopWallpaperFolderWatch()
        }
      }

      onDesktopWallpaperChange(async () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          const desktopState = await getDesktopWallpaperState()
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('wallpaper:desktop-changed', desktopState)
          }
        }
      })

      onWallpaperFolderChange((changedFolder) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('wallpaper:folder-changed', { folderPath: changedFolder })
        }
      })

      // Start real-time desktop wallpaper change monitor only when needed
      startWallpaperWatcherIfNeeded(initialPrefs)

      // Hydrate persisted clipboard history synchronously before renderer secondary queries
      initClipboardStorage()
      initLauncherStorage()
      initAppGroupsStorage()

      // Immediately wire quicksettings listener and trigger early query when enabled
      onQuickSettingsChange((state) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('quicksettings:update', state)
        }
      })
      if (hasQuickSettingsIntegration(initialPrefs)) {
        queryQuickSettingsState().catch((err) => {
          console.warn('[is-delulu:quicksettings] Initial state query warning:', err)
        })
      }

    // Stage 2 (1400ms after window creation): GSMTC media daemon, clipboard history, telemetry, quick settings
    // Deferred until entrance slide settles so child process creation doesn't drop animation frames.
    stage2Timer = setTimeout(() => {
      stage2Timer = null
      const prefs = getPreferences()
      if (prefs.integrations?.clipboard !== false) {
        startClipboardMonitor()
      }
      if (prefs.integrations?.media !== false) {
        startMediaMonitor()
      }
      if (hasQuickSettingsIntegration(prefs)) {
        startQuickSettingsMonitor()
      }

      // Apply adaptive cadence immediately based on current mode & tab (Stats/QuickSettings/Media/Clipboard)
      syncAdaptiveServicesForState()
      onWindowModeChange((nextMode) => {
        syncAdaptiveServicesForState(nextMode)
      })
      startDiagnosticsSampler(() => ({ mode: getCurrentIslandMode(), tab: activeTab }))

      // Build/refresh Windows application index in the background
      startAppsIndexer()

      perfTracker.record('background_services_ready')
    }, 1400)

    // Dynamic service reconfiguration & renderer broadcast on preference changes
    onPreferencesChange((updatedPrefs) => {
      // Dynamic clipboard monitor
      if (updatedPrefs.integrations?.clipboard) {
        startClipboardMonitor()
      } else {
        stopClipboardMonitor()
      }

      // Dynamic media daemon
      if (updatedPrefs.integrations?.media) {
        startMediaMonitor()
      } else {
        stopMediaMonitor()
      }

      // Dynamic wallpaper monitor
      startWallpaperWatcherIfNeeded(updatedPrefs)

      // Dynamic quicksettings monitor
      if (hasQuickSettingsIntegration(updatedPrefs)) {
        startQuickSettingsMonitor()
      } else {
        stopQuickSettingsMonitor()
      }

      syncAdaptiveServicesForState()

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('preferences:changed', updatedPrefs)
      }
    })

    // Windows power suspend and resume lifecycle monitoring
    try {
      powerMonitor.on('suspend', () => {
        console.log('[is-delulu:lifecycle] Windows suspend event detected: pausing background monitors.')
        stopActivationMonitor()
        stopClipboardMonitor()
        stopMediaMonitor()
        stopWallpaperMonitor()
        stopWallpaperFolderWatch()
        stopQuickSettingsMonitor()
        stopSystemMonitor()
        if (sysTimer) {
          clearInterval(sysTimer)
          sysTimer = null
        }
        flushClipboardPersistence()
        flushLauncherPersistence()
      })

      powerMonitor.on('resume', () => {
        console.log('[is-delulu:lifecycle] Windows resume event detected: system resumed from sleep.')
        const prefs = getPreferences()
        startActivationMonitor()
        if (prefs.integrations?.clipboard !== false) {
          startClipboardMonitor()
        }
        if (prefs.integrations?.media !== false) {
          startMediaMonitor()
        }
        startWallpaperWatcherIfNeeded(prefs)
        if (hasQuickSettingsIntegration(prefs)) {
          startQuickSettingsMonitor()
        }
        syncAdaptiveServicesForState()
        // Reset welcome tracking so the resume greeting can play once
        resetWelcomeShownForResume()
        showIslandWindowForWelcome()
        // Immediately refresh battery status to reconcile state changes during sleep
        requestBatteryRefresh()
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('island:lifecycle-event', { type: 'resume' })
        }
      })
    } catch (err) {
      console.warn('[is-delulu:lifecycle] powerMonitor suspend/resume hooks unavailable:', err)
    }

    // Register global hotkey to toggle / summon island
    globalShortcut.register('CommandOrControl+Shift+Space', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      const current = getCurrentIslandMode()
      const next: IslandMode = current === 'expanded' ? 'collapsed' : 'expanded'
      setIslandWindowMode(next)
      syncAdaptiveServicesForState(next)
      if (next === 'expanded') refreshQuickSettingsState()
      mainWindow.webContents.send('island:mode-changed', next)
      mainWindow.show()
      mainWindow.focus()
      refreshTrayMenu()
    })

    // Register development debug hotkey to force island visible
    globalShortcut.register('CommandOrControl+Shift+D', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      const isForced = toggleForceVisibleDebug()
      mainWindow.webContents.send('debug:force-visible-changed', isForced)
    })

    // Stream clipboard changes to renderer
    onClipboardChange((items) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('clipboard:update', items)
      }
    })

    // Stream real GSMTC media changes to renderer
    onMediaChange((media) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('media:update', media)
      }
      updateQuickSettingsFromMedia(media.volume, media.isMuted)
    })

    // Stream discovered app index / usage updates to renderer
    onAppsIndexChange((appsData) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('launcher:apps-updated', appsData)
      }
    })

    // Stream theme changes to renderer
    onThemeChange((theme) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('theme:changed', theme)
      }
      updateQuickSettingsFromTheme(theme === 'dark')
    })

    app.on('before-quit', () => {
      if (stage2Timer) {
        clearTimeout(stage2Timer)
        stage2Timer = null
      }
      if (sysTimer) {
        clearInterval(sysTimer)
        sysTimer = null
      }
      stopActivationMonitor()
      stopClipboardMonitor()
      stopMediaMonitor()
      stopBatteryMonitor()
      stopWallpaperMonitor()
      stopWallpaperFolderWatch()
      stopQuickSettingsMonitor()
      stopSystemMonitor()
      stopDiagnosticsSampler()
      flushClipboardPersistence()
      flushLauncherPersistence()
      cleanUpWallpaperTransition()
      destroyTray()
      globalShortcut.unregisterAll()
    })

    ipcMain.handle('diagnostics:get-snapshot', () => {
      if (!isDiagnosticsEnabled()) return null
      return getResourceDiagnosticsSnapshot(getCurrentIslandMode(), activeTab)
    })

    // IPC Handlers - Window & Island Mode
    ipcMain.handle('island:set-mode', (_event, mode: IslandMode) => {
      setIslandWindowMode(mode)
      syncAdaptiveServicesForState(mode)
      if (mode === 'expanded') {
        refreshQuickSettingsState()
      }
      refreshTrayMenu()
    })

    ipcMain.handle('island:set-active-tab', (_event, tab: string) => {
      if (typeof tab === 'string' && tab.length > 0 && activeTab !== tab) {
        activeTab = tab
        syncAdaptiveServicesForState()
      }
    })

  ipcMain.handle('island:get-mode', () => {
    return getCurrentIslandMode()
  })

  ipcMain.handle('island:reset-position', () => {
    enforceCenteredPosition()
  })

  ipcMain.handle('island:minimize', () => {
    setIslandWindowMode('collapsed')
    syncAdaptiveServicesForState('collapsed')
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('island:mode-changed', 'collapsed')
    }
    refreshTrayMenu()
  })

  ipcMain.handle('island:close', () => {
    const prefs = getPreferences()
    const targetMode: IslandMode = prefs.isPinned ? 'collapsed' : 'hidden'
    setIslandWindowMode(targetMode)
    syncAdaptiveServicesForState(targetMode)
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('island:mode-changed', targetMode)
    }
    refreshTrayMenu()
  })

  ipcMain.handle('island:is-always-on-top', () => {
    return mainWindow && !mainWindow.isDestroyed() ? mainWindow.isAlwaysOnTop() : false
  })

  ipcMain.handle('island:set-always-on-top', (_event, enabled: boolean) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setAlwaysOnTop(Boolean(enabled), 'screen-saver')
    }
    updatePreferences({ isPinned: Boolean(enabled) })
  })

  // Set click-through for transparent window regions
  ipcMain.handle('window:set-ignore-mouse-events', (_event, ignore: boolean, forward = true) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (ignore) {
        mainWindow.setIgnoreMouseEvents(true, { forward: Boolean(forward) })
      } else {
        mainWindow.setIgnoreMouseEvents(false)
      }
    }
  })

  // Synchronize dynamic surface bounds from renderer for authoritative hit-testing
  ipcMain.handle('island:update-surface-bounds', (_event, bounds) => {
    recordDiagnosticIpc('island:update-surface-bounds')
    updateActiveSurfaceRect(bounds)
  })

  // Auto-collapse when clicking outside into another app (unless pinned)
  mainWindow.on('blur', () => {
    const prefs = getPreferences()
    if (!prefs.isPinned && getCurrentIslandMode() === 'expanded') {
      setIslandWindowMode('collapsed')
      syncAdaptiveServicesForState('collapsed')
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('island:mode-changed', 'collapsed')
      }
      refreshTrayMenu()
    }
  })

  // Preferences IPC Handlers
  ipcMain.handle('preferences:get', () => {
    return getPreferences()
  })

  ipcMain.handle('preferences:update', (_event, partial: Partial<UserPreferences>) => {
    const updated = updatePreferences(partial)
    if (partial.isPinned !== undefined) {
      setWindowPinnedState(Boolean(partial.isPinned))
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.setAlwaysOnTop(Boolean(partial.isPinned), 'screen-saver')
      }
    }
    if ((partial.accentMode !== undefined || partial.manualAccentColor !== undefined) && mainWindow && !mainWindow.isDestroyed()) {
      const palette = resolveActivePalette(updated)
      mainWindow.webContents.send('theme:accent-updated', palette)
    }
    return updated
  })

  ipcMain.handle('theme:get-resolved', () => {
    return getResolvedTheme()
  })

  ipcMain.handle('theme:get-accent-palette', () => {
    return resolveActivePalette(getPreferences())
  })

  // System stats
  ipcMain.handle('system:get-stats', () => {
    return getSystemStats()
  })

  // Clipboard operations
  ipcMain.handle('clipboard:get-history', () => {
    return getClipboardHistory()
  })

  ipcMain.handle('clipboard:copy', (_event, text: string) => {
    if (typeof text !== 'string') return false
    return copyText(text)
  })

  ipcMain.handle('clipboard:copy-image', (_event, dataUrl: string) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) return false
    return copyImage(dataUrl)
  })

  ipcMain.handle('clipboard:copy-item', (_event, id: string) => {
    if (typeof id !== 'string') return false
    return copyClipboardItem(id)
  })

  ipcMain.handle('clipboard:get-image-preview', (_event, id: string) => {
    if (typeof id !== 'string') return null
    return getClipboardImagePreview(id)
  })

  ipcMain.handle('clipboard:toggle-pin', (_event, id: string) => {
    if (typeof id !== 'string') return getClipboardHistory()
    return togglePinClipboardItem(id)
  })

  ipcMain.handle('clipboard:remove', (_event, id: string) => {
    if (typeof id !== 'string') return getClipboardHistory()
    return removeClipboardItem(id)
  })

  ipcMain.handle('clipboard:clear', () => {
    return clearClipboard()
  })

  // Launcher actions
  ipcMain.handle('launcher:open-target', async (_event, target: string) => {
    if (typeof target !== 'string') {
      return { success: false, message: 'Invalid target parameter' }
    }
    return launchTarget(target)
  })

  ipcMain.handle('launcher:get-apps', async (_event, forceRefresh?: boolean) => {
    return getInstalledApps(Boolean(forceRefresh))
  })

  ipcMain.handle('launcher:search-apps', async (_event, query: string) => {
    if (typeof query !== 'string') return []
    return searchInstalledApps(query)
  })

  ipcMain.handle('launcher:launch-app', async (_event, appId: string) => {
    if (typeof appId !== 'string') {
      return { success: false, message: 'Invalid app identifier' }
    }
    return launchApp(appId)
  })

  ipcMain.handle('launcher:toggle-star', (_event, appId: string) => {
    if (typeof appId !== 'string') return getInstalledApps(false)
    return toggleStarApp(appId)
  })

  ipcMain.handle('launcher:run-command', async (_event, commandId: string) => {
    switch (commandId) {
      case 'cmd-top': {
        const prefs = getPreferences()
        const next = !prefs.isPinned
        updatePreferences({ isPinned: next })
        return { success: true, message: `Pinned on top: ${next ? 'Enabled' : 'Disabled'}` }
      }
      case 'cmd-clear-clip': {
        clearClipboard()
        return { success: true, message: 'Clipboard cleared' }
      }
      case 'cmd-open-downloads': {
        return launchTarget('downloads')
      }
      case 'cmd-open-calc': {
        return launchTarget('calc.exe')
      }
      case 'cmd-open-taskmgr': {
        return launchTarget('taskmgr.exe')
      }
      case 'cmd-copy-sysinfo': {
        const stats = getSystemStats()
        const summary = `is-delulu Telemetry:\nOS: ${stats.platform} (${stats.arch})\nCPU: ${stats.cpuModel} (${stats.cpuUsage}%)\nMemory: ${stats.memoryUsedGb} GB / ${stats.memoryTotalGb} GB (${stats.memoryPercent}%)\nUptime: ${stats.uptimeFormatted}`
        copyText(summary)
        return { success: true, message: 'System summary copied to clipboard' }
      }
      case 'cmd-collapse': {
        setIslandWindowMode('collapsed')
        syncAdaptiveServicesForState('collapsed')
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('island:mode-changed', 'collapsed')
        }
        refreshTrayMenu()
        return { success: true, message: 'Island collapsed' }
      }
      default:
        return { success: false, message: `Unknown command: ${commandId}` }
    }
  })

  // Media
  ipcMain.handle('media:get-state', () => {
    return getMediaState()
  })

  ipcMain.handle(
    'media:control',
    (
      _event,
      action: MediaControlAction,
      value?: number | boolean,
      sessionId?: string,
      processId?: number
    ) => {
      return controlMedia(action, value, sessionId, processId)
    }
  )

  ipcMain.handle('media:select-source', (_event, sessionId: string) => {
    if (typeof sessionId !== 'string') return getMediaState()
    return selectMediaSource(sessionId)
  })

  // Quick Controls & Power Actions
  ipcMain.handle('power:execute', async (_event, action) => {
    return executePowerAction(action)
  })

  ipcMain.handle('power:list-closable-apps', async () => {
    return getClosableApps()
  })

  ipcMain.handle('power:close-all-apps', async (_event, targetPids?: number[]) => {
    const cleanPids = Array.isArray(targetPids)
      ? targetPids.filter((n) => typeof n === 'number' && Number.isInteger(n) && n > 0)
      : undefined
    return closeAllUserApps(cleanPids)
  })

  ipcMain.handle('power:get-app-groups', async () => {
    return getAppGroups()
  })

  ipcMain.handle('power:save-app-group', async (_event, profile) => {
    if (!profile || typeof profile !== 'object') return getAppGroups()
    return saveAppGroup(profile)
  })

  ipcMain.handle('power:delete-app-group', async (_event, profileId: string) => {
    if (typeof profileId !== 'string') return getAppGroups()
    return deleteAppGroup(profileId)
  })

  ipcMain.handle('power:launch-app-group', async (_event, profileId: string) => {
    if (typeof profileId !== 'string') {
      return {
        success: false,
        profileId: '',
        profileName: '',
        results: [],
        launchedCount: 0,
        alreadyRunningCount: 0,
        missingCount: 0,
        failedCount: 0,
        message: 'Invalid profile identifier'
      }
    }
    return launchAppGroup(profileId, (progress) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('power:app-group-progress', progress)
      }
    })
  })

  ipcMain.handle('quicksettings:open', async (_event, target) => {
    return openQuickSetting(target)
  })

  ipcMain.handle('audio:set-master-volume', async (_event, volume: number) => {
    await controlMedia('volume', volume)
    return true
  })

  // Quick Settings (Windows 11 Live State & Actions)
  ipcMain.handle('quicksettings:get-state', async () => {
    if (isQuickSettingsPopulated()) {
      const cached = getCachedQuickSettingsState()
      if (Date.now() - cached.timestamp > 4000) {
        queryQuickSettingsState()
          .then((state) => {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('quicksettings:update', state)
            }
          })
          .catch(() => {})
      }
      return cached
    }
    return queryQuickSettingsState()
  })

  ipcMain.handle(
    'quicksettings:toggle',
    async (
      _event,
      target: 'wifi' | 'bluetooth' | 'darkmode' | 'energysaver',
      value?: boolean
    ) => {
      return toggleQuickSettingAction(target, value)
    }
  )

  ipcMain.handle('quicksettings:get-wifi-networks', async () => {
    return getAvailableWifiNetworks()
  })

  ipcMain.handle('quicksettings:connect-wifi', async (_event, ssid: string, password?: string) => {
    return connectWifiNetwork(ssid, password)
  })

  ipcMain.handle('quicksettings:disconnect-wifi', async () => {
    const res = await disconnectWifiNetwork()
    return res.success
  })

  ipcMain.handle('quicksettings:get-bluetooth-devices', async () => {
    return getPairedBluetoothDevices()
  })

  ipcMain.handle('quicksettings:get-audio-outputs', async () => {
    return getAvailableAudioOutputs()
  })

  ipcMain.handle('quicksettings:set-audio-output', async (_event, deviceId: string) => {
    const res = await setAudioOutputDevice(deviceId)
    return res.success
  })

  ipcMain.handle('system:get-extended-stats', () => {
    return getSystemStats()
  })

  // Battery IPC handlers
  ipcMain.handle('battery:get-state', () => {
    return getBatteryState()
  })

  ipcMain.handle('battery:charging-started', () => {
    showChargingNotificationWindow()
  })

  ipcMain.handle('battery:charging-ended', () => {
    hideChargingNotificationWindow()
  })

  ipcMain.handle(
    'battery:notification-started',
    (_event, type: 'charging' | 'energy_saver' | 'low_battery') => {
      showNotificationWindow(type)
    }
  )

  ipcMain.handle('battery:notification-ended', () => {
    hideNotificationWindow()
  })

  // Routines
  ipcMain.handle('routines:get', () => {
    return getRoutines()
  })

  ipcMain.handle('routines:toggle', (_event, routineId: string) => {
    return toggleRoutine(routineId)
  })

  // Wallpaper Gallery
  ipcMain.handle('wallpaper:select-folder', async () => {
    const parent = getSetupWindow() || mainWindow
    return selectWallpaperFolder(parent)
  })

  ipcMain.handle('wallpaper:get-images', async (_event, folderPath?: string) => {
    return getSavedWallpaperImages(folderPath)
  })

  ipcMain.handle('wallpaper:get-thumbnail', async (_event, filePath: string) => {
    const dataUrl = await getWallpaperThumbnailAsync(filePath)
    return { dataUrl }
  })

  ipcMain.handle('wallpaper:apply-desktop', async (_event, filePath: string) => {
    return applyWallpaperAsDesktop(filePath)
  })

  ipcMain.handle('wallpaper:get-current-desktop', () => {
    return getCurrentDesktopWallpaper()
  })

  ipcMain.handle('wallpaper:get-desktop-state', async () => {
    return getDesktopWallpaperState()
  })

  ipcMain.handle('wallpaper:get-image-meta', async (_event, filePath: string) => {
    if (typeof filePath !== 'string') return { exists: false }
    return getWallpaperImageMetaAsync(filePath)
  })

  ipcMain.handle('wallpaper:get-transition-state', () => {
    return getWallpaperTransitionState()
  })

  // Welcome Lifecycle
  ipcMain.handle('island:get-welcome-shown', () => {
    return getHasShownWelcome()
  })

  ipcMain.handle('island:check-welcome', () => {
    const hasShown = getHasShownWelcome()
    const prefs = getPreferences()
    const shouldWelcome = !hasShown && Boolean(prefs.setupCompleted)
    console.log(`[MAIN ${Date.now()}] [is-delulu:lifecycle] island:check-welcome called. hasShown=${hasShown}`)
    return { shouldWelcome }
  })

  ipcMain.handle('island:mark-welcome-shown', () => {
    markWelcomeShown()
  })

  // Development diagnostics
  ipcMain.handle('debug:toggle-force-visible', () => {
    return toggleForceVisibleDebug()
  })

  ipcMain.handle('debug:simulate-cursor', (_event, pt: { x: number; y: number } | null) => {
    setMockCursorPoint(pt)
    return true
  })

  ipcMain.handle('debug:get-status', () => {
    return {
      forceVisible: isForceVisibleActive(),
      mode: getCurrentIslandMode(),
      bounds:
        mainWindow && !mainWindow.isDestroyed()
          ? mainWindow.getBounds()
          : { x: 0, y: 0, width: 0, height: 0 },
      cursor: screen.getCursorScreenPoint()
    }
  })

  // Setup Wizard & Integration Management
  ipcMain.handle('setup:get-state', async () => {
    const prefs = getPreferences()
    const qsState = getCachedQuickSettingsState()
    const battery = getBatteryState()

    const capabilities: SetupCapabilityItem[] = [
      {
        id: 'wifi',
        title: 'Wi-Fi Status & Controls',
        description: 'Reads local network adapter state, SSID, and connection status via netsh & WinRT.',
        supported: qsState.wifi.hasAdapter,
        enabled: prefs.integrations?.wifi ?? true,
        liveStatus: qsState.wifi.hasAdapter
          ? qsState.wifi.status === 'Connected'
            ? `Connected • ${qsState.wifi.ssid || 'Active Network'}`
            : qsState.wifi.status
          : 'No Wi-Fi Adapter Found',
        limitationNotice: qsState.wifi.hasAdapter ? undefined : 'No compatible Wi-Fi interface detected on this PC.'
      },
      {
        id: 'bluetooth',
        title: 'Bluetooth Devices',
        description: 'Queries local Bluetooth radio status and allows direct hardware toggling via WinRT API.',
        supported: qsState.bluetooth.hasHardware,
        enabled: prefs.integrations?.bluetooth ?? true,
        liveStatus: qsState.bluetooth.hasHardware ? `Hardware Active • ${qsState.bluetooth.status}` : 'No Bluetooth Hardware',
        limitationNotice: qsState.bluetooth.hasHardware ? undefined : 'No Bluetooth adapter detected on this system.'
      },
      {
        id: 'audio',
        title: 'Audio Output Switcher',
        description: 'Lists CoreAudio endpoints and switches active playback devices via Windows IPolicyConfig.',
        supported: true,
        enabled: prefs.integrations?.audio ?? true,
        liveStatus: qsState.audio.defaultOutputName ? `Active: ${qsState.audio.defaultOutputName}` : 'Endpoint Ready'
      },
      {
        id: 'media',
        title: 'Media Controls (GSMTC)',
        description: 'Streams track metadata and playback controls through Windows Global System Media Transport.',
        supported: true,
        enabled: prefs.integrations?.media ?? true,
        liveStatus: 'Windows Media Transport Ready'
      },
      {
        id: 'energySaver',
        title: 'Energy Saver & Power',
        description: 'Reads battery percentage and controls powercfg AC/DC throttling thresholds.',
        supported: qsState.energySaver.supported,
        enabled: prefs.integrations?.energySaver ?? true,
        liveStatus: battery.isOnAC ? 'AC Power Connected (Energy Saver inactive on AC)' : `Battery Power • ${battery.percent}%`,
        limitationNotice: 'On Windows 11, Energy Saver throttling is active only while operating on DC battery power.'
      },
      {
        id: 'systemStats',
        title: 'System Telemetry',
        description: 'Streams lightweight CPU, Memory, Disk, Network throughput, and GPU telemetry every 3 seconds.',
        supported: true,
        enabled: prefs.integrations?.systemStats ?? true,
        liveStatus: 'Local Diagnostics Ready'
      },
      {
        id: 'clipboard',
        title: 'Clipboard History (Opt-In)',
        description: 'Stores recent text clips locally with sensitive password/credential detection.',
        supported: true,
        enabled: prefs.integrations?.clipboard ?? false,
        liveStatus: prefs.integrations?.clipboard ? 'Active (Local Memory)' : 'Opt-In Required'
      },
      {
        id: 'wallpaper',
        title: 'Wallpaper Accent Theming',
        description: 'Scans your chosen directory to preview and apply wallpapers with adaptive color palettes.',
        supported: true,
        enabled: prefs.integrations?.wallpaper ?? true,
        liveStatus: prefs.wallpaperFolderPath ? `Folder: ${prefs.wallpaperFolderPath}` : 'System Wallpaper Sync'
      },
      {
        id: 'launchAtStartup',
        title: 'Launch at Startup',
        description: 'Automatically starts is-delulu when you sign in to Windows.',
        supported: true,
        enabled: Boolean(prefs.launchAtStartup),
        liveStatus: prefs.launchAtStartup ? 'Enabled' : 'Disabled'
      }
    ]

    return {
      preferences: prefs,
      capabilities,
      isFirstLaunch: !prefs.setupCompleted
    }
  })

  ipcMain.handle('setup:complete', async (_event, choices: Partial<UserPreferences>) => {
    const updated = updatePreferences({
      ...choices,
      setupCompleted: true
    })
    closeSetupWindow()
    showIslandWindowForWelcome()
    return updated
  })

  ipcMain.handle('setup:skip', async () => {
    const updated = updatePreferences({
      setupCompleted: true
    })
    closeSetupWindow()
    showIslandWindowForWelcome()
    return updated
  })

  ipcMain.handle('setup:open', () => {
    createSetupWindow()
  })

  ipcMain.handle('setup:close', () => {
    closeSetupWindow()
  })

  ipcMain.handle('setup:minimize', () => {
    minimizeSetupWindow()
  })

  ipcMain.handle('setup:clear-clipboard', () => {
    return clearClipboard()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'win32') {
    app.quit()
  }
})

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
}

