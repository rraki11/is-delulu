import React, { useState, useEffect } from 'react'
import { Pin, Minimize2, Settings } from 'lucide-react'
import { useIslandStore } from '../../store/useIslandStore'

interface IslandHeaderProps {
  onCollapse: () => void
}

export const IslandHeader: React.FC<IslandHeaderProps> = ({ onCollapse }) => {
  const userName = useIslandStore((s) => s.preferences?.userName)
  const clockFormat = useIslandStore((s) => s.preferences?.clockFormat)
  const isPinned = useIslandStore((s) => Boolean(s.preferences?.isPinned))
  const setPreferences = useIslandStore((s) => s.setPreferences)
  const activeTab = useIslandStore((s) => s.activeTab)
  const setActiveTab = useIslandStore((s) => s.setActiveTab)
  const setStatusMessage = useIslandStore((s) => s.setStatusMessage)
  const [greeting, setGreeting] = useState<string>('')
  const [timeStr, setTimeStr] = useState<string>('')

  useEffect(() => {
    const updateHeaderClock = (): void => {
      const now = new Date()
      const hour = now.getHours()

      let baseGreeting = 'Good evening'
      if (hour < 12) baseGreeting = 'Good morning'
      else if (hour < 17) baseGreeting = 'Good afternoon'

      const name = userName?.trim()
      const nextGreeting = name ? `${baseGreeting}, ${name}` : baseGreeting
      setGreeting((prev) => (prev === nextGreeting ? prev : nextGreeting))

      const is12h = clockFormat === '12h'
      const nextTime = now.toLocaleTimeString([], {
        hour: is12h ? 'numeric' : '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: is12h
      })
      setTimeStr((prev) => (prev === nextTime ? prev : nextTime))
    }

    updateHeaderClock()
    const timer = setInterval(updateHeaderClock, 1000)
    return () => clearInterval(timer)
  }, [userName, clockFormat])

  const handleTogglePin = async (): Promise<void> => {
    const next = !isPinned
    setPreferences({ isPinned: next })
    try {
      if (window.isDelulu) {
        await window.isDelulu.updatePreferences({ isPinned: next })
        setStatusMessage(next ? 'Island pinned open' : 'Island unpinned (auto-hide active)')
      }
    } catch (err) {
      console.warn('[IslandHeader] Failed to toggle pin:', err)
    }
  }

  const handleOpenSettings = (): void => {
    setActiveTab(activeTab === 'settings' ? 'controls' : 'settings')
  }

  return (
    <div
      className="island-header"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '11px 18px',
        borderBottom: '1px solid var(--border-subtle)',
        userSelect: 'none'
      }}
    >
      {/* Dynamic Greeting & Live Clock - Click to open Today */}
      <div
        onClick={() => setActiveTab('today')}
        title="Open Today"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          cursor: 'pointer',
          padding: '2px 6px',
          borderRadius: '8px',
          transition: 'background 0.15s ease'
        }}
        onMouseEnter={(e) => {
          e.currentTarget.style.backgroundColor = 'var(--hover-subtle)'
        }}
        onMouseLeave={(e) => {
          e.currentTarget.style.backgroundColor = 'transparent'
        }}
      >
        <span
          className="font-display"
          style={{
            fontFamily: 'var(--font-ui)',
            fontSize: '13px',
            fontWeight: 500,
            lineHeight: '16px',
            color: 'var(--text-primary)',
            letterSpacing: '0'
          }}
        >
          {greeting}
        </span>
        <span style={{ fontSize: '11px', lineHeight: '16px', color: 'var(--text-muted)' }}>•</span>
        <span
          className="tabular-nums font-mono"
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: '12px',
            color: 'var(--text-secondary)',
            fontWeight: 500,
            lineHeight: '16px',
            letterSpacing: '0'
          }}
        >
          {timeStr}
        </span>
      </div>

      {/* Control Buttons (Settings, Pin, Collapse) */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px'
        }}
      >
        <button
          className="btn-icon"
          title="Personalization Settings"
          onClick={handleOpenSettings}
          style={{
            color: activeTab === 'settings' ? 'var(--text-accent, var(--accent))' : 'var(--text-secondary)',
            borderColor: activeTab === 'settings' ? 'var(--surface-active-border)' : 'var(--surface-glass-border)',
            background: activeTab === 'settings' ? 'var(--surface-active-glass)' : undefined
          }}
          aria-label="Settings"
        >
          <Settings size={14} />
        </button>

        <button
          className="btn-icon"
          title={isPinned ? 'Unpin Island (Enable Auto-hide)' : 'Pin Island Open'}
          onClick={handleTogglePin}
          style={{
            color: isPinned ? 'var(--text-accent, var(--accent))' : 'var(--text-secondary)',
            borderColor: isPinned ? 'var(--surface-active-border)' : 'var(--surface-glass-border)',
            background: isPinned ? 'var(--surface-active-glass)' : undefined
          }}
          aria-label="Toggle Pin"
        >
          <Pin size={14} />
        </button>

        <button
          className="btn-icon"
          title="Collapse Island (Esc)"
          onClick={onCollapse}
          aria-label="Collapse Island"
        >
          <Minimize2 size={14} />
        </button>
      </div>
    </div>
  )
}
export default IslandHeader
