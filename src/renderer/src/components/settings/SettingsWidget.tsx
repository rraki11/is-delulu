import React, { useRef, useEffect } from 'react'
import {
  User,
  Clock,
  Palette,
  Pin,
  Monitor,
  Sun,
  Moon,
  Sparkles,
  Command,
  Check,
  Image as ImageIcon,
  Pipette,
  RotateCcw,
  ShieldCheck
} from 'lucide-react'
import { useIslandStore } from '../../store/useIslandStore'
import { AppearanceMode, ClockFormat, AccentThemeMode, IntegrationsPreferences } from '../../shared'

export const SettingsWidget: React.FC = () => {
  const preferences = useIslandStore((s) => s.preferences)
  const setPreferences = useIslandStore((s) => s.setPreferences)
  const setStatusMessage = useIslandStore((s) => s.setStatusMessage)
  const accentPalette = useIslandStore((s) => s.accentPalette)

  const nameSaveTimerRef = useRef<NodeJS.Timeout | null>(null)
  const colorSaveTimerRef = useRef<NodeJS.Timeout | null>(null)

  useEffect(() => {
    return () => {
      if (nameSaveTimerRef.current) clearTimeout(nameSaveTimerRef.current)
      if (colorSaveTimerRef.current) clearTimeout(colorSaveTimerRef.current)
    }
  }, [])

  const handleUpdateName = (name: string): void => {
    setPreferences({ userName: name })
    if (nameSaveTimerRef.current) clearTimeout(nameSaveTimerRef.current)
    nameSaveTimerRef.current = setTimeout(() => {
      nameSaveTimerRef.current = null
      if (window.isDelulu) {
        window.isDelulu.updatePreferences({ userName: name }).catch(() => {})
      }
    }, 300)
  }

  const handleSetClockFormat = async (format: ClockFormat): Promise<void> => {
    setPreferences({ clockFormat: format })
    if (window.isDelulu) {
      await window.isDelulu.updatePreferences({ clockFormat: format }).catch(() => {})
      setStatusMessage(`Clock set to ${format === '12h' ? '12-Hour' : '24-Hour'} format`)
    }
  }

  const handleSetAppearance = async (mode: AppearanceMode): Promise<void> => {
    setPreferences({ appearance: mode })
    if (window.isDelulu) {
      await window.isDelulu.updatePreferences({ appearance: mode }).catch(() => {})
      setStatusMessage(`Theme set to ${mode === 'system' ? 'System Default' : mode === 'light' ? 'Light Mode' : 'Dark Mode'}`)
    }
  }

  const handleTogglePin = async (): Promise<void> => {
    const next = !preferences?.isPinned
    setPreferences({ isPinned: next })
    if (window.isDelulu) {
      await window.isDelulu.updatePreferences({ isPinned: next }).catch(() => {})
      setStatusMessage(next ? 'Island pinned open' : 'Island unpinned (auto-hide enabled)')
    }
  }

  const handleSetAccentMode = async (mode: AccentThemeMode): Promise<void> => {
    setPreferences({ accentMode: mode })
    if (window.isDelulu) {
      await window.isDelulu.updatePreferences({ accentMode: mode }).catch(() => {})
      setStatusMessage(
        `Accent theme set to ${
          mode === 'wallpaper' ? 'Windows Wallpaper (Auto)' : mode === 'manual' ? 'Manual Color' : 'Default Palette'
        }`
      )
    }
  }

  const handleUpdateManualColor = (color: string): void => {
    setPreferences({ accentMode: 'manual', manualAccentColor: color })
    if (colorSaveTimerRef.current) clearTimeout(colorSaveTimerRef.current)
    colorSaveTimerRef.current = setTimeout(() => {
      colorSaveTimerRef.current = null
      if (window.isDelulu) {
        window.isDelulu.updatePreferences({ accentMode: 'manual', manualAccentColor: color }).catch(() => {})
      }
    }, 250)
  }

  const handleToggleIntegration = async (key: keyof IntegrationsPreferences): Promise<void> => {
    if (!preferences) return
    const currentIntegrations = preferences.integrations || {
      wifi: true,
      bluetooth: true,
      audio: true,
      media: true,
      energySaver: true,
      systemStats: true,
      clipboard: false,
      wallpaper: true
    }
    const nextVal = !currentIntegrations[key]
    const updated = {
      ...currentIntegrations,
      [key]: nextVal
    }
    setPreferences({ integrations: updated })
    if (window.isDelulu) {
      await window.isDelulu.updatePreferences({ integrations: updated })
      setStatusMessage(`${key.charAt(0).toUpperCase() + key.slice(1)} integration ${nextVal ? 'enabled' : 'disabled'}`)
    }
  }

  const handleOpenSetup = async (): Promise<void> => {
    if (window.isDelulu?.openSetupWindow) {
      await window.isDelulu.openSetupWindow()
    }
  }

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '2px 0'
      }}
    >

      {/* 1. Display Name Section */}
      <div
        className="glass-surface"
        style={{
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <User size={14} color="var(--accent)" />
          <span
            className="font-display"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              letterSpacing: '0'
            }}
          >
            Display Name
          </span>
        </div>
        <p style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
          Shown in time-of-day greetings across the companion interface.
        </p>

        <div style={{ position: 'relative', marginTop: '2px' }}>
          <input
            type="text"
            value={preferences?.userName || ''}
            onChange={(e) => handleUpdateName(e.target.value)}
            placeholder="Enter your name (e.g. Shubham)"
            style={{
              width: '100%',
              padding: '8px 12px',
              fontFamily: 'var(--font-text)',
              fontSize: '12px',
              letterSpacing: '0',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-button)',
              color: 'var(--text-primary)',
              outline: 'none',
              transition: 'border-color var(--transition-fast)'
            }}
            onFocus={(e) => (e.target.style.borderColor = 'var(--accent)')}
            onBlur={(e) => (e.target.style.borderColor = 'var(--border-subtle)')}
          />
        </div>

        {preferences?.userName && (
          <div
            style={{
              fontSize: '11px',
              color: 'var(--accent)',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              marginTop: '2px'
            }}
          >
            <Check size={11} />
            <span>Greeting: "Good evening, {preferences.userName.trim()}"</span>
          </div>
        )}
      </div>

      {/* 2. Clock Format Section */}
      <div
        className="glass-surface"
        style={{
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Clock size={14} color="var(--accent)" />
          <span
            className="font-display"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              letterSpacing: '0'
            }}
          >
            Clock Format
          </span>
        </div>
        <p style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
          Controls the digital time presentation on both the collapsed pill and header.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: '1fr 1fr',
            gap: '8px',
            marginTop: '2px'
          }}
        >
          <button
            onClick={() => handleSetClockFormat('12h')}
            style={{
              padding: '8px 12px',
              borderRadius: 'var(--radius-button)',
              background:
                preferences?.clockFormat === '12h'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                preferences?.clockFormat === '12h'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                preferences?.clockFormat === '12h'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '12px',
              fontWeight: preferences?.clockFormat === '12h' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all var(--transition-fast)'
            }}
          >
            {preferences?.clockFormat === '12h' && <Check size={12} />}
            <span>12-Hour (8:30 PM)</span>
          </button>

          <button
            onClick={() => handleSetClockFormat('24h')}
            style={{
              padding: '8px 12px',
              borderRadius: 'var(--radius-button)',
              background:
                preferences?.clockFormat === '24h'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                preferences?.clockFormat === '24h'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                preferences?.clockFormat === '24h'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '12px',
              fontWeight: preferences?.clockFormat === '24h' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all var(--transition-fast)'
            }}
          >
            {preferences?.clockFormat === '24h' && <Check size={12} />}
            <span>24-Hour (20:30)</span>
          </button>
        </div>
      </div>

      {/* 3. Appearance Section (System / Light / Dark) */}
      <div
        className="glass-surface"
        style={{
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Palette size={14} color="var(--accent)" />
          <span
            className="font-display"
            style={{
              fontFamily: 'var(--font-display)',
              fontSize: '12px',
              fontWeight: 600,
              color: 'var(--text-primary)',
              letterSpacing: '0'
            }}
          >
            Appearance
          </span>
        </div>
        <p style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
          Select between system default synchronization and forced light/dark themes.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '8px',
            marginTop: '2px'
          }}
        >
          {/* System Default */}
          <button
            onClick={() => handleSetAppearance('system')}
            style={{
              padding: '9px 8px',
              borderRadius: 'var(--radius-button)',
              background:
                preferences?.appearance === 'system'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                preferences?.appearance === 'system'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                preferences?.appearance === 'system'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: preferences?.appearance === 'system' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '5px',
              transition: 'all var(--transition-fast)'
            }}
          >
            <Monitor size={15} />
            <span>System Default</span>
          </button>

          {/* Light Mode */}
          <button
            onClick={() => handleSetAppearance('light')}
            style={{
              padding: '9px 8px',
              borderRadius: 'var(--radius-button)',
              background:
                preferences?.appearance === 'light'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                preferences?.appearance === 'light'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                preferences?.appearance === 'light'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: preferences?.appearance === 'light' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '5px',
              transition: 'all var(--transition-fast)'
            }}
          >
            <Sun size={15} />
            <span>Light Mode</span>
          </button>

          {/* Dark Mode */}
          <button
            onClick={() => handleSetAppearance('dark')}
            style={{
              padding: '9px 8px',
              borderRadius: 'var(--radius-button)',
              background:
                preferences?.appearance === 'dark'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                preferences?.appearance === 'dark'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                preferences?.appearance === 'dark'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: preferences?.appearance === 'dark' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '5px',
              transition: 'all var(--transition-fast)'
            }}
          >
            <Moon size={15} />
            <span>Dark Mode</span>
          </button>
        </div>
      </div>

      {/* 4. Accent Theme Engine (Wallpaper / Manual / Default) */}
      <div
        className="glass-surface"
        style={{
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Sparkles size={14} color="var(--accent)" />
            <span
              className="font-display"
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--text-primary)',
                letterSpacing: '0'
              }}
            >
              Accent Theme
            </span>
          </div>
          {accentPalette?.primary && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span
                style={{
                  width: '10px',
                  height: '10px',
                  borderRadius: '50%',
                  backgroundColor: 'var(--accent)',
                  boxShadow: '0 0 8px var(--accent-glow)'
                }}
              />
              <span className="tabular-nums font-mono" style={{ fontSize: '10px', fontWeight: 600, color: 'var(--text-secondary)', fontFamily: 'var(--font-mono)' }}>
                {accentPalette.primary}
              </span>
            </div>
          )}
        </div>
        <p style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
          Automatically adapt accent colors to your Windows wallpaper or select a custom tint.
        </p>

        {/* Mode Switcher */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(3, 1fr)',
            gap: '8px',
            marginTop: '2px'
          }}
        >
          {/* Wallpaper Mode */}
          <button
            onClick={() => handleSetAccentMode('wallpaper')}
            style={{
              padding: '9px 8px',
              borderRadius: 'var(--radius-button)',
              background:
                (preferences?.accentMode || 'wallpaper') === 'wallpaper'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                (preferences?.accentMode || 'wallpaper') === 'wallpaper'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                (preferences?.accentMode || 'wallpaper') === 'wallpaper'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: (preferences?.accentMode || 'wallpaper') === 'wallpaper' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '5px',
              transition: 'all var(--transition-fast)'
            }}
          >
            <ImageIcon size={15} />
            <span>Wallpaper</span>
          </button>

          {/* Manual Mode */}
          <button
            onClick={() => handleSetAccentMode('manual')}
            style={{
              padding: '9px 8px',
              borderRadius: 'var(--radius-button)',
              background:
                preferences?.accentMode === 'manual'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                preferences?.accentMode === 'manual'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                preferences?.accentMode === 'manual'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: preferences?.accentMode === 'manual' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '5px',
              transition: 'all var(--transition-fast)'
            }}
          >
            <Pipette size={15} />
            <span>Manual</span>
          </button>

          {/* Default Mode */}
          <button
            onClick={() => handleSetAccentMode('default')}
            style={{
              padding: '9px 8px',
              borderRadius: 'var(--radius-button)',
              background:
                preferences?.accentMode === 'default'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              border:
                preferences?.accentMode === 'default'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              color:
                preferences?.accentMode === 'default'
                  ? 'var(--text-accent, var(--accent))'
                  : 'var(--text-secondary)',
              fontSize: '11px',
              fontWeight: preferences?.accentMode === 'default' ? 600 : 500,
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '5px',
              transition: 'all var(--transition-fast)'
            }}
          >
            <RotateCcw size={15} />
            <span>Default</span>
          </button>
        </div>

        {/* Manual Color Picker Controls */}
        {preferences?.accentMode === 'manual' && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '8px',
              marginTop: '4px',
              padding: '10px 12px',
              backgroundColor: 'rgba(0, 0, 0, 0.25)',
              borderRadius: 'var(--radius-button)',
              border: '1px solid var(--border-subtle)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: '11px', color: 'var(--text-secondary)', fontWeight: 500 }}>
                Choose Custom Accent
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <input
                  type="color"
                  value={preferences?.manualAccentColor || '#8B5CF6'}
                  onChange={(e) => handleUpdateManualColor(e.target.value)}
                  style={{
                    width: '28px',
                    height: '24px',
                    border: 'none',
                    borderRadius: '4px',
                    cursor: 'pointer',
                    background: 'transparent'
                  }}
                  title="Pick custom color"
                />
                <span className="tabular-nums font-mono" style={{ fontSize: '11px', fontFamily: 'var(--font-mono)', color: 'var(--text-primary)' }}>
                  {preferences?.manualAccentColor || '#8B5CF6'}
                </span>
              </div>
            </div>

            {/* Quick Preset Swatches */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              {['#8B5CF6', '#3B82F6', '#00F0FF', '#10B981', '#BBFF00', '#F59E0B', '#EC4899'].map((preset) => (
                <button
                  key={preset}
                  onClick={() => handleUpdateManualColor(preset)}
                  style={{
                    width: '22px',
                    height: '22px',
                    borderRadius: '50%',
                    backgroundColor: preset,
                    border: preferences?.manualAccentColor === preset ? '2px solid #FFFFFF' : '1px solid rgba(255, 255, 255, 0.2)',
                    boxShadow: preferences?.manualAccentColor === preset ? `0 0 8px ${preset}` : 'none',
                    cursor: 'pointer',
                    padding: 0,
                    transition: 'transform var(--transition-fast)'
                  }}
                  title={preset}
                />
              ))}
            </div>
          </div>
        )}

        {/* Live Palette Swatches Preview */}
        {accentPalette && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '8px 10px',
              borderRadius: '8px',
              backgroundColor: 'rgba(255, 255, 255, 0.03)',
              border: '1px solid var(--border-subtle)'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '4px',
                    backgroundColor: accentPalette.primary,
                    boxShadow: `0 0 6px ${accentPalette.glow}`
                  }}
                  title={`Primary: ${accentPalette.primary}`}
                />
                <span
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '4px',
                    backgroundColor: accentPalette.secondary
                  }}
                  title={`Secondary: ${accentPalette.secondary}`}
                />
                <span
                  style={{
                    width: '14px',
                    height: '14px',
                    borderRadius: '4px',
                    backgroundColor: accentPalette.highlight
                  }}
                  title={`Highlight: ${accentPalette.highlight}`}
                />
              </div>
              <span style={{ fontSize: '10px', color: 'var(--text-muted)' }}>
                {(preferences?.accentMode || 'wallpaper') === 'wallpaper'
                  ? accentPalette.sourceWallpaper
                    ? `Wallpaper: ${accentPalette.sourceWallpaper.split(/[\\\\/]/).pop()}`
                    : 'Windows Wallpaper Active'
                  : preferences?.accentMode === 'manual'
                  ? 'Custom Palette Active'
                  : 'Default Palette Active'}
              </span>
            </div>
          </div>
        )}
      </div>

      {/* 5. Island Pinning & Hover Behavior */}
      <div
        className="glass-surface"
        style={{
          padding: '12px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
          <Pin size={14} color="var(--accent)" style={{ marginTop: '2px' }} />
          <div>
            <span style={{ fontSize: '12px', fontWeight: 600, color: 'var(--text-primary)' }}>
              Pin Island Open
            </span>
            <p style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>
              Keep the island visible at all times. When unpinned, the island auto-hides and reveals on top-screen hover.
            </p>
          </div>
        </div>

        <button
          onClick={handleTogglePin}
          style={{
            padding: '5px 12px',
            borderRadius: '9999px',
            background: preferences?.isPinned
              ? 'var(--surface-active-glass)'
              : 'var(--control-chip-bg)',
            color: preferences?.isPinned
              ? 'var(--text-accent, var(--accent))'
              : 'var(--text-secondary)',
            border: preferences?.isPinned
              ? '1px solid var(--surface-active-border)'
              : '1px solid var(--surface-glass-border)',
            fontSize: '11px',
            fontWeight: 700,
            cursor: 'pointer',
            transition: 'all var(--transition-fast)'
          }}
        >
          {preferences?.isPinned ? 'Pinned' : 'Auto-Hide'}
        </button>
      </div>

      {/* 6. Integrations & Permissions */}
      <div
        className="glass-surface"
        style={{
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <ShieldCheck size={14} color="var(--accent)" />
            <span
              className="font-display"
              style={{
                fontFamily: 'var(--font-display)',
                fontSize: '12px',
                fontWeight: 600,
                color: 'var(--text-primary)',
                letterSpacing: '0'
              }}
            >
              Integrations & Permissions
            </span>
          </div>

          <button
            onClick={handleOpenSetup}
            style={{
              padding: '4px 10px',
              borderRadius: 'var(--radius-button)',
              background: 'var(--surface-active-glass)',
              border: '1px solid var(--surface-active-border)',
              color: 'var(--text-accent, var(--accent))',
              fontSize: '11px',
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'all var(--transition-fast)'
            }}
          >
            Manage Integrations
          </button>
        </div>

        <p style={{ fontSize: '11px', color: 'var(--text-secondary)', margin: 0 }}>
          Control background services for Wi-Fi, Bluetooth, Audio, Media, Energy Saver, and Clipboard.
        </p>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(4, 1fr)',
            gap: '6px',
            marginTop: '2px'
          }}
        >
          {[
            { key: 'wifi' as const, label: 'Wi-Fi' },
            { key: 'bluetooth' as const, label: 'Bluetooth' },
            { key: 'audio' as const, label: 'Audio' },
            { key: 'media' as const, label: 'Media' },
            { key: 'energySaver' as const, label: 'Energy Saver' },
            { key: 'systemStats' as const, label: 'Telemetry' },
            { key: 'clipboard' as const, label: 'Clipboard' }
          ].map((item) => {
            const isEnabled = preferences?.integrations ? preferences.integrations[item.key] : item.key !== 'clipboard'
            return (
              <button
                key={item.key}
                onClick={() => handleToggleIntegration(item.key)}
                style={{
                  padding: '6px 4px',
                  borderRadius: 'var(--radius-button)',
                  background: isEnabled ? 'var(--surface-active-glass)' : 'var(--control-chip-bg)',
                  border: isEnabled
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  color: isEnabled ? 'var(--text-accent, var(--accent))' : 'var(--text-muted)',
                  fontSize: '10px',
                  fontWeight: isEnabled ? 600 : 400,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '4px'
                }}
              >
                {isEnabled && <Check size={10} />}
                <span>{item.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* 5. Shortcuts Reference */}
      <div
        className="glass-surface"
        style={{
          padding: '10px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          backgroundColor: 'rgba(125, 125, 125, 0.04)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          <Command size={13} color="var(--text-muted)" />
          <span style={{ fontSize: '11px', color: 'var(--text-secondary)' }}>
            Toggle Island shortcut
          </span>
        </div>
        <kbd
          style={{
            fontSize: '10px',
            padding: '2px 6px',
            backgroundColor: 'var(--bg-card)',
            border: '1px solid var(--border-subtle)',
            borderRadius: '4px',
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-mono)'
          }}
        >
          Ctrl + Shift + Space
        </kbd>
      </div>
    </div>
  )
}
export default SettingsWidget
