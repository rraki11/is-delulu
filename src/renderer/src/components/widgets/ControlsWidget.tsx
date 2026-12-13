import React, { useState, useRef, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import {
  Wifi,
  WifiOff,
  Bluetooth,
  Volume2,
  VolumeX,
  Moon,
  Sun,
  Leaf,
  ChevronRight,
  ArrowLeft,
  Lock,
  RefreshCw,
  ExternalLink,
  Check
} from 'lucide-react'
import { useIslandStore } from '../../store/useIslandStore'
import { MediaPlayerCard } from './MediaPlayerCard'
import {
  HITODAMA_EASING,
  QuickSettingsState,
  WifiNetworkItem,
  BluetoothDeviceItem,
  AudioOutputDeviceItem
} from '../../shared'

type ActiveSubpanel = 'none' | 'wifi' | 'bluetooth' | 'audio'

export const ControlsWidget: React.FC = () => {
  const mediaState = useIslandStore((s) => s.mediaState)
  const setMediaState = useIslandStore((s) => s.setMediaState)
  const theme = useIslandStore((s) => s.theme)
  const setTheme = useIslandStore((s) => s.setTheme)
  const quickSettingsState = useIslandStore((s) => s.quickSettingsState)
  const setQuickSettingsState = useIslandStore((s) => s.setQuickSettingsState)
  const themeRef = useRef(theme)
  themeRef.current = theme
  const isMountedRef = useRef(true)
  const pendingTimersRef = useRef<Set<NodeJS.Timeout>>(new Set())

  const scheduleSafeTimeout = useCallback((fn: () => void, ms: number) => {
    const id = setTimeout(() => {
      pendingTimersRef.current.delete(id)
      if (isMountedRef.current) fn()
    }, ms)
    pendingTimersRef.current.add(id)
  }, [])

  // Live Windows 11 Quick Settings State - initialize with store cache or safe Off defaults
  const [qsState, setQsState] = useState<QuickSettingsState>(
    () =>
      quickSettingsState || {
        wifi: {
          enabled: false,
          connected: false,
          ssid: null,
          signal: 0,
          status: 'Off',
          hasAdapter: true
        },
        bluetooth: {
          enabled: false,
          hasHardware: true,
          status: 'Off',
          connectedDevice: null
        },
        audio: {
          defaultOutputName: 'Speakers',
          masterVolume: 75,
          isMuted: false
        },
        darkMode: {
          enabled: theme === 'dark',
          appsUseLightTheme: theme === 'dark' ? 0 : 1,
          systemUsesLightTheme: theme === 'dark' ? 0 : 1
        },
        energySaver: {
          enabled: false,
          supported: true,
          batteryPercent: 100,
          isPluggedIn: true
        },
        timestamp: 0
      }
  )

  // Keep qsState synchronized with global island store
  useEffect(() => {
    if (quickSettingsState) {
      setQsState(quickSettingsState)
    }
  }, [quickSettingsState])

  // Pending action locks to eliminate race conditions
  const isThemeTogglingRef = useRef(false)
  const [isThemeToggling, setIsThemeToggling] = useState(false)
  const isWifiTogglingRef = useRef(false)
  const [isWifiToggling, setIsWifiToggling] = useState(false)
  const isBtTogglingRef = useRef(false)
  const [isBtToggling, setIsBtToggling] = useState(false)
  const isEnergySaverTogglingRef = useRef(false)
  const [isEnergySaverToggling, setIsEnergySaverToggling] = useState(false)
  const [switchingAudioId, setSwitchingAudioId] = useState<string | null>(null)

  // Subpanel state
  const [activeSubpanel, setActiveSubpanel] = useState<ActiveSubpanel>('none')
  const [wifiNetworks, setWifiNetworks] = useState<WifiNetworkItem[]>([])
  const [isLoadingNetworks, setIsLoadingNetworks] = useState(false)
  const [selectedNetwork, setSelectedNetwork] = useState<string | null>(null)
  const [wifiPassword, setWifiPassword] = useState<string>('')
  const [wifiConnectStatus, setWifiConnectStatus] = useState<string | null>(null)

  const [btDevices, setBtDevices] = useState<BluetoothDeviceItem[]>([])
  const [isLoadingBt, setIsLoadingBt] = useState(false)

  const [audioOutputs, setAudioOutputs] = useState<AudioOutputDeviceItem[]>([])
  const [isLoadingAudio, setIsLoadingAudio] = useState(false)

  // Media Player State (real active source state without fabricated defaults)
  const activeMediaSource =
    mediaState?.sources?.find((s) => s.id === mediaState?.activeSessionId) ??
    mediaState?.sources?.[0] ??
    null
  const serverVolume = mediaState?.volume ?? qsState.audio.masterVolume ?? 75
  const isMuted = (mediaState?.isMuted ?? qsState.audio.isMuted) || serverVolume === 0
  const durationSec = mediaState?.hasSession
    ? activeMediaSource?.durationSec ?? mediaState?.durationSec ?? 0
    : 0
  const positionSec = mediaState?.hasSession
    ? activeMediaSource?.positionSec ?? mediaState?.positionSec ?? 0
    : 0

  // Local optimistic volume for zero-latency slider updates during wheel/drag
  const [localVolume, setLocalVolume] = useState<number>(serverVolume)
  const [isDragging, setIsDragging] = useState<boolean>(false)

  const sliderRef = useRef<HTMLDivElement>(null)
  const localVolumeRef = useRef<number>(serverVolume)
  const lastInteractionTimeRef = useRef<number>(0)
  const pendingVolumeRef = useRef<number | null>(null)
  const lastSentVolumeRef = useRef<number>(serverVolume)
  const isDispatchingRef = useRef<boolean>(false)
  const dispatchTimerRef = useRef<NodeJS.Timeout | null>(null)
  const wheelAccumulatorRef = useRef<number>(0)
  const lastWheelTimeRef = useRef<number>(0)

  // Keep synchronous ref aligned with localVolume state
  localVolumeRef.current = localVolume

  // 1. Initial State Fetch and Live Subscription
  useEffect(() => {
    isMountedRef.current = true
    const timers = pendingTimersRef.current

    const fetchInitial = async () => {
      try {
        if (window.isDelulu?.getQuickSettingsState) {
          const state = await window.isDelulu.getQuickSettingsState()
          if (isMountedRef.current && state) {
            setQsState(state)
            setQuickSettingsState(state)
            if (typeof state.darkMode?.enabled === 'boolean') {
              const intended = state.darkMode.enabled ? 'dark' : 'light'
              if (intended !== themeRef.current) setTheme(intended)
            }
          }
        }
      } catch (err) {
        console.warn('[ControlsWidget] Initial QS fetch failed:', err)
      }
    }

    fetchInitial()

    return () => {
      isMountedRef.current = false
      for (const id of timers) clearTimeout(id)
      timers.clear()
      if (dispatchTimerRef.current) {
        clearTimeout(dispatchTimerRef.current)
        dispatchTimerRef.current = null
      }
    }
  }, [setTheme, setQuickSettingsState])

  // Sync live Quick Settings state updates from shared Zustand store (single IPC listener in App.tsx)
  useEffect(() => {
    if (!quickSettingsState) return
    setQsState((prev) => ({
      ...quickSettingsState,
      darkMode: isThemeTogglingRef.current ? prev.darkMode : quickSettingsState.darkMode,
      bluetooth: isBtTogglingRef.current ? prev.bluetooth : quickSettingsState.bluetooth,
      wifi: isWifiTogglingRef.current ? prev.wifi : quickSettingsState.wifi,
      energySaver: isEnergySaverTogglingRef.current ? prev.energySaver : quickSettingsState.energySaver
    }))
    if (!isThemeTogglingRef.current && typeof quickSettingsState.darkMode?.enabled === 'boolean') {
      const intended = quickSettingsState.darkMode.enabled ? 'dark' : 'light'
      if (intended !== themeRef.current) setTheme(intended)
    }
  }, [quickSettingsState, setTheme])

  // Synchronize with external Windows volume changes when idle
  useEffect(() => {
    const timeSinceInteraction = Date.now() - lastInteractionTimeRef.current
    if (!isDragging && timeSinceInteraction > 350) {
      setLocalVolume(serverVolume)
      localVolumeRef.current = serverVolume
      lastSentVolumeRef.current = serverVolume
    }
  }, [serverVolume, isDragging])

  // Serialized, throttled IPC dispatcher avoiding race conditions on rapid wheel/drag input
  const scheduleVolumeDispatch = useCallback(() => {
    if (dispatchTimerRef.current) return

    dispatchTimerRef.current = setTimeout(async () => {
      dispatchTimerRef.current = null
      if (pendingVolumeRef.current === null) return
      const target = pendingVolumeRef.current

      if (target === lastSentVolumeRef.current) {
        pendingVolumeRef.current = null
        return
      }

      isDispatchingRef.current = true
      try {
        if (window.isDelulu?.setMasterVolume) {
          await window.isDelulu.setMasterVolume(target)
        } else if (window.isDelulu?.controlMedia) {
          await window.isDelulu.controlMedia('volume', target)
        }
        lastSentVolumeRef.current = target
      } catch (err) {
        console.error('[ControlsWidget] Failed to set master volume:', err)
      } finally {
        isDispatchingRef.current = false
        if (
          pendingVolumeRef.current !== null &&
          pendingVolumeRef.current !== lastSentVolumeRef.current
        ) {
          scheduleVolumeDispatch()
        } else {
          pendingVolumeRef.current = null
        }
      }
    }, 30)
  }, [])

  useEffect(() => {
    return () => {
      if (dispatchTimerRef.current) {
        clearTimeout(dispatchTimerRef.current)
      }
    }
  }, [])

  const applyVolume = useCallback(
    (action: number | ((prev: number) => number)) => {
      const next = typeof action === 'function' ? action(localVolumeRef.current) : action
      const clamped = Math.max(0, Math.min(100, Math.round(next)))
      lastInteractionTimeRef.current = Date.now()
      setLocalVolume(clamped)
      localVolumeRef.current = clamped
      pendingVolumeRef.current = clamped
      scheduleVolumeDispatch()
    },
    [scheduleVolumeDispatch]
  )

  // Shared wheel step computation for discrete wheel notches and smooth trackpad gestures
  const handleWheelLogic = useCallback(
    (deltaY: number) => {
      const now = Date.now()
      if (now - lastWheelTimeRef.current > 200) {
        wheelAccumulatorRef.current = 0
      }
      lastWheelTimeRef.current = now

      const WHEEL_STEP = 2 // 2 percentage points per wheel step

      let steps = 0
      if (Math.abs(deltaY) >= 40) {
        // Discrete mouse-wheel tick or fast flick
        steps = Math.max(1, Math.round(Math.abs(deltaY) / 100)) * Math.sign(-deltaY)
      } else {
        // Precision trackpad continuous gesture
        wheelAccumulatorRef.current += -deltaY
        const PIXELS_PER_STEP = 35
        if (Math.abs(wheelAccumulatorRef.current) >= PIXELS_PER_STEP) {
          steps = Math.trunc(wheelAccumulatorRef.current / PIXELS_PER_STEP)
          wheelAccumulatorRef.current -= steps * PIXELS_PER_STEP
        }
      }

      if (steps !== 0) {
        const deltaPercent = steps * WHEEL_STEP
        applyVolume((prev) => prev + deltaPercent)
      }
    },
    [applyVolume]
  )

  // Native non-passive wheel event listener to guarantee cancellation of container scrolling
  useEffect(() => {
    const sliderEl = sliderRef.current
    if (!sliderEl) return

    const handleNativeWheel = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      if (typeof e.stopImmediatePropagation === 'function') {
        e.stopImmediatePropagation()
      }
      handleWheelLogic(e.deltaY)
    }

    sliderEl.addEventListener('wheel', handleNativeWheel, { passive: false })
    return () => {
      sliderEl.removeEventListener('wheel', handleNativeWheel)
    }
  }, [handleWheelLogic])

  // Mouse wheel and trackpad scroll handler (React synthetic event fallback)
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault()
    e.stopPropagation()
    handleWheelLogic(e.deltaY)
  }

  // Pointer drag and click-to-set handlers
  const updateVolumeFromPointer = (clientX: number) => {
    if (!sliderRef.current) return
    const rect = sliderRef.current.getBoundingClientRect()
    if (rect.width <= 0) return
    const clickX = clientX - rect.left
    const percent = Math.round((clickX / rect.width) * 100)
    applyVolume(percent)
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return // Left click only
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setIsDragging(true)
    updateVolumeFromPointer(e.clientX)
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDragging) return
    e.preventDefault()
    e.stopPropagation()
    updateVolumeFromPointer(e.clientX)
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDragging) {
      setIsDragging(false)
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {}
    }
  }

  // Keyboard accessibility
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    let delta = 0
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      delta = e.shiftKey ? 5 : 2
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      delta = e.shiftKey ? -5 : -2
    } else if (e.key === 'Home') {
      applyVolume(0)
      e.preventDefault()
      e.stopPropagation()
      return
    } else if (e.key === 'End') {
      applyVolume(100)
      e.preventDefault()
      e.stopPropagation()
      return
    } else if (e.key === 'm' || e.key === 'M') {
      if (window.isDelulu?.controlMedia) {
        window.isDelulu.controlMedia('mute')
      }
      e.preventDefault()
      e.stopPropagation()
      return
    } else {
      return
    }
    e.preventDefault()
    e.stopPropagation()
    applyVolume(localVolumeRef.current + delta)
  }

  const formatTime = (sec: number): string => {
    const m = Math.floor(sec / 60)
    const s = String(Math.floor(sec % 60)).padStart(2, '0')
    return `${m}:${s}`
  }

  // ── Actions & Subpanel Loaders ─────────────────────────────────────────────

  const loadWifiNetworks = useCallback(async () => {
    setIsLoadingNetworks(true)
    try {
      if (window.isDelulu?.getWifiNetworks) {
        const nets = await window.isDelulu.getWifiNetworks()
        if (isMountedRef.current) setWifiNetworks(nets || [])
      }
    } catch (err) {
      console.warn('[ControlsWidget] getWifiNetworks failed:', err)
    } finally {
      if (isMountedRef.current) setIsLoadingNetworks(false)
    }
  }, [])

  const loadBluetoothDevices = useCallback(async () => {
    setIsLoadingBt(true)
    try {
      if (window.isDelulu?.getBluetoothDevices) {
        const devs = await window.isDelulu.getBluetoothDevices()
        if (isMountedRef.current) setBtDevices(devs || [])
      }
    } catch (err) {
      console.warn('[ControlsWidget] getBluetoothDevices failed:', err)
    } finally {
      if (isMountedRef.current) setIsLoadingBt(false)
    }
  }, [])

  const loadAudioOutputs = useCallback(async () => {
    setIsLoadingAudio(true)
    try {
      if (window.isDelulu?.getAudioOutputsList) {
        const outs = await window.isDelulu.getAudioOutputsList()
        if (isMountedRef.current) setAudioOutputs(outs || [])
      }
    } catch (err) {
      console.warn('[ControlsWidget] getAudioOutputsList failed:', err)
    } finally {
      if (isMountedRef.current) setIsLoadingAudio(false)
    }
  }, [])

  const handleSelectAudioOutput = async (deviceId: string) => {
    if (switchingAudioId) return
    setSwitchingAudioId(deviceId)

    // Optimistically select in local list
    setAudioOutputs((prev) =>
      prev.map((o) => ({
        ...o,
        isDefault: o.id === deviceId
      }))
    )

    try {
      if (window.isDelulu?.setAudioOutputDevice) {
        await window.isDelulu.setAudioOutputDevice(deviceId)
        await loadAudioOutputs()
        if (window.isDelulu?.getQuickSettingsState) {
          const updated = await window.isDelulu.getQuickSettingsState()
          if (isMountedRef.current && updated) {
            setQsState(updated)
            setQuickSettingsState(updated)
          }
        }
      }
    } catch (err) {
      console.warn('[ControlsWidget] setAudioOutputDevice failed:', err)
    } finally {
      if (isMountedRef.current) setSwitchingAudioId(null)
    }
  }

  const handleOpenWifiPanel = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setActiveSubpanel('wifi')
    if (window.isDelulu?.getQuickSettingsState) {
      window.isDelulu
        .getQuickSettingsState()
        .then((state) => {
          if (isMountedRef.current && state) {
            setQsState(state)
            setQuickSettingsState(state)
          }
        })
        .catch(() => {})
    }
    loadWifiNetworks()
  }

  const handleOpenBluetoothPanel = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setActiveSubpanel('bluetooth')
    loadBluetoothDevices()
  }

  const handleOpenAudioPanel = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    setActiveSubpanel('audio')
    loadAudioOutputs()
  }

  const handleToggleWifiPower = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    if (isWifiTogglingRef.current) return
    isWifiTogglingRef.current = true
    setIsWifiToggling(true)

    const targetWifi = !qsState.wifi.enabled
    const optimisticNext: QuickSettingsState = {
      ...qsState,
      wifi: {
        ...qsState.wifi,
        enabled: targetWifi,
        status: targetWifi ? (qsState.wifi.connected ? 'Connected' : 'Not connected') : 'Off',
        connected: targetWifi ? qsState.wifi.connected : false,
        ssid: targetWifi ? qsState.wifi.ssid : null,
        signal: targetWifi ? qsState.wifi.signal : 0
      }
    }
    setQsState(optimisticNext)
    setQuickSettingsState(optimisticNext)

    try {
      if (window.isDelulu?.toggleQuickSettingAction) {
        const updated = await window.isDelulu.toggleQuickSettingAction('wifi', targetWifi)
        if (isMountedRef.current && updated) {
          setQsState(updated)
          setQuickSettingsState(updated)
        }
        if (isMountedRef.current && activeSubpanel === 'wifi') loadWifiNetworks()
      }
    } catch (err) {
      console.warn('[ControlsWidget] Wi-Fi toggle failed:', err)
    } finally {
      scheduleSafeTimeout(() => {
        isWifiTogglingRef.current = false
        setIsWifiToggling(false)
      }, 500)
    }
  }

  const handleToggleBluetoothPower = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    if (isBtTogglingRef.current) return
    isBtTogglingRef.current = true
    setIsBtToggling(true)

    const targetBt = !qsState.bluetooth.enabled
    const optimisticNext: QuickSettingsState = {
      ...qsState,
      bluetooth: {
        ...qsState.bluetooth,
        enabled: targetBt,
        status: targetBt ? 'On' : 'Off'
      }
    }
    setQsState(optimisticNext)
    setQuickSettingsState(optimisticNext)

    try {
      if (window.isDelulu?.toggleQuickSettingAction) {
        const updated = await window.isDelulu.toggleQuickSettingAction('bluetooth', targetBt)
        if (isMountedRef.current && updated) {
          setQsState(updated)
          setQuickSettingsState(updated)
        }
        if (isMountedRef.current && activeSubpanel === 'bluetooth') loadBluetoothDevices()
      }
    } catch (err) {
      console.warn('[ControlsWidget] Bluetooth toggle failed:', err)
    } finally {
      scheduleSafeTimeout(() => {
        isBtTogglingRef.current = false
        setIsBtToggling(false)
      }, 500)
    }
  }

  const handleToggleDarkMode = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    if (isThemeTogglingRef.current) return
    isThemeTogglingRef.current = true
    setIsThemeToggling(true)

    const targetDarkMode = !qsState.darkMode.enabled
    const nextTheme = targetDarkMode ? 'dark' : 'light'

    const optimisticNext: QuickSettingsState = {
      ...qsState,
      darkMode: {
        ...qsState.darkMode,
        enabled: targetDarkMode,
        appsUseLightTheme: targetDarkMode ? 0 : 1,
        systemUsesLightTheme: targetDarkMode ? 0 : 1
      }
    }
    setQsState(optimisticNext)
    setQuickSettingsState(optimisticNext)
    setTheme(nextTheme)

    try {
      if (window.isDelulu?.toggleQuickSettingAction) {
        const updated = await window.isDelulu.toggleQuickSettingAction('darkmode', targetDarkMode)
        if (isMountedRef.current && updated) {
          setQsState(updated)
          setQuickSettingsState(updated)
          const confirmed = updated.darkMode.enabled ? 'dark' : 'light'
          setTheme(confirmed)
        }
      } else if (window.isDelulu?.updatePreferences) {
        await window.isDelulu.updatePreferences({ appearance: nextTheme })
      }
    } catch (err) {
      console.warn('[ControlsWidget] Dark Mode toggle failed:', err)
    } finally {
      scheduleSafeTimeout(() => {
        isThemeTogglingRef.current = false
        setIsThemeToggling(false)
      }, 350)
    }
  }

  const handleToggleEnergySaver = async (e?: React.MouseEvent) => {
    if (e) e.stopPropagation()
    if (isEnergySaverTogglingRef.current) return
    isEnergySaverTogglingRef.current = true
    setIsEnergySaverToggling(true)

    const targetES = !qsState.energySaver.enabled
    const optimisticNext: QuickSettingsState = {
      ...qsState,
      energySaver: {
        ...qsState.energySaver,
        enabled: targetES
      }
    }
    setQsState(optimisticNext)
    setQuickSettingsState(optimisticNext)

    try {
      if (window.isDelulu?.toggleQuickSettingAction) {
        const updated = await window.isDelulu.toggleQuickSettingAction('energysaver', targetES)
        if (isMountedRef.current && updated) {
          setQsState(updated)
          setQuickSettingsState(updated)
        }
      }
    } catch (err) {
      console.warn('[ControlsWidget] Energy Saver toggle failed:', err)
    } finally {
      scheduleSafeTimeout(() => {
        isEnergySaverTogglingRef.current = false
        setIsEnergySaverToggling(false)
      }, 350)
    }
  }

  const handleDisconnectWifi = async (e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      if (window.isDelulu?.disconnectWifi) {
        await window.isDelulu.disconnectWifi()
        if (window.isDelulu?.getQuickSettingsState) {
          const state = await window.isDelulu.getQuickSettingsState()
          if (isMountedRef.current && state) {
            setQsState(state)
            setQuickSettingsState(state)
          }
        }
        if (isMountedRef.current) loadWifiNetworks()
      }
    } catch (err) {
      console.warn('[ControlsWidget] disconnectWifi failed:', err)
    }
  }

  const handleConnectWifi = async (ssid: string) => {
    setWifiConnectStatus('Connecting...')
    try {
      if (window.isDelulu?.connectWifi) {
        const res = await window.isDelulu.connectWifi(ssid, wifiPassword || undefined)
        if (!isMountedRef.current) return
        if (res.success) {
          setWifiConnectStatus('Connected!')
          setWifiPassword('')
          setSelectedNetwork(null)
          if (window.isDelulu?.getQuickSettingsState) {
            const state = await window.isDelulu.getQuickSettingsState()
            if (isMountedRef.current && state) {
              setQsState(state)
              setQuickSettingsState(state)
            }
          }
          if (isMountedRef.current) loadWifiNetworks()
        } else {
          setWifiConnectStatus(res.message || 'Connection failed')
        }
      }
    } catch {
      if (isMountedRef.current) setWifiConnectStatus('Failed to connect')
    }
  }

  const handleMediaControl = async (
    action: 'prev' | 'toggle' | 'next' | 'seek',
    value?: number
  ): Promise<void> => {
    try {
      if (window.isDelulu?.controlMedia) {
        const targetId = activeMediaSource?.id || mediaState?.activeSessionId
        const updated = await window.isDelulu.controlMedia(
          action,
          value,
          targetId,
          activeMediaSource?.processId
        )
        if (isMountedRef.current && updated) {
          setMediaState(updated)
        }
      }
    } catch (err) {
      console.warn('[ControlsWidget] controlMedia failed:', err)
    }
  }

  const handleSelectMediaSource = async (sessionId: string): Promise<void> => {
    try {
      if (window.isDelulu?.selectMediaSource) {
        const updated = await window.isDelulu.selectMediaSource(sessionId)
        if (isMountedRef.current && updated) {
          setMediaState(updated)
        }
      } else if (window.isDelulu?.controlMedia) {
        const updated = await window.isDelulu.controlMedia('select-session', undefined, sessionId)
        if (isMountedRef.current && updated) {
          setMediaState(updated)
        }
      }
    } catch (err) {
      console.warn('[ControlsWidget] selectMediaSource failed:', err)
    }
  }

  // ── Render Subpanels ─────────────────────────────────────────────────────────

  const activeConnectedSSID =
    qsState.wifi.enabled && (qsState.wifi.connected || qsState.wifi.status === 'Connected')
      ? qsState.wifi.ssid || wifiNetworks.find((n) => n.isConnected)?.ssid || null
      : null

  const activeConnectedSignal =
    qsState.wifi.signal > 0
      ? qsState.wifi.signal
      : wifiNetworks.find((n) => n.ssid === activeConnectedSSID)?.signal ?? 80

  const lastWifiDiagSigRef = useRef<string>('')
  useEffect(() => {
    if (qsState.wifi) {
      const sig = `${qsState.wifi.enabled}|${qsState.wifi.status}|${qsState.wifi.connected}|${activeConnectedSSID || ''}`
      if (sig !== lastWifiDiagSigRef.current) {
        lastWifiDiagSigRef.current = sig
        console.log(
          `[ControlsWidget:WiFi:Diag] Render State -> Enabled: ${qsState.wifi.enabled}, Status: ${qsState.wifi.status}, Connected: ${qsState.wifi.connected}, SSID: ${qsState.wifi.ssid || '(none)'}, Signal: ${qsState.wifi.signal}%, ActiveConnectedSSID: ${activeConnectedSSID || '(none)'}`
        )
      }
    }
  }, [qsState.wifi, activeConnectedSSID])

  const renderSubpanelHeader = (title: string) => (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '2px 0 10px 0',
        borderBottom: '1px solid var(--divider-subtle)',
        marginBottom: '10px'
      }}
    >
      <button
        onClick={() => {
          setActiveSubpanel('none')
          setSelectedNetwork(null)
          setWifiConnectStatus(null)
        }}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          background: 'none',
          border: 'none',
          color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))',
          fontSize: '12px',
          fontWeight: 600,
          cursor: 'pointer',
          padding: '4px 6px',
          borderRadius: '6px'
        }}
      >
        <ArrowLeft size={14} />
        <span>Back</span>
      </button>

      <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--text-primary)' }}>{title}</span>

      <div style={{ width: '48px' }} />
    </div>
  )

  return (
    <div
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        width: '100%',
        maxWidth: '724px',
        margin: '0 auto',
        padding: '0',
        userSelect: 'none',
        boxSizing: 'border-box'
      }}
    >
      <AnimatePresence mode="wait">
        {/* ── Subpanel: Wi-Fi ──────────────────────────────────────────────── */}
        {activeSubpanel === 'wifi' && (
          <motion.div
            key="subpanel-wifi"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.18, ease: HITODAMA_EASING }}
            style={{
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              borderRadius: '16px',
              clipPath: 'inset(0 round 16px)',
              isolation: 'isolate',
              padding: '12px 14px',
              height: '210px',
              maxHeight: '210px',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              overflow: 'hidden',
              flexShrink: 0
            }}
          >
            <div style={{ flexShrink: 0 }}>
              {renderSubpanelHeader('Wi-Fi Networks')}
            </div>

            {/* Wi-Fi Radio Toggle Row */}
            <div
              style={{
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 10px',
                backgroundColor: 'var(--surface-glass-subtle)',
                border: '1px solid var(--surface-glass-border)',
                borderRadius: '10px',
                marginBottom: '8px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                {qsState.wifi.enabled ? (
                  <Wifi size={15} color="var(--text-accent, var(--hitodama-accent, #D7B56D))" />
                ) : (
                  <WifiOff size={15} color="var(--text-secondary)" />
                )}
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>Wi-Fi</span>
              </div>
              <button
                onClick={handleToggleWifiPower}
                disabled={isWifiToggling}
                style={{
                  padding: '3px 10px',
                  borderRadius: '9999px',
                  fontSize: '11px',
                  fontWeight: 600,
                  background: qsState.wifi.enabled
                    ? 'var(--surface-active-glass)'
                    : 'var(--control-chip-bg)',
                  color: qsState.wifi.enabled ? 'var(--text-accent)' : 'var(--text-secondary)',
                  border: qsState.wifi.enabled
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  cursor: isWifiToggling ? 'wait' : 'pointer'
                }}
              >
                {qsState.wifi.enabled ? 'On' : 'Off'}
              </button>
            </div>

            {/* Network List Area */}
            <div
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                paddingRight: '2px'
              }}
            >
              {!qsState.wifi.enabled ? (
                <div
                  style={{
                    padding: '24px 0',
                    textAlign: 'center',
                    color: '#8E919A',
                    fontSize: '12px'
                  }}
                >
                  {isLoadingNetworks && qsState.timestamp === 0
                    ? 'Checking Wi-Fi status...'
                    : 'Wi-Fi is turned off. Turn on to scan for nearby networks.'}
                </div>
              ) : (
                <>
                  {/* Current Connected Network Card */}
                  {activeConnectedSSID && (
                    <div
                      style={{
                        flexShrink: 0,
                        padding: '8px 10px',
                        background: 'var(--surface-active-glass)',
                        border: '1px solid var(--surface-active-border)',
                        borderRadius: '10px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        minHeight: '38px',
                        boxSizing: 'border-box'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                        <Check size={15} color="var(--text-accent, var(--hitodama-accent, #D7B56D))" style={{ flexShrink: 0 }} />
                        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                          <span
                            style={{
                              fontSize: '12px',
                              fontWeight: 600,
                              color: 'var(--text-primary)',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {activeConnectedSSID}
                          </span>
                          <span style={{ fontSize: '10px', color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))', fontWeight: 500 }}>
                            Connected • {activeConnectedSignal}%
                          </span>
                        </div>
                      </div>
                      <button
                        onClick={handleDisconnectWifi}
                        style={{
                          flexShrink: 0,
                          padding: '3px 9px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          backgroundColor: 'var(--control-chip-bg)',
                          color: 'var(--text-primary)',
                          border: '1px solid var(--surface-glass-border)',
                          cursor: 'pointer'
                        }}
                      >
                        Disconnect
                      </button>
                    </div>
                  )}

                  {/* Available Networks Header */}
                  <div
                    style={{
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      margin: '4px 0 2px 0'
                    }}
                  >
                    <span style={{ fontSize: '11px', color: '#8E919A', fontWeight: 600 }}>
                      Available Networks
                    </span>
                    <button
                      onClick={loadWifiNetworks}
                      disabled={isLoadingNetworks}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#8E919A',
                        cursor: 'pointer',
                        padding: '2px'
                      }}
                      title="Refresh networks"
                    >
                      <RefreshCw size={12} className={isLoadingNetworks ? 'spin-anim' : ''} />
                    </button>
                  </div>

                  {wifiNetworks
                    .filter((n) => n.ssid && n.ssid !== activeConnectedSSID && !n.isConnected)
                    .map((net) => (
                      <div
                        key={net.ssid}
                        style={{
                          flexShrink: 0,
                          backgroundColor: 'var(--surface-glass-subtle)',
                          border: '1px solid var(--surface-glass-border)',
                          borderRadius: '10px',
                          overflow: 'hidden',
                          boxSizing: 'border-box'
                        }}
                      >
                        <div
                          onClick={() => {
                            if (net.ssid === activeConnectedSSID || net.isConnected) return
                            setSelectedNetwork(selectedNetwork === net.ssid ? null : net.ssid)
                            setWifiPassword('')
                            setWifiConnectStatus(null)
                          }}
                          style={{
                            minHeight: '38px',
                            padding: '8px 10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            cursor: 'pointer',
                            boxSizing: 'border-box'
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                            <Wifi size={14} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                            <span
                              style={{
                                fontSize: '12px',
                                color: 'var(--text-primary)',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap'
                              }}
                            >
                              {net.ssid}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                            {net.auth !== 'Open' && <Lock size={12} color="var(--text-secondary)" />}
                            <span style={{ fontSize: '10px', color: 'var(--text-secondary)' }}>{net.signal}%</span>
                          </div>
                        </div>

                        {/* Password Entry Dropdown */}
                        {selectedNetwork === net.ssid && (
                          <div
                            style={{
                              flexShrink: 0,
                              padding: '8px 10px 10px 10px',
                              backgroundColor: 'var(--surface-inset)',
                              borderTop: '1px solid var(--divider-subtle)',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: '6px',
                              boxSizing: 'border-box'
                            }}
                          >
                            <input
                              type="password"
                              placeholder="Enter network password"
                              value={wifiPassword}
                              onChange={(e) => setWifiPassword(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleConnectWifi(net.ssid)
                              }}
                              style={{
                                width: '100%',
                                padding: '6px 8px',
                                borderRadius: '6px',
                                border: '1px solid var(--surface-glass-border)',
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-primary)',
                                fontSize: '11px',
                                outline: 'none',
                                boxSizing: 'border-box'
                              }}
                            />
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
                              <button
                                onClick={() => setSelectedNetwork(null)}
                                style={{
                                  padding: '3px 8px',
                                  borderRadius: '6px',
                                  fontSize: '11px',
                                  backgroundColor: 'transparent',
                                  color: 'var(--text-secondary)',
                                  border: 'none',
                                  cursor: 'pointer'
                                }}
                              >
                                Cancel
                              </button>
                              <button
                                onClick={() => handleConnectWifi(net.ssid)}
                                style={{
                                  padding: '3px 10px',
                                  borderRadius: '6px',
                                  fontSize: '11px',
                                  fontWeight: 600,
                                  background: 'var(--accent-pill-bg, var(--hitodama-accent, #D7B56D))',
                                  color: 'var(--wallpaper-accent-foreground, var(--text-on-accent, #141310))',
                                  border: 'none',
                                  cursor: 'pointer'
                                }}
                              >
                                Connect
                              </button>
                            </div>
                            {wifiConnectStatus && (
                              <span style={{ fontSize: '10px', color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))' }}>
                                {wifiConnectStatus}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                </>
              )}
            </div>
          </motion.div>
        )}

        {/* ── Subpanel: Bluetooth ────────────────────────────────────────── */}
        {activeSubpanel === 'bluetooth' && (
          <motion.div
            key="subpanel-bt"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.18, ease: HITODAMA_EASING }}
            style={{
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              borderRadius: '16px',
              clipPath: 'inset(0 round 16px)',
              isolation: 'isolate',
              padding: '12px 14px',
              height: '210px',
              maxHeight: '210px',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              overflow: 'hidden',
              flexShrink: 0
            }}
          >
            <div style={{ flexShrink: 0 }}>
              {renderSubpanelHeader('Bluetooth Devices')}
            </div>

            {/* Bluetooth Radio Toggle Row */}
            <div
              style={{
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '6px 10px',
                backgroundColor: 'var(--surface-glass-subtle)',
                border: '1px solid var(--surface-glass-border)',
                borderRadius: '10px',
                marginBottom: '8px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Bluetooth
                  size={15}
                  color={qsState.bluetooth.enabled ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)'}
                />
                <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>Bluetooth</span>
              </div>
              <button
                onClick={handleToggleBluetoothPower}
                disabled={isBtToggling}
                style={{
                  padding: '3px 10px',
                  borderRadius: '9999px',
                  fontSize: '11px',
                  fontWeight: 600,
                  background: qsState.bluetooth.enabled
                    ? 'var(--surface-active-glass)'
                    : 'var(--control-chip-bg)',
                  color: qsState.bluetooth.enabled ? 'var(--text-accent)' : 'var(--text-secondary)',
                  border: qsState.bluetooth.enabled
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  cursor: isBtToggling ? 'wait' : 'pointer'
                }}
              >
                {qsState.bluetooth.enabled ? 'On' : 'Off'}
              </button>
            </div>

            {/* Devices Area */}
            <div
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                paddingRight: '2px'
              }}
            >
              {!qsState.bluetooth.enabled ? (
                <div
                  style={{
                    padding: '24px 0',
                    textAlign: 'center',
                    color: '#8E919A',
                    fontSize: '12px'
                  }}
                >
                  Bluetooth is turned off. Turn on to connect your paired devices.
                </div>
              ) : (
                <>
                  <div
                    style={{
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      margin: '4px 0 2px 0'
                    }}
                  >
                    <span style={{ fontSize: '11px', color: '#8E919A', fontWeight: 600 }}>
                      Paired Devices
                    </span>
                    <button
                      onClick={loadBluetoothDevices}
                      disabled={isLoadingBt}
                      style={{
                        background: 'none',
                        border: 'none',
                        color: '#8E919A',
                        cursor: 'pointer',
                        padding: '2px'
                      }}
                      title="Refresh devices"
                    >
                      <RefreshCw size={12} className={isLoadingBt ? 'spin-anim' : ''} />
                    </button>
                  </div>

                  {btDevices.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '16px 0', color: '#8E919A', fontSize: '11px' }}>
                      No paired Bluetooth devices detected.
                    </div>
                  ) : (
                    btDevices.map((dev) => (
                      <div
                        key={dev.id}
                        style={{
                          flexShrink: 0,
                          minHeight: '38px',
                          padding: '8px 10px',
                          background: dev.isConnected ? 'var(--surface-active-glass)' : 'var(--surface-glass-subtle)',
                          border: dev.isConnected
                            ? '1px solid var(--surface-active-border)'
                            : '1px solid var(--surface-glass-border)',
                          borderRadius: '10px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          boxSizing: 'border-box'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                          <Bluetooth
                            size={14}
                            color={dev.isConnected ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)'}
                            style={{ flexShrink: 0 }}
                          />
                          <span
                            style={{
                              fontSize: '12px',
                              color: 'var(--text-primary)',
                              fontWeight: 500,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap'
                            }}
                          >
                            {dev.name}
                          </span>
                        </div>
                        <span
                          style={{
                            fontSize: '11px',
                            color: dev.isConnected ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)',
                            fontWeight: 500,
                            flexShrink: 0
                          }}
                        >
                          {dev.isConnected ? 'Connected' : 'Paired'}
                        </span>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>
          </motion.div>
        )}

        {/* ── Subpanel: Audio Output Devices ─────────────────────────────── */}
        {activeSubpanel === 'audio' && (
          <motion.div
            key="subpanel-audio"
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.18, ease: HITODAMA_EASING }}
            style={{
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              borderRadius: '16px',
              clipPath: 'inset(0 round 16px)',
              isolation: 'isolate',
              padding: '12px 14px',
              height: '210px',
              maxHeight: '210px',
              display: 'flex',
              flexDirection: 'column',
              boxSizing: 'border-box',
              overflow: 'hidden',
              flexShrink: 0
            }}
          >
            <div style={{ flexShrink: 0 }}>
              {renderSubpanelHeader('Sound Output')}
            </div>

            <div
              style={{
                flex: '1 1 auto',
                minHeight: 0,
                overflowY: 'auto',
                display: 'flex',
                flexDirection: 'column',
                gap: '6px',
                paddingRight: '2px'
              }}
            >
              <div
                style={{
                  flexShrink: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  margin: '4px 0 2px 0'
                }}
              >
                <span style={{ fontSize: '11px', color: '#8E919A', fontWeight: 600 }}>
                  Playback Devices
                </span>
                <button
                  onClick={loadAudioOutputs}
                  disabled={isLoadingAudio}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#8E919A',
                    cursor: 'pointer',
                    padding: '2px'
                  }}
                  title="Refresh audio outputs"
                >
                  <RefreshCw size={12} className={isLoadingAudio ? 'spin-anim' : ''} />
                </button>
              </div>

              {audioOutputs.map((out) => {
                const isSelected =
                  out.isDefault ||
                  (switchingAudioId ? out.id === switchingAudioId : false) ||
                  (qsState.audio.defaultOutputName &&
                    out.name.toLowerCase().includes(qsState.audio.defaultOutputName.toLowerCase()))
                const isPending = switchingAudioId === out.id
                return (
                  <div
                    key={out.id}
                    onClick={() => handleSelectAudioOutput(out.id)}
                    style={{
                      flexShrink: 0,
                      minHeight: '38px',
                      padding: '8px 10px',
                      background: isSelected ? 'var(--surface-active-glass)' : 'var(--surface-glass-subtle)',
                      border: isSelected
                        ? '1px solid var(--surface-active-border)'
                        : '1px solid var(--surface-glass-border)',
                      borderRadius: '10px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: isPending ? 'wait' : 'pointer',
                      transition: 'background 0.14s ease, border-color 0.14s ease',
                      boxSizing: 'border-box'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                      <Volume2
                        size={15}
                        color={isSelected ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)'}
                        style={{ flexShrink: 0 }}
                      />
                      <span
                        style={{
                          fontSize: '12px',
                          color: 'var(--text-primary)',
                          fontWeight: isSelected ? 600 : 500,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {out.name}
                      </span>
                    </div>
                    {isPending ? (
                      <RefreshCw
                        size={14}
                        className="spin-anim"
                        color="var(--text-accent, var(--hitodama-accent, #D7B56D))"
                        style={{ flexShrink: 0 }}
                      />
                    ) : isSelected ? (
                      <Check
                        size={14}
                        color="var(--text-accent, var(--hitodama-accent, #D7B56D))"
                        style={{ flexShrink: 0 }}
                      />
                    ) : null}
                  </div>
                )
              })}
            </div>
          </motion.div>
        )}

        {/* ── Main View (6 Quick Setting Tiles) ──────────────────────────── */}
        {activeSubpanel === 'none' && (
          <motion.div
            key="main-controls-tiles"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}
          >
            {/* ── Row 1 Tiles: Wi-Fi, Bluetooth, Audio ─────────────────────── */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '10px'
              }}
            >
              {/* Wi-Fi Tile */}
              <motion.div
                role="button"
                aria-label="Wi-Fi"
                onClick={handleOpenWifiPanel}
                style={{
                  height: '56px',
                  borderRadius: '14px',
                  clipPath: 'inset(0 round 14px)',
                  isolation: 'isolate',
                  padding: '10px 14px',
                  background: qsState.wifi.enabled
                    ? 'var(--surface-active-glass)'
                    : 'var(--surface-glass)',
                  border: qsState.wifi.enabled
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  boxShadow: qsState.wifi.enabled
                    ? 'var(--surface-active-shadow)'
                    : 'var(--surface-glass-shadow)',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  boxSizing: 'border-box'
                }}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                transition={{ duration: 0.16, ease: HITODAMA_EASING }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  {qsState.wifi.enabled ? (
                    <Wifi
                      size={18}
                      strokeWidth={2.2}
                      color="var(--text-accent, var(--hitodama-accent, #D7B56D))"
                      style={{ flexShrink: 0 }}
                    />
                  ) : (
                    <WifiOff size={18} strokeWidth={2.2} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                  )}
                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>Wi-Fi</span>
                    <span
                      style={{
                        fontSize: '11px',
                        color: 'var(--text-secondary)',
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {!qsState.wifi.enabled
                        ? 'Off'
                        : isWifiToggling
                        ? 'Updating...'
                        : qsState.wifi.status === 'Connecting'
                        ? 'Connecting...'
                        : (qsState.wifi.connected || qsState.wifi.status === 'Connected')
                        ? (activeConnectedSSID || qsState.wifi.ssid ? `Connected • ${activeConnectedSSID || qsState.wifi.ssid}` : 'Connected')
                        : 'Not connected'}
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={14}
                  style={{ opacity: qsState.wifi.enabled ? 0.75 : 0.4, color: 'var(--text-secondary)', flexShrink: 0 }}
                />
              </motion.div>

              {/* Bluetooth Tile */}
              <motion.div
                role="button"
                aria-label="Bluetooth"
                onClick={handleOpenBluetoothPanel}
                style={{
                  height: '56px',
                  borderRadius: '14px',
                  clipPath: 'inset(0 round 14px)',
                  isolation: 'isolate',
                  padding: '10px 14px',
                  background: qsState.bluetooth.enabled
                    ? 'var(--surface-active-glass)'
                    : 'var(--surface-glass)',
                  border: qsState.bluetooth.enabled
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  boxShadow: qsState.bluetooth.enabled
                    ? 'var(--surface-active-shadow)'
                    : 'var(--surface-glass-shadow)',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  boxSizing: 'border-box'
                }}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                transition={{ duration: 0.16, ease: HITODAMA_EASING }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  <Bluetooth
                    size={18}
                    strokeWidth={2.2}
                    color={
                      qsState.bluetooth.enabled
                        ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))'
                        : 'var(--text-secondary)'
                    }
                    style={{ flexShrink: 0 }}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>Bluetooth</span>
                    <span
                      style={{
                        fontSize: '11px',
                        color: 'var(--text-secondary)',
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {qsState.bluetooth.connectedDevice || qsState.bluetooth.status}
                    </span>
                  </div>
                </div>
                <ChevronRight
                  size={14}
                  style={{ opacity: qsState.bluetooth.enabled ? 0.75 : 0.4, color: 'var(--text-secondary)', flexShrink: 0 }}
                />
              </motion.div>

              {/* Audio Output Tile */}
              <motion.div
                role="button"
                aria-label="Sound Output"
                onClick={handleOpenAudioPanel}
                style={{
                  height: '56px',
                  borderRadius: '14px',
                  clipPath: 'inset(0 round 14px)',
                  isolation: 'isolate',
                  padding: '10px 14px',
                  background: 'var(--surface-active-glass)',
                  border: '1px solid var(--surface-active-border)',
                  boxShadow: 'var(--surface-active-shadow)',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  boxSizing: 'border-box'
                }}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                transition={{ duration: 0.16, ease: HITODAMA_EASING }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
                  <Volume2
                    size={18}
                    strokeWidth={2.2}
                    color="var(--text-accent, var(--hitodama-accent, #D7B56D))"
                    style={{ flexShrink: 0 }}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                    <span style={{ fontSize: '12px', fontWeight: 600 }}>Audio</span>
                    <span
                      style={{
                        fontSize: '11px',
                        color: 'var(--text-secondary)',
                        fontWeight: 500,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {qsState.audio.defaultOutputName.replace(/\s*\([^)]*\)/g, '') || 'Speakers'}
                    </span>
                  </div>
                </div>
                <ChevronRight size={14} style={{ opacity: 0.75, color: 'var(--text-secondary)', flexShrink: 0 }} />
              </motion.div>
            </div>

            {/* ── Row 2 Tiles: Dark Mode, Energy Saver ─────────────────────── */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(2, 1fr)',
                gap: '10px'
              }}
            >
              {/* Dark Mode */}
              <motion.div
                role="button"
                aria-label="Dark Mode"
                onClick={handleToggleDarkMode}
                style={{
                  height: '56px',
                  borderRadius: '14px',
                  clipPath: 'inset(0 round 14px)',
                  isolation: 'isolate',
                  padding: '10px 14px',
                  background: qsState.darkMode.enabled
                    ? 'var(--surface-active-glass)'
                    : 'var(--surface-glass)',
                  border: qsState.darkMode.enabled
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  boxShadow: qsState.darkMode.enabled
                    ? 'var(--surface-active-shadow)'
                    : 'var(--surface-glass-shadow)',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  cursor: isThemeToggling ? 'wait' : 'pointer',
                  boxSizing: 'border-box'
                }}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                transition={{ duration: 0.16, ease: HITODAMA_EASING }}
              >
                {qsState.darkMode.enabled ? (
                  <Moon
                    size={18}
                    strokeWidth={2.2}
                    color="var(--text-accent, var(--hitodama-accent, #D7B56D))"
                    style={{ flexShrink: 0 }}
                  />
                ) : (
                  <Sun size={18} strokeWidth={2.2} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                )}
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>Dark mode</span>
                  <span
                    style={{
                      fontSize: '11px',
                      color: 'var(--text-secondary)',
                      fontWeight: 500
                    }}
                  >
                    {qsState.darkMode.enabled ? 'On' : 'Off'}
                  </span>
                </div>
              </motion.div>

              {/* Energy Saver */}
              <motion.div
                role="button"
                aria-label="Energy Saver"
                onClick={handleToggleEnergySaver}
                style={{
                  height: '56px',
                  borderRadius: '14px',
                  clipPath: 'inset(0 round 14px)',
                  isolation: 'isolate',
                  padding: '10px 14px',
                  background: qsState.energySaver.enabled
                    ? 'var(--surface-active-glass)'
                    : 'var(--surface-glass)',
                  border: qsState.energySaver.enabled
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  boxShadow: qsState.energySaver.enabled
                    ? 'var(--surface-active-shadow)'
                    : 'var(--surface-glass-shadow)',
                  color: 'var(--text-primary)',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '10px',
                  cursor: isEnergySaverToggling ? 'wait' : 'pointer',
                  boxSizing: 'border-box'
                }}
                whileHover={{ scale: 1.01 }}
                whileTap={{ scale: 0.98 }}
                transition={{ duration: 0.16, ease: HITODAMA_EASING }}
                title={
                  qsState.energySaver.enabled
                    ? 'Energy Saver active'
                    : qsState.energySaver.isPluggedIn
                    ? 'Energy Saver off (Plugged into AC power)'
                    : 'Energy Saver off (On battery)'
                }
              >
                <Leaf size={18} strokeWidth={2.2} color={qsState.energySaver.enabled ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)'} style={{ flexShrink: 0 }} />
                <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                  <span style={{ fontSize: '12px', fontWeight: 600 }}>Energy Saver</span>
                  <span
                    style={{
                      fontSize: '11px',
                      color: 'var(--text-secondary)',
                      fontWeight: 500,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {isEnergySaverToggling
                      ? 'Updating...'
                      : qsState.energySaver.enabled
                      ? 'On'
                      : 'Off'}
                  </span>
                </div>
              </motion.div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Row 3: Master Volume Slider ────────────────────────────────────── */}
      <div
        ref={sliderRef}
        role="slider"
        tabIndex={0}
        aria-label="Master volume"
        aria-valuenow={Math.round(localVolume)}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuetext={`${Math.round(localVolume)}%${isMuted ? ' (Muted)' : ''}`}
        className="volume-slider"
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={handleKeyDown}
        title="Volume (Scroll, drag, or click to adjust)"
        style={{
          width: '100%',
          height: '42px',
          borderRadius: '9999px',
          clipPath: 'inset(0 round 9999px)',
          isolation: 'isolate',
          background: 'var(--slider-capsule-bg)',
          border: '1px solid var(--surface-glass-border)',
          boxShadow: 'var(--surface-glass-shadow)',
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: '14px',
          padding: '0 16px',
          cursor: 'ew-resize',
          overflow: 'hidden',
          userSelect: 'none',
          touchAction: 'none',
          overscrollBehavior: 'contain',
          outline: 'none',
          boxSizing: 'border-box'
        }}
      >
        <span style={{ display: 'flex', alignItems: 'center', flexShrink: 0, pointerEvents: 'none' }}>
          {isMuted ? (
            <VolumeX
              size={16}
              strokeWidth={2.2}
              color={theme === 'light' ? 'var(--text-primary)' : '#FFFFFF'}
            />
          ) : (
            <Volume2
              size={16}
              strokeWidth={2.2}
              color={theme === 'light' ? 'var(--text-primary)' : '#FFFFFF'}
            />
          )}
        </span>

        {/* Slim Horizontal Track + Adaptive Accent Fill & Thumb */}
        <div
          style={{
            flex: 1,
            height: '4px',
            borderRadius: '9999px',
            backgroundColor: 'var(--slider-track-bg)',
            position: 'relative',
            pointerEvents: 'none'
          }}
        >
          <div
            style={{
              height: '100%',
              width: `${Math.max(0, Math.min(100, localVolume))}%`,
              backgroundColor: isMuted
                ? 'var(--text-muted)'
                : 'var(--wallpaper-accent-primary, var(--hitodama-accent, #D7B56D))',
              borderRadius: '9999px',
              transition: isDragging ? 'none' : 'width 80ms ease-out'
            }}
          />
          <div
            style={{
              position: 'absolute',
              top: '50%',
              left: `calc(${Math.max(0, Math.min(100, localVolume))}% - 5px)`,
              transform: 'translateY(-50%)',
              width: '10px',
              height: '10px',
              borderRadius: '50%',
              background: isMuted
                ? 'var(--text-secondary)'
                : 'radial-gradient(circle at 35% 35%, #FFFFFF 15%, var(--wallpaper-accent-primary, var(--hitodama-accent, #D7B56D)) 100%)',
              boxShadow: isMuted
                ? 'none'
                : '0 0 8px var(--wallpaper-accent-glow, rgba(215, 181, 109, 0.35))',
              transition: isDragging ? 'none' : 'left 80ms ease-out'
            }}
          />
        </div>

        <span
          className="tabular-nums font-mono"
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
            fontWeight: 600,
            color: 'var(--text-primary)',
            minWidth: '34px',
            textAlign: 'right',
            flexShrink: 0,
            pointerEvents: 'none'
          }}
        >
          {Math.round(localVolume)}%
        </span>
      </div>

      {/* ── Row 4: Redesigned Glassmorphism Media Player Card ──────────────── */}
      <MediaPlayerCard
        mediaState={mediaState}
        outputName={qsState.audio.defaultOutputName || 'Speakers'}
        positionSec={positionSec}
        durationSec={durationSec}
        formattedPosition={formatTime(positionSec)}
        formattedDuration={formatTime(durationSec)}
        onPrev={() => handleMediaControl('prev')}
        onToggle={() => handleMediaControl('toggle')}
        onNext={() => handleMediaControl('next')}
        onSeek={(sec) => handleMediaControl('seek', sec)}
        onSelectSource={handleSelectMediaSource}
      />
    </div>
  )
}

export default ControlsWidget
