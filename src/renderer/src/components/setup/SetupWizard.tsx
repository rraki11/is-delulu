import React, { useState, useEffect } from 'react'
import {
  Wifi,
  Bluetooth,
  Volume2,
  Music,
  Zap,
  Activity,
  Clipboard,
  Folder,
  Power,
  Check,
  ChevronRight,
  ChevronLeft,
  ShieldCheck,
  AlertCircle,
  X,
  Minus,
  Sparkles,
  Lock,
  Trash2,
  CheckCircle2
} from 'lucide-react'
import {
  UserPreferences,
  SetupState,
  SetupCapabilityItem,
  IntegrationsPreferences
} from '../../../../shared/types'

interface SetupWizardProps {
  onComplete?: () => void
  isManageMode?: boolean
}

export const SetupWizard: React.FC<SetupWizardProps> = ({ onComplete, isManageMode = false }) => {
  const [step, setStep] = useState<1 | 2 | 3 | 4>(isManageMode ? 2 : 1)
  const [loading, setLoading] = useState(true)
  const [setupState, setSetupState] = useState<SetupState | null>(null)

  // Local form state
  const [integrations, setIntegrations] = useState<IntegrationsPreferences>({
    wifi: true,
    bluetooth: true,
    audio: true,
    media: true,
    energySaver: true,
    systemStats: true,
    clipboard: false,
    wallpaper: true
  })
  const [excludeSensitive, setExcludeSensitive] = useState(true)
  const [launchAtStartup, setLaunchAtStartup] = useState(false)
  const [wallpaperFolder, setWallpaperFolder] = useState('')
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null)
  const [isClearingClipboard, setIsClearingClipboard] = useState(false)

  const isMountedRef = React.useRef(true)
  const feedbackTimerRef = React.useRef<NodeJS.Timeout | null>(null)

  const setTimedFeedback = (msg: string): void => {
    setStatusFeedback(msg)
    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    feedbackTimerRef.current = setTimeout(() => {
      feedbackTimerRef.current = null
      if (isMountedRef.current) setStatusFeedback(null)
    }, 3000)
  }

  // Load initial capabilities and saved preferences
  useEffect(() => {
    isMountedRef.current = true
    const fetchState = async (): Promise<void> => {
      try {
        if (window.isDelulu?.getSetupState) {
          const state = await window.isDelulu.getSetupState()
          if (!isMountedRef.current) return
          setSetupState(state)
          if (state.preferences) {
            if (state.preferences.integrations) {
              setIntegrations({
                wifi: state.preferences.integrations.wifi ?? true,
                bluetooth: state.preferences.integrations.bluetooth ?? true,
                audio: state.preferences.integrations.audio ?? true,
                media: state.preferences.integrations.media ?? true,
                energySaver: state.preferences.integrations.energySaver ?? true,
                systemStats: state.preferences.integrations.systemStats ?? true,
                clipboard: state.preferences.integrations.clipboard ?? false,
                wallpaper: state.preferences.integrations.wallpaper ?? true
              })
            }
            if (state.preferences.clipboardPrivacy) {
              setExcludeSensitive(state.preferences.clipboardPrivacy.excludeSensitive ?? true)
            }
            setLaunchAtStartup(Boolean(state.preferences.launchAtStartup))
            setWallpaperFolder(state.preferences.wallpaperFolderPath || '')
          }
        }
      } catch (err) {
        console.error('[SetupWizard] Failed to load setup state:', err)
      } finally {
        if (isMountedRef.current) setLoading(false)
      }
    }
    fetchState()
    return () => {
      isMountedRef.current = false
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
    }
  }, [])

  const handleToggleIntegration = (key: keyof IntegrationsPreferences): void => {
    setIntegrations((prev) => ({
      ...prev,
      [key]: !prev[key]
    }))
  }

  const handleEnableAllIntegrations = (): void => {
    setIntegrations({
      wifi: true,
      bluetooth: true,
      audio: true,
      media: true,
      energySaver: true,
      systemStats: true,
      clipboard: integrations.clipboard, // Preserve clipboard opt-in requirement
      wallpaper: true
    })
  }

  const handleDisableAllIntegrations = (): void => {
    setIntegrations({
      wifi: false,
      bluetooth: false,
      audio: false,
      media: false,
      energySaver: false,
      systemStats: false,
      clipboard: false,
      wallpaper: false
    })
  }

  const handleSelectFolder = async (): Promise<void> => {
    try {
      if (window.isDelulu?.selectWallpaperFolder) {
        const res = await window.isDelulu.selectWallpaperFolder()
        if (isMountedRef.current && !res.canceled && res.folderPath) {
          setWallpaperFolder(res.folderPath)
          setTimedFeedback('Wallpaper directory linked.')
        }
      }
    } catch (err) {
      console.warn('[SetupWizard] Folder selection failed:', err)
    }
  }

  const handleClearClipboard = async (): Promise<void> => {
    setIsClearingClipboard(true)
    try {
      if (window.isDelulu?.clearClipboardHistory) {
        await window.isDelulu.clearClipboardHistory()
        if (isMountedRef.current) setTimedFeedback('Clipboard history cleared.')
      }
    } catch {
      setStatusFeedback('Failed to clear clipboard.')
    } finally {
      setIsClearingClipboard(false)
    }
  }

  const handleSaveAndLaunch = async (): Promise<void> => {
    const finalPreferences: Partial<UserPreferences> = {
      setupCompleted: true,
      launchAtStartup,
      integrations,
      clipboardPrivacy: {
        excludeSensitive
      },
      wallpaperFolderPath: wallpaperFolder
    }

    try {
      if (window.isDelulu?.completeSetup) {
        await window.isDelulu.completeSetup(finalPreferences)
      }
      if (onComplete) onComplete()
    } catch (err) {
      console.error('[SetupWizard] Failed to save setup preferences:', err)
    }
  }

  const handleSkip = async (): Promise<void> => {
    try {
      if (window.isDelulu?.skipSetup) {
        await window.isDelulu.skipSetup()
      }
      if (onComplete) onComplete()
    } catch (err) {
      console.error('[SetupWizard] Failed to skip setup:', err)
    }
  }

  const handleClose = async (): Promise<void> => {
    try {
      if (isManageMode) {
        if (window.isDelulu?.closeSetupWindow) {
          await window.isDelulu.closeSetupWindow()
        }
      } else {
        // If user closes setup window during initial launch, proceed with defaults
        await handleSkip()
      }
    } catch (err) {
      console.warn('[SetupWizard] Close failed:', err)
    }
  }

  const handleMinimize = async (): Promise<void> => {
    try {
      if (window.isDelulu?.minimizeSetupWindow) {
        await window.isDelulu.minimizeSetupWindow()
      }
    } catch (err) {
      console.warn('[SetupWizard] Minimize failed:', err)
    }
  }

  const getCapability = (id: keyof IntegrationsPreferences | 'launchAtStartup'): SetupCapabilityItem | undefined => {
    return setupState?.capabilities.find((c) => c.id === id)
  }

  const countEnabledIntegrations = (): number => {
    const keys: (keyof IntegrationsPreferences)[] = [
      'wifi',
      'bluetooth',
      'audio',
      'media',
      'energySaver',
      'systemStats'
    ]
    return keys.filter((k) => integrations[k]).length
  }

  return (
    <div
      style={{
        width: '100vw',
        height: '100vh',
        backgroundColor: '#121315',
        color: '#E6EDF3',
        fontFamily: 'var(--font-ui, "SF Pro Display", -apple-system, BlinkMacSystemFont, sans-serif)',
        display: 'flex',
        flexDirection: 'column',
        userSelect: 'none',
        overflow: 'hidden',
        border: '1px solid rgba(255, 255, 255, 0.08)',
        boxSizing: 'border-box'
      }}
    >
      {/* 1. Custom Titlebar with Draggable Region */}
      <div
        style={{
          height: '42px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 14px',
          backgroundColor: '#16171A',
          borderBottom: '1px solid rgba(255, 255, 255, 0.06)',
          appRegion: 'drag'
        } as React.CSSProperties}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <div
            style={{
              width: '18px',
              height: '10px',
              borderRadius: '5px',
              backgroundColor: '#000000',
              border: '1px solid var(--accent, #8B5CF6)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <div
              style={{
                width: '4px',
                height: '4px',
                borderRadius: '50%',
                backgroundColor: 'var(--accent, #8B5CF6)'
              }}
            />
          </div>
          <span style={{ fontSize: '12px', fontWeight: 600, letterSpacing: '0.02em' }}>
            is-delulu
          </span>
          <span
            style={{
              fontSize: '10px',
              padding: '1px 6px',
              borderRadius: '9999px',
              backgroundColor: 'rgba(255, 255, 255, 0.06)',
              color: '#8B949E',
              fontFamily: 'var(--font-mono, "Google Sans Code", monospace)'
            }}
          >
            {isManageMode ? 'Manage Integrations' : 'First-Launch Setup'}
          </span>
        </div>

        {/* Window Controls */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            appRegion: 'no-drag'
          } as React.CSSProperties}
        >
          <button
            onClick={handleMinimize}
            title="Minimize"
            style={{
              width: '26px',
              height: '24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              color: '#8B949E',
              cursor: 'pointer',
              borderRadius: '4px'
            }}
          >
            <Minus size={13} />
          </button>
          <button
            onClick={handleClose}
            title="Close"
            style={{
              width: '26px',
              height: '24px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              background: 'transparent',
              border: 'none',
              color: '#8B949E',
              cursor: 'pointer',
              borderRadius: '4px'
            }}
          >
            <X size={13} />
          </button>
        </div>
      </div>

      {/* 2. Step Progress Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '14px 24px',
          borderBottom: '1px solid rgba(255, 255, 255, 0.04)',
          backgroundColor: '#141517'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px', maxWidth: '520px', width: '100%' }}>
          {[
            { num: 1, label: 'Welcome' },
            { num: 2, label: 'System Integrations' },
            { num: 3, label: 'Preferences' },
            { num: 4, label: 'Ready' }
          ].map((item, idx) => {
            const isActive = step === item.num
            const isCompleted = step > item.num
            return (
              <React.Fragment key={item.num}>
                <div
                  onClick={() => {
                    // Allow navigating back or forward to visited steps
                    if (isCompleted || isManageMode) {
                      setStep(item.num as any)
                    }
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '8px',
                    cursor: isCompleted || isManageMode ? 'pointer' : 'default',
                    opacity: isActive ? 1 : isCompleted ? 0.8 : 0.4
                  }}
                >
                  <div
                    style={{
                      width: '22px',
                      height: '22px',
                      borderRadius: '50%',
                      backgroundColor: isActive
                        ? 'var(--accent, #8B5CF6)'
                        : isCompleted
                        ? 'rgba(139, 92, 246, 0.25)'
                        : 'rgba(255, 255, 255, 0.08)',
                      color: isActive ? '#0A0D0E' : isCompleted ? 'var(--accent, #8B5CF6)' : '#8B949E',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '11px',
                      fontWeight: 700,
                      fontFamily: 'var(--font-mono, "Google Sans Code", monospace)'
                    }}
                  >
                    {isCompleted ? <Check size={12} strokeWidth={3} /> : item.num}
                  </div>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: isActive ? 600 : 500,
                      color: isActive ? '#FFFFFF' : '#8B949E'
                    }}
                  >
                    {item.label}
                  </span>
                </div>
                {idx < 3 && (
                  <div
                    style={{
                      flex: 1,
                      height: '2px',
                      backgroundColor: step > item.num ? 'var(--accent, #8B5CF6)' : 'rgba(255, 255, 255, 0.08)',
                      transition: 'background-color 0.2s ease'
                    }}
                  />
                )}
              </React.Fragment>
            )
          })}
        </div>
      </div>

      {/* 3. Main Step Content Area */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '20px 32px',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* SCREEN 1: WELCOME */}
        {step === 1 && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              maxWidth: '620px',
              margin: 'auto',
              gap: '20px'
            }}
          >
            {/* Hero Notch Graphic */}
            <div
              style={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                marginTop: '10px'
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  width: '160px',
                  height: '60px',
                  backgroundColor: 'var(--accent, #8B5CF6)',
                  opacity: 0.2,
                  filter: 'blur(28px)',
                  borderRadius: '50%'
                }}
              />
              <div
                style={{
                  width: '204px',
                  height: '32px',
                  backgroundColor: '#000000',
                  borderRadius: '0 0 16px 16px',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                  borderTop: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  padding: '0 16px',
                  position: 'relative',
                  zIndex: 1,
                  boxShadow: '0 8px 24px rgba(0, 0, 0, 0.5)'
                }}
              >
                <div
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    backgroundColor: '#1E293B',
                    border: '1px solid rgba(255, 255, 255, 0.2)'
                  }}
                />
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 600,
                    color: 'var(--accent, #8B5CF6)',
                    letterSpacing: '0.04em'
                  }}
                >
                  is-delulu
                </span>
                <Sparkles size={11} color="var(--accent, #8B5CF6)" />
              </div>
            </div>

            <div>
              <h1
                style={{
                  fontSize: '22px',
                  fontWeight: 700,
                  margin: '0 0 6px 0',
                  color: '#FFFFFF'
                }}
              >
                Welcome to is-delulu
              </h1>
              <p
                style={{
                  fontSize: '13px',
                  color: '#8B949E',
                  margin: 0,
                  lineHeight: 1.5
                }}
              >
                The macOS-inspired Dynamic Island engineered specifically for Windows 11.
                Seamlessly integrated at the top of your display with zero screen clipping.
              </p>
            </div>

            {/* Feature Value Cards */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, 1fr)',
                gap: '12px',
                width: '100%',
                marginTop: '6px'
              }}
            >
              <div
                style={{
                  background: 'var(--surface-glass)',
                  border: '1px solid var(--surface-glass-border)',
                  boxShadow: 'var(--surface-glass-shadow)',
                  borderRadius: '12px',
                  padding: '14px',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}
              >
                <div
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '8px',
                    background: 'var(--surface-active-glass)',
                    border: '1px solid var(--surface-active-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--text-accent, var(--accent, #8B5CF6))'
                  }}
                >
                  <Sparkles size={14} />
                </div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#FFFFFF' }}>
                  Dynamic Notch
                </div>
                <div style={{ fontSize: '11px', color: '#8B949E', lineHeight: 1.4 }}>
                  Auto-reveals on hover at your top webcam bezel. Expands into full media, calendar, and quick controls.
                </div>
              </div>

              <div
                style={{
                  background: 'var(--surface-glass)',
                  border: '1px solid var(--surface-glass-border)',
                  boxShadow: 'var(--surface-glass-shadow)',
                  borderRadius: '12px',
                  padding: '14px',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}
              >
                <div
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '8px',
                    background: 'var(--surface-active-glass)',
                    border: '1px solid var(--surface-active-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--text-accent, var(--accent, #8B5CF6))'
                  }}
                >
                  <Power size={14} />
                </div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#FFFFFF' }}>
                  Real Windows Controls
                </div>
                <div style={{ fontSize: '11px', color: '#8B949E', lineHeight: 1.4 }}>
                  Directly toggles live Wi-Fi networks, Bluetooth radios, CoreAudio devices, Dark mode, and Energy Saver.
                </div>
              </div>

              <div
                style={{
                  background: 'var(--surface-glass)',
                  border: '1px solid var(--surface-glass-border)',
                  boxShadow: 'var(--surface-glass-shadow)',
                  borderRadius: '12px',
                  padding: '14px',
                  textAlign: 'left',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px'
                }}
              >
                <div
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '8px',
                    background: 'var(--surface-active-glass)',
                    border: '1px solid var(--surface-active-border)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: 'var(--text-accent, var(--accent, #8B5CF6))'
                  }}
                >
                  <ShieldCheck size={14} />
                </div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#FFFFFF' }}>
                  Privacy by Default
                </div>
                <div style={{ fontSize: '11px', color: '#8B949E', lineHeight: 1.4 }}>
                  Runs completely locally. No telemetry sent to the cloud, no blanket administrator rights required.
                </div>
              </div>
            </div>

            {/* Privacy note */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '8px 14px',
                borderRadius: '8px',
                backgroundColor: 'rgba(255, 255, 255, 0.02)',
                border: '1px solid rgba(255, 255, 255, 0.04)',
                fontSize: '11px',
                color: '#8B949E'
              }}
            >
              <Lock size={12} color="var(--accent, #8B5CF6)" />
              <span>
                You control every system integration. You can review, enable, or disable each feature independently.
              </span>
            </div>
          </div>
        )}

        {/* SCREEN 2: SYSTEM INTEGRATIONS */}
        {step === 2 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '680px', margin: '0 auto', width: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h2 style={{ fontSize: '18px', fontWeight: 700, margin: '0 0 4px 0', color: '#FFFFFF' }}>
                  System Integrations
                </h2>
                <p style={{ fontSize: '12px', color: '#8B949E', margin: 0 }}>
                  Choose which Windows 11 features is-delulu can monitor and control. Disabled integrations do not run in the background.
                </p>
              </div>

              {/* Bulk actions */}
              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  onClick={handleEnableAllIntegrations}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    color: '#E6EDF3',
                    fontSize: '11px',
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  Enable All
                </button>
                <button
                  onClick={handleDisableAllIntegrations}
                  style={{
                    padding: '4px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255, 255, 255, 0.05)',
                    border: '1px solid rgba(255, 255, 255, 0.1)',
                    color: '#8B949E',
                    fontSize: '11px',
                    fontWeight: 500,
                    cursor: 'pointer'
                  }}
                >
                  Disable All
                </button>
              </div>
            </div>

            {/* List of 7 system integrations */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {[
                {
                  id: 'wifi' as const,
                  title: 'Wi-Fi Status & Controls',
                  icon: <Wifi size={15} />,
                  desc: 'Reads active SSID, signal strength, and radio status. Enables connecting to known profiles.',
                  apiNotice: 'Reads local adapter telemetry via netsh wlan and WinRT Radio API.'
                },
                {
                  id: 'bluetooth' as const,
                  title: 'Bluetooth Devices',
                  icon: <Bluetooth size={15} />,
                  desc: 'Queries paired peripherals and allows toggling the Bluetooth radio directly.',
                  apiNotice: 'Controlled via Windows Runtime Radio APIs without admin rights.'
                },
                {
                  id: 'audio' as const,
                  title: 'Audio Output Switcher',
                  icon: <Volume2 size={15} />,
                  desc: 'Lists available playback endpoints and switches the default Windows audio device.',
                  apiNotice: 'Integrates directly with Windows CoreAudio IPolicyConfig.'
                },
                {
                  id: 'media' as const,
                  title: 'Media Controls (GSMTC)',
                  icon: <Music size={15} />,
                  desc: 'Displays active track metadata (Spotify, Chrome, etc.) and allows play/pause and skipping.',
                  apiNotice: 'Listens to Global System Media Transport Controls background events.'
                },
                {
                  id: 'energySaver' as const,
                  title: 'Energy Saver & Battery',
                  icon: <Zap size={15} />,
                  desc: 'Monitors battery state and toggles Windows powercfg power-saving thresholds.',
                  apiNotice: 'Windows limitation: Energy Saver throttling is active only on DC battery power.'
                },
                {
                  id: 'systemStats' as const,
                  title: 'System Telemetry',
                  icon: <Activity size={15} />,
                  desc: 'Displays lightweight CPU, RAM, disk, network, and GPU usage metrics.',
                  apiNotice: 'Polled locally every 3 seconds; zero cloud telemetry.'
                }
              ].map((item) => {
                const cap = getCapability(item.id)
                const isSupported = cap ? cap.supported : true
                const isEnabled = integrations[item.id] && isSupported

                return (
                  <div
                    key={item.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '10px 14px',
                      borderRadius: '10px',
                      backgroundColor: isEnabled ? 'rgba(255, 255, 255, 0.04)' : 'rgba(255, 255, 255, 0.02)',
                      border: isEnabled
                        ? '1px solid rgba(255, 255, 255, 0.08)'
                        : '1px solid rgba(255, 255, 255, 0.03)',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', flex: 1, marginRight: '16px' }}>
                      <div
                        style={{
                          width: '32px',
                          height: '32px',
                          borderRadius: '8px',
                          backgroundColor: isEnabled
                            ? 'rgba(139, 92, 246, 0.15)'
                            : 'rgba(255, 255, 255, 0.04)',
                          color: isEnabled ? 'var(--accent, #8B5CF6)' : '#6E7681',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          marginTop: '2px',
                          flexShrink: 0
                        }}
                      >
                        {item.icon}
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ fontSize: '13px', fontWeight: 600, color: isSupported ? '#FFFFFF' : '#8B949E' }}>
                            {item.title}
                          </span>

                          {/* Live Status Tag */}
                          {cap?.liveStatus && (
                            <span
                              style={{
                                fontSize: '10px',
                                padding: '1px 6px',
                                borderRadius: '4px',
                                backgroundColor: isSupported
                                  ? 'rgba(139, 92, 246, 0.12)'
                                  : 'rgba(239, 68, 68, 0.15)',
                                color: isSupported ? 'var(--accent, #8B5CF6)' : '#EF4444',
                                fontFamily: 'var(--font-mono, "Google Sans Code", monospace)',
                                fontWeight: 500
                              }}
                            >
                              {cap.liveStatus}
                            </span>
                          )}
                        </div>

                        <span style={{ fontSize: '11px', color: '#8B949E', lineHeight: 1.35 }}>
                          {item.desc}
                        </span>

                        <span
                          style={{
                            fontSize: '10px',
                            color: '#6E7681',
                            fontFamily: 'var(--font-mono, "Google Sans Code", monospace)',
                            marginTop: '2px'
                          }}
                        >
                          {cap?.limitationNotice ? `⚠️ ${cap.limitationNotice}` : item.apiNotice}
                        </span>
                      </div>
                    </div>

                    {/* Toggle Switch */}
                    <div style={{ flexShrink: 0 }}>
                      {isSupported ? (
                        <button
                          onClick={() => handleToggleIntegration(item.id)}
                          style={{
                            width: '42px',
                            height: '24px',
                            borderRadius: '12px',
                            backgroundColor: integrations[item.id]
                              ? 'var(--accent, #8B5CF6)'
                              : 'rgba(255, 255, 255, 0.12)',
                            border: 'none',
                            cursor: 'pointer',
                            position: 'relative',
                            transition: 'background-color 0.2s ease',
                            padding: 0
                          }}
                        >
                          <div
                            style={{
                              width: '18px',
                              height: '18px',
                              borderRadius: '50%',
                              backgroundColor: '#FFFFFF',
                              position: 'absolute',
                              top: '3px',
                              left: integrations[item.id] ? '21px' : '3px',
                              transition: 'left 0.2s ease',
                              boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)'
                            }}
                          />
                        </button>
                      ) : (
                        <span style={{ fontSize: '11px', color: '#EF4444', fontWeight: 500 }}>
                          Unsupported
                        </span>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* SCREEN 3: PRIVACY & PREFERENCES */}
        {step === 3 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', maxWidth: '680px', margin: '0 auto', width: '100%' }}>
            <div>
              <h2 style={{ fontSize: '18px', fontWeight: 700, margin: '0 0 4px 0', color: '#FFFFFF' }}>
                Privacy & Preferences
              </h2>
              <p style={{ fontSize: '12px', color: '#8B949E', margin: 0 }}>
                Configure clipboard monitoring opt-in, desktop wallpaper collection access, and startup behavior.
              </p>
            </div>

            {/* Status Toast */}
            {statusFeedback && (
              <div
                style={{
                  padding: '8px 12px',
                  borderRadius: '6px',
                  backgroundColor: 'rgba(139, 92, 246, 0.15)',
                  border: '1px solid var(--accent, #8B5CF6)',
                  color: 'var(--accent, #8B5CF6)',
                  fontSize: '11px',
                  fontWeight: 600
                }}
              >
                {statusFeedback}
              </div>
            )}

            {/* 1. Clipboard History Card (Explicit Opt-In) */}
            <div
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '8px',
                      backgroundColor: integrations.clipboard
                        ? 'rgba(139, 92, 246, 0.15)'
                        : 'rgba(255, 255, 255, 0.04)',
                      color: integrations.clipboard ? 'var(--accent, #8B5CF6)' : '#6E7681',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Clipboard size={16} />
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '13px', fontWeight: 600, color: '#FFFFFF' }}>
                        Clipboard History
                      </span>
                      <span
                        style={{
                          fontSize: '10px',
                          padding: '1px 6px',
                          borderRadius: '4px',
                          backgroundColor: 'rgba(245, 158, 11, 0.12)',
                          color: '#F59E0B',
                          fontFamily: 'var(--font-mono, "Google Sans Code", monospace)',
                          fontWeight: 500
                        }}
                      >
                        Explicit Opt-In
                      </span>
                    </div>
                    <span style={{ fontSize: '11px', color: '#8B949E' }}>
                      Stores recent clips locally for quick access. Never uploaded to external servers.
                    </span>
                  </div>
                </div>

                {/* Master Toggle */}
                <button
                  onClick={() => handleToggleIntegration('clipboard')}
                  style={{
                    width: '42px',
                    height: '24px',
                    borderRadius: '12px',
                    backgroundColor: integrations.clipboard
                      ? 'var(--accent, #8B5CF6)'
                      : 'rgba(255, 255, 255, 0.12)',
                    border: 'none',
                    cursor: 'pointer',
                    position: 'relative',
                    transition: 'background-color 0.2s ease',
                    padding: 0
                  }}
                >
                  <div
                    style={{
                      width: '18px',
                      height: '18px',
                      borderRadius: '50%',
                      backgroundColor: '#FFFFFF',
                      position: 'absolute',
                      top: '3px',
                      left: integrations.clipboard ? '21px' : '3px',
                      transition: 'left 0.2s ease',
                      boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)'
                    }}
                  />
                </button>
              </div>

              {/* Sub-options when clipboard is enabled */}
              {integrations.clipboard && (
                <div
                  style={{
                    paddingTop: '12px',
                    borderTop: '1px solid rgba(255, 255, 255, 0.05)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '10px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontSize: '12px', fontWeight: 500, color: '#FFFFFF' }}>
                        Exclude Sensitive Content
                      </span>
                      <span style={{ fontSize: '10px', color: '#8B949E' }}>
                        Automatically blocks passwords, API tokens, credentials, and credit card numbers from being saved.
                      </span>
                    </div>
                    <button
                      onClick={() => setExcludeSensitive(!excludeSensitive)}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '6px',
                        backgroundColor: excludeSensitive
                          ? 'rgba(139, 92, 246, 0.15)'
                          : 'rgba(255, 255, 255, 0.05)',
                        border: excludeSensitive
                          ? '1px solid var(--accent, #8B5CF6)'
                          : '1px solid rgba(255, 255, 255, 0.1)',
                        color: excludeSensitive ? 'var(--accent, #8B5CF6)' : '#8B949E',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      {excludeSensitive ? 'Filter Active' : 'Off'}
                    </button>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <span style={{ fontSize: '12px', fontWeight: 500, color: '#FFFFFF' }}>
                        Clear Clipboard History
                      </span>
                      <span style={{ fontSize: '10px', color: '#8B949E' }}>
                        Purges all current stored clips from memory immediately.
                      </span>
                    </div>
                    <button
                      onClick={handleClearClipboard}
                      disabled={isClearingClipboard}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '4px 10px',
                        borderRadius: '6px',
                        backgroundColor: 'rgba(239, 68, 68, 0.1)',
                        border: '1px solid rgba(239, 68, 68, 0.25)',
                        color: '#EF4444',
                        fontSize: '11px',
                        fontWeight: 500,
                        cursor: isClearingClipboard ? 'not-allowed' : 'pointer'
                      }}
                    >
                      <Trash2 size={12} />
                      <span>{isClearingClipboard ? 'Clearing...' : 'Clear Now'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* 2. Wallpaper Folder Access Card */}
            <div
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div
                    style={{
                      width: '32px',
                      height: '32px',
                      borderRadius: '8px',
                      background: 'var(--surface-active-glass)',
                      border: '1px solid var(--surface-active-border)',
                      color: 'var(--text-accent, var(--accent, #8B5CF6))',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center'
                    }}
                  >
                    <Folder size={16} />
                  </div>
                  <div>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: '#FFFFFF' }}>
                      Custom Wallpaper Directory
                    </span>
                    <p style={{ fontSize: '11px', color: '#8B949E', margin: '2px 0 0 0' }}>
                      Used exclusively to preview images and extract adaptive island accent themes.
                    </p>
                  </div>
                </div>

                <button
                  onClick={handleSelectFolder}
                  style={{
                    padding: '6px 12px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    border: '1px solid rgba(255, 255, 255, 0.12)',
                    color: '#FFFFFF',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Browse...
                </button>
              </div>

              {wallpaperFolder ? (
                <div
                  style={{
                    padding: '8px 10px',
                    borderRadius: '6px',
                    backgroundColor: 'rgba(0, 0, 0, 0.25)',
                    border: '1px solid rgba(255, 255, 255, 0.06)',
                    fontFamily: 'var(--font-mono, "Google Sans Code", monospace)',
                    fontSize: '11px',
                    color: '#8B949E',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {wallpaperFolder}
                </div>
              ) : (
                <span style={{ fontSize: '11px', color: '#6E7681', fontStyle: 'italic' }}>
                  No directory selected (using default Windows active wallpaper sync).
                </span>
              )}
            </div>

            {/* 3. Launch at Startup Card */}
            <div
              style={{
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <div
                  style={{
                    width: '32px',
                    height: '32px',
                    borderRadius: '8px',
                    backgroundColor: launchAtStartup
                      ? 'rgba(139, 92, 246, 0.15)'
                      : 'rgba(255, 255, 255, 0.04)',
                    color: launchAtStartup ? 'var(--accent, #8B5CF6)' : '#6E7681',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}
                >
                  <Power size={16} />
                </div>
                <div>
                  <span style={{ fontSize: '13px', fontWeight: 600, color: '#FFFFFF' }}>
                    Launch at Windows Startup
                  </span>
                  <p style={{ fontSize: '11px', color: '#8B949E', margin: '2px 0 0 0' }}>
                    Starts the island silently when you sign in to Windows so it is immediately ready.
                  </p>
                </div>
              </div>

              <button
                onClick={() => setLaunchAtStartup(!launchAtStartup)}
                style={{
                  width: '42px',
                  height: '24px',
                  borderRadius: '12px',
                  backgroundColor: launchAtStartup
                    ? 'var(--accent, #8B5CF6)'
                    : 'rgba(255, 255, 255, 0.12)',
                  border: 'none',
                  cursor: 'pointer',
                  position: 'relative',
                  transition: 'background-color 0.2s ease',
                  padding: 0
                }}
              >
                <div
                  style={{
                    width: '18px',
                    height: '18px',
                    borderRadius: '50%',
                    backgroundColor: '#FFFFFF',
                    position: 'absolute',
                    top: '3px',
                    left: launchAtStartup ? '21px' : '3px',
                    transition: 'left 0.2s ease',
                    boxShadow: '0 1px 3px rgba(0, 0, 0, 0.3)'
                  }}
                />
              </button>
            </div>
          </div>
        )}

        {/* SCREEN 4: READY / SUMMARY */}
        {step === 4 && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              maxWidth: '620px',
              margin: 'auto',
              gap: '20px'
            }}
          >
            {/* Success Icon */}
            <div
              style={{
                width: '54px',
                height: '54px',
                borderRadius: '50%',
                backgroundColor: 'rgba(139, 92, 246, 0.15)',
                border: '1px solid var(--accent, #8B5CF6)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                color: 'var(--accent, #8B5CF6)',
                boxShadow: '0 0 24px rgba(139, 92, 246, 0.3)'
              }}
            >
              <CheckCircle2 size={28} />
            </div>

            <div>
              <h1 style={{ fontSize: '22px', fontWeight: 700, margin: '0 0 6px 0', color: '#FFFFFF' }}>
                You're All Set!
              </h1>
              <p style={{ fontSize: '13px', color: '#8B949E', margin: 0 }}>
                is-delulu is configured with your preferences and ready to launch.
              </p>
            </div>

            {/* Summary Review Card */}
            <div
              style={{
                width: '100%',
                backgroundColor: 'rgba(255, 255, 255, 0.03)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                borderRadius: '12px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                textAlign: 'left'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', color: '#8B949E' }}>System Integrations</span>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 600,
                    color: 'var(--accent, #8B5CF6)',
                    fontFamily: 'var(--font-mono, "Google Sans Code", monospace)'
                  }}
                >
                  {countEnabledIntegrations()} of 7 Active
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', color: '#8B949E' }}>Clipboard Monitoring</span>
                <span style={{ fontSize: '12px', fontWeight: 500, color: integrations.clipboard ? '#10B981' : '#8B949E' }}>
                  {integrations.clipboard ? (excludeSensitive ? 'Enabled (Sensitive Filter On)' : 'Enabled') : 'Disabled (Private)'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', color: '#8B949E' }}>Wallpaper Gallery</span>
                <span
                  style={{
                    fontSize: '12px',
                    fontWeight: 500,
                    color: '#E6EDF3',
                    maxWidth: '300px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {wallpaperFolder ? wallpaperFolder.split(/[\\/]/).pop() : 'System Desktop Sync'}
                </span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: '12px', color: '#8B949E' }}>Windows Startup</span>
                <span style={{ fontSize: '12px', fontWeight: 500, color: launchAtStartup ? '#10B981' : '#8B949E' }}>
                  {launchAtStartup ? 'Starts with Windows' : 'Manual Launch'}
                </span>
              </div>
            </div>

            {/* Keyboard & Reveal Tip */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '10px 14px',
                borderRadius: '8px',
                backgroundColor: 'rgba(255, 255, 255, 0.02)',
                border: '1px solid rgba(255, 255, 255, 0.04)',
                fontSize: '11px',
                color: '#8B949E',
                textAlign: 'left'
              }}
            >
              <Sparkles size={14} color="var(--accent, #8B5CF6)" style={{ flexShrink: 0 }} />
              <span>
                Move your cursor to the top-center edge of your display anytime to reveal the island. Or press{' '}
                <kbd
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    padding: '2px 5px',
                    borderRadius: '4px',
                    fontFamily: 'var(--font-mono, monospace)',
                    color: '#FFFFFF'
                  }}
                >
                  Ctrl+Shift+Space
                </kbd>{' '}
                to toggle.
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 4. Bottom Navigation & Action Bar */}
      <div
        style={{
          height: '60px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 24px',
          borderTop: '1px solid rgba(255, 255, 255, 0.06)',
          backgroundColor: '#16171A'
        }}
      >
        <div>
          {step > 1 ? (
            <button
              onClick={() => setStep((s) => (s - 1) as any)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 14px',
                borderRadius: '8px',
                backgroundColor: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.08)',
                color: '#E6EDF3',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer'
              }}
            >
              <ChevronLeft size={14} />
              <span>Back</span>
            </button>
          ) : (
            !isManageMode && (
              <button
                onClick={handleSkip}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#8B949E',
                  fontSize: '12px',
                  cursor: 'pointer',
                  padding: '8px'
                }}
              >
                Skip optional setup
              </button>
            )
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {step < 4 && !isManageMode && (
            <button
              onClick={handleSkip}
              style={{
                background: 'none',
                border: 'none',
                color: '#8B949E',
                fontSize: '12px',
                cursor: 'pointer',
                padding: '8px'
              }}
            >
              Skip optional setup
            </button>
          )}

          {step < 4 ? (
            <button
              onClick={() => setStep((s) => (s + 1) as any)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '8px 18px',
                borderRadius: '8px',
                backgroundColor: 'var(--accent, #8B5CF6)',
                border: 'none',
                color: '#0A0D0E',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 2px 8px rgba(139, 92, 246, 0.3)'
              }}
            >
              <span>Continue</span>
              <ChevronRight size={14} />
            </button>
          ) : (
            <button
              onClick={handleSaveAndLaunch}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                padding: '9px 22px',
                borderRadius: '8px',
                backgroundColor: 'var(--accent, #8B5CF6)',
                border: 'none',
                color: '#0A0D0E',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer',
                boxShadow: '0 2px 14px rgba(139, 92, 246, 0.4)'
              }}
            >
              <Sparkles size={14} />
              <span>{isManageMode ? 'Save Preferences' : 'Launch is-delulu'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
export default SetupWizard
