import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react'
import { motion } from 'motion/react'
import {
  Lock,
  Moon,
  RotateCcw,
  Power,
  AppWindow,
  Layers,
  BookOpen,
  Code2,
  Gamepad2,
  Briefcase,
  Rocket,
  Music,
  Sparkles,
  Plus,
  Play,
  Pencil,
  Trash2,
  ArrowLeft,
  Search,
  Check,
  X,
  AlertTriangle,
  Loader2
} from 'lucide-react'
import {
  PowerAction,
  ClosableAppWindow,
  CloseAllAppsResult,
  AppGroupIconId,
  AppGroupMember,
  AppGroupProfile,
  AppGroupLaunchProgress,
  AppGroupLaunchResult,
  DiscoveredApp,
  HITODAMA_EASING,
  searchApps
} from '../../shared'
import { useIslandStore } from '../../store/useIslandStore'

interface PowerOption {
  id: PowerAction
  label: string
  icon: React.ElementType
}

const POWER_OPTIONS: PowerOption[] = [
  { id: 'lock', label: 'Lock', icon: Lock },
  { id: 'sleep', label: 'Sleep', icon: Moon },
  { id: 'restart', label: 'Restart', icon: RotateCcw },
  { id: 'shutdown', label: 'Shut down', icon: Power }
]

const GROUP_ICONS: { id: AppGroupIconId; label: string; icon: React.ElementType }[] = [
  { id: 'layers', label: 'General', icon: Layers },
  { id: 'book', label: 'Study', icon: BookOpen },
  { id: 'code', label: 'Dev', icon: Code2 },
  { id: 'gamepad', label: 'Gaming', icon: Gamepad2 },
  { id: 'briefcase', label: 'Work', icon: Briefcase },
  { id: 'rocket', label: 'Launch', icon: Rocket },
  { id: 'music', label: 'Media', icon: Music },
  { id: 'sparkles', label: 'Custom', icon: Sparkles }
]

function getGroupIconComponent(iconId: AppGroupIconId): React.ElementType {
  return GROUP_ICONS.find((g) => g.id === iconId)?.icon || Layers
}

type PowerView = 'overview' | 'confirm-close' | 'groups-manager' | 'group-editor'

export const PowerWidget: React.FC = () => {
  const setStatusMessage = useIslandStore((s) => s.setStatusMessage)

  const [view, setView] = useState<PowerView>('overview')
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null)
  const [executing, setExecuting] = useState<string | null>(null)
  const resetTimerRef = useRef<NodeJS.Timeout | null>(null)

  // Close All Apps state
  const [closableApps, setClosableApps] = useState<ClosableAppWindow[]>([])
  const [loadingClosable, setLoadingClosable] = useState(false)
  const [closingApps, setClosingApps] = useState(false)
  const [closeResult, setCloseResult] = useState<CloseAllAppsResult | null>(null)

  // App Groups state
  const [appGroups, setAppGroups] = useState<AppGroupProfile[]>([])
  const [installedApps, setInstalledApps] = useState<DiscoveredApp[]>([])
  const [loadingAppsIndex, setLoadingAppsIndex] = useState(false)
  const [launchingGroupId, setLaunchingGroupId] = useState<string | null>(null)
  const [launchProgress, setLaunchProgress] = useState<AppGroupLaunchProgress | null>(null)
  const [launchResult, setLaunchResult] = useState<AppGroupLaunchResult | null>(null)

  // Profile editor state
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftIcon, setDraftIcon] = useState<AppGroupIconId>('layers')
  const [draftMembers, setDraftMembers] = useState<AppGroupMember[]>([])
  const [draftAllowDuplicates, setDraftAllowDuplicates] = useState(false)
  const [appSearchQuery, setAppSearchQuery] = useState('')
  const [savingGroup, setSavingGroup] = useState(false)

  useEffect(() => {
    let mounted = true

    if (window.isDelulu?.getAppGroups) {
      window.isDelulu
        .getAppGroups()
        .then((groups) => {
          if (mounted) setAppGroups(groups)
        })
        .catch(() => {})
    }

    const unsubProgress = window.isDelulu?.onAppGroupLaunchProgress?.((progress) => {
      if (mounted) setLaunchProgress(progress)
    })

    return () => {
      mounted = false
      unsubProgress?.()
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
    }
  }, [])

  const handlePowerAction = async (action: PowerAction): Promise<void> => {
    if (executing) return
    setExecuting(action)
    try {
      if (window.isDelulu?.executePowerAction) {
        await window.isDelulu.executePowerAction(action)
      }
    } catch (err) {
      console.error(`[PowerWidget] Power action ${action} failed:`, err)
    } finally {
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current)
      resetTimerRef.current = setTimeout(() => {
        resetTimerRef.current = null
        setExecuting(null)
      }, 1000)
    }
  }

  // ── Close All Apps handlers ───────────────────────────────────────────────

  const openCloseAllConfirmation = useCallback(async (): Promise<void> => {
    setCloseResult(null)
    setView('confirm-close')
    setLoadingClosable(true)
    try {
      const list = window.isDelulu?.getClosableApps ? await window.isDelulu.getClosableApps() : []
      setClosableApps(list)
    } catch {
      setClosableApps([])
    } finally {
      setLoadingClosable(false)
    }
  }, [])

  const confirmCloseAll = useCallback(async (): Promise<void> => {
    if (closingApps || !window.isDelulu?.closeAllUserApps) return
    setClosingApps(true)
    try {
      const res = await window.isDelulu.closeAllUserApps()
      setCloseResult(res)
      setStatusMessage(res.message)
      const remaining = window.isDelulu?.getClosableApps ? await window.isDelulu.getClosableApps() : []
      setClosableApps(remaining)
    } catch (err) {
      setCloseResult({
        success: false,
        requestedCount: closableApps.length,
        closedCount: 0,
        remainingCount: closableApps.length,
        closed: [],
        remainedOpen: [],
        message: err instanceof Error ? err.message : 'Failed to close applications'
      })
    } finally {
      setClosingApps(false)
    }
  }, [closingApps, closableApps.length, setStatusMessage])

  // ── App Groups handlers ───────────────────────────────────────────────────

  const ensureInstalledAppsLoaded = useCallback(async (): Promise<void> => {
    if (installedApps.length > 0 || !window.isDelulu?.getInstalledApps) return
    setLoadingAppsIndex(true)
    try {
      const snapshot = await window.isDelulu.getInstalledApps(false)
      setInstalledApps(snapshot.apps || [])
    } catch {
      setInstalledApps([])
    } finally {
      setLoadingAppsIndex(false)
    }
  }, [installedApps.length])

  const openGroupEditor = useCallback(
    (existing?: AppGroupProfile): void => {
      setEditingGroupId(existing?.id || null)
      setDraftName(existing?.name || '')
      setDraftIcon(existing?.icon || 'layers')
      setDraftMembers(existing?.apps ? [...existing.apps] : [])
      setDraftAllowDuplicates(Boolean(existing?.allowDuplicates))
      setAppSearchQuery('')
      setView('group-editor')
      void ensureInstalledAppsLoaded()
    },
    [ensureInstalledAppsLoaded]
  )

  const toggleMemberApp = useCallback((appItem: DiscoveredApp): void => {
    setDraftMembers((prev) => {
      const exists = prev.some((m) => m.appId === appItem.id)
      if (exists) {
        return prev.filter((m) => m.appId !== appItem.id)
      }
      return [
        ...prev,
        {
          appId: appItem.id,
          name: appItem.name,
          launchType: appItem.launchType,
          target: appItem.target,
          exePath: appItem.exePath,
          exeName: appItem.exeName,
          appIdAumid: appItem.appId,
          iconDataUrl: appItem.iconDataUrl,
          installed: true
        }
      ]
    })
  }, [])

  const removeDraftMember = useCallback((appId: string): void => {
    setDraftMembers((prev) => prev.filter((m) => m.appId !== appId))
  }, [])

  const handleSaveGroup = useCallback(async (): Promise<void> => {
    if (savingGroup || !window.isDelulu?.saveAppGroup) return
    const trimmed = draftName.trim()
    if (!trimmed || draftMembers.length === 0) return

    setSavingGroup(true)
    try {
      const updated = await window.isDelulu.saveAppGroup({
        id: editingGroupId || undefined,
        name: trimmed,
        icon: draftIcon,
        apps: draftMembers,
        allowDuplicates: draftAllowDuplicates
      })
      setAppGroups(updated)
      setStatusMessage(`Saved profile "${trimmed}"`)
      setView('groups-manager')
    } catch (err) {
      console.warn('[PowerWidget] Failed to save profile:', err)
    } finally {
      setSavingGroup(false)
    }
  }, [savingGroup, draftName, draftMembers, editingGroupId, draftIcon, draftAllowDuplicates, setStatusMessage])

  const handleDeleteGroup = useCallback(
    async (profile: AppGroupProfile): Promise<void> => {
      if (!window.isDelulu?.deleteAppGroup) return
      const updated = await window.isDelulu.deleteAppGroup(profile.id)
      setAppGroups(updated)
      if (launchResult?.profileId === profile.id) setLaunchResult(null)
      setStatusMessage(`Deleted profile "${profile.name}"`)
    },
    [launchResult, setStatusMessage]
  )

  const handleLaunchGroup = useCallback(
    async (profile: AppGroupProfile): Promise<void> => {
      if (launchingGroupId || !window.isDelulu?.launchAppGroup) return
      setLaunchingGroupId(profile.id)
      setLaunchProgress({
        profileId: profile.id,
        profileName: profile.name,
        current: 1,
        total: profile.apps.length,
        appName: profile.apps[0]?.name || ''
      })
      setLaunchResult(null)
      try {
        const res = await window.isDelulu.launchAppGroup(profile.id)
        setLaunchResult(res)
        setStatusMessage(res.message)
        if (window.isDelulu?.getAppGroups) {
          const refreshed = await window.isDelulu.getAppGroups()
          setAppGroups(refreshed)
        }
      } catch (err) {
        setLaunchResult({
          success: false,
          profileId: profile.id,
          profileName: profile.name,
          results: [],
          launchedCount: 0,
          alreadyRunningCount: 0,
          missingCount: 0,
          failedCount: profile.apps.length,
          message: err instanceof Error ? err.message : `Failed to launch ${profile.name}`
        })
      } finally {
        setLaunchingGroupId(null)
        setLaunchProgress(null)
      }
    },
    [launchingGroupId, setStatusMessage]
  )

  const filteredInstalledApps = useMemo(() => {
    const q = appSearchQuery.trim()
    if (!q) {
      return [...installedApps]
        .filter((a) => !a.isStandaloneExe)
        .sort((a, b) => (b.launchCount || 0) - (a.launchCount || 0) || a.name.localeCompare(b.name))
    }
    return searchApps(installedApps, q).map((m) => m.app)
  }, [installedApps, appSearchQuery])

  const selectedMemberIds = useMemo(() => new Set(draftMembers.map((m) => m.appId)), [draftMembers])

  // ── View 2: Close All Apps Confirmation & Progress ────────────────────────

  if (view === 'confirm-close') {
    return (
      <div
        role="region"
        aria-label="Close All Apps Confirmation"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          width: '100%',
          maxWidth: '640px',
          margin: '0 auto',
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          userSelect: 'none'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setView('overview')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                border: '1px solid var(--surface-glass-border)',
                backgroundColor: 'var(--control-chip-bg)',
                color: 'var(--text-primary)',
                cursor: 'pointer'
              }}
              aria-label="Back to Power"
            >
              <ArrowLeft size={14} />
            </button>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '13.5px', fontWeight: 600, color: 'var(--text-primary)' }}>
                Close All Running Applications
              </span>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: 'var(--text-secondary)' }}>
                Graceful WM_CLOSE request — prompts for unsaved work will appear
              </span>
            </div>
          </div>

          <span
            className="tabular-nums font-mono"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '11px',
              fontWeight: 600,
              padding: '3px 9px',
              borderRadius: '999px',
              backgroundColor: 'rgba(248, 113, 113, 0.14)',
              color: '#FCA5A5',
              border: '1px solid rgba(248, 113, 113, 0.25)'
            }}
          >
            {loadingClosable ? 'Scanning…' : `${closableApps.length} open`}
          </span>
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            borderRadius: '14px',
            clipPath: 'inset(0 round 14px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            padding: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '6px'
          }}
        >
          {loadingClosable ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', color: '#8E919A', fontSize: '12px' }}>
              <motion.span animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }} style={{ display: 'flex' }}>
                <Loader2 size={15} />
              </motion.span>
              <span>Inspecting open user windows…</span>
            </div>
          ) : closableApps.length === 0 ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '4px', color: '#8E919A', textAlign: 'center' }}>
              <Check size={18} color="#4ADE80" />
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12.5px', fontWeight: 600, color: '#E4E6EB' }}>
                {closeResult ? closeResult.message : 'No closable user applications are open'}
              </span>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: '#7E828C' }}>
                Explorer, Windows system services, and is-delulu are safely excluded.
              </span>
            </div>
          ) : (
            closableApps.map((win) => (
              <div
                key={win.pid}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                  padding: '7px 10px',
                  borderRadius: '8px',
                  backgroundColor: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(255,255,255,0.04)'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <AppWindow size={14} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
                  <span
                    style={{
                      fontFamily: 'var(--font-ui)',
                      fontSize: '12px',
                      fontWeight: 500,
                      color: 'var(--text-primary)',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis'
                    }}
                  >
                    {win.title}
                  </span>
                </div>
                <span style={{ fontFamily: 'var(--font-mono)', fontSize: '10.5px', color: '#7E828C', flexShrink: 0 }}>
                  {win.processName}
                </span>
              </div>
            ))
          )}
        </div>

        {closeResult && closableApps.length > 0 && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '7px 10px',
              borderRadius: '8px',
              backgroundColor: 'rgba(251, 191, 36, 0.12)',
              border: '1px solid rgba(251, 191, 36, 0.28)',
              color: '#FDE68A',
              fontFamily: 'var(--font-ui)',
              fontSize: '11px',
              flexShrink: 0
            }}
          >
            <AlertTriangle size={13} style={{ flexShrink: 0 }} />
            <span>{closeResult.message}</span>
          </div>
        )}

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px', flexShrink: 0 }}>
          <button
            type="button"
            disabled={closingApps}
            onClick={() => setView('overview')}
            style={{
              padding: '7px 14px',
              borderRadius: '8px',
              border: '1px solid var(--surface-glass-border)',
              backgroundColor: 'var(--control-chip-bg)',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-ui)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={loadingClosable || closingApps || closableApps.length === 0}
            onClick={() => void confirmCloseAll()}
            style={{
              padding: '7px 16px',
              borderRadius: '8px',
              border: 'none',
              backgroundColor:
                closableApps.length === 0 ? 'rgba(248, 113, 113, 0.25)' : '#EF4444',
              color: '#FFFFFF',
              fontFamily: 'var(--font-ui)',
              fontSize: '12px',
              fontWeight: 600,
              cursor: closingApps || closableApps.length === 0 ? 'not-allowed' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            {closingApps && (
              <motion.span animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }} style={{ display: 'flex' }}>
                <Loader2 size={13} />
              </motion.span>
            )}
            <span>{closingApps ? 'Closing Apps…' : 'Close All'}</span>
          </button>
        </div>
      </div>
    )
  }

  // ── View 3: App Group Profile Builder (Create / Edit) ─────────────────────

  if (view === 'group-editor') {
    const canSave = draftName.trim().length > 0 && draftMembers.length > 0 && !savingGroup

    return (
      <div
        role="region"
        aria-label="App Group Editor"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '8px',
          width: '100%',
          maxWidth: '640px',
          margin: '0 auto',
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          userSelect: 'none'
        }}
      >
        {/* Top Editor Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setView('groups-manager')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.08)',
                backgroundColor: 'rgba(255,255,255,0.05)',
                color: '#D8DAE0',
                cursor: 'pointer'
              }}
              aria-label="Back to App Groups"
            >
              <ArrowLeft size={14} />
            </button>
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '13.5px', fontWeight: 600, color: '#F4F5F7' }}>
              {editingGroupId ? 'Edit App Group' : 'New App Group'}
            </span>
          </div>

          <span
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--hitodama-accent, #34D399)'
            }}
          >
            {draftMembers.length} app{draftMembers.length === 1 ? '' : 's'} selected
          </span>
        </div>

        {/* Name & Icon Picker Row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          <input
            type="text"
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            placeholder="Profile name (e.g. Study Mode, Work Mode)…"
            style={{
              flex: 1,
              height: '34px',
              padding: '0 10px',
              borderRadius: '8px',
              backgroundColor: 'var(--bg-input)',
              border: '1px solid var(--surface-glass-border)',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-ui)',
              fontSize: '12px',
              outline: 'none'
            }}
            autoFocus
          />

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
            {GROUP_ICONS.map((gIcon) => {
              const IconComp = gIcon.icon
              const active = draftIcon === gIcon.id
              return (
                <button
                  key={gIcon.id}
                  type="button"
                  title={gIcon.label}
                  onClick={() => setDraftIcon(gIcon.id)}
                  style={{
                    width: '30px',
                    height: '30px',
                    borderRadius: '7px',
                    border: active
                      ? '1px solid var(--surface-active-border)'
                      : '1px solid var(--surface-glass-border)',
                    background: active ? 'var(--surface-active-glass)' : 'var(--surface-glass-subtle)',
                    color: active ? 'var(--text-accent, var(--hitodama-accent, #34D399))' : 'var(--text-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer'
                  }}
                >
                  <IconComp size={14} />
                </button>
              )
            })}
          </div>
        </div>

        {/* Selected Chips */}
        {draftMembers.length > 0 && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', flexShrink: 0 }}>
            {draftMembers.map((m) => (
              <span
                key={m.appId}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '3px 8px',
                  borderRadius: '999px',
                  background: 'var(--surface-active-glass)',
                  border: '1px solid var(--surface-active-border)',
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-ui)',
                  fontSize: '11px'
                }}
              >
                <span>{m.name}{m.installed === false ? ' (Uninstalled)' : ''}</span>
                <button
                  type="button"
                  aria-label={`Remove ${m.name}`}
                  onClick={() => removeDraftMember(m.appId)}
                  style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: 0, display: 'flex' }}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Installed App Search Input */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            height: '32px',
            padding: '0 10px',
            borderRadius: '8px',
            backgroundColor: 'var(--bg-input)',
            border: '1px solid var(--surface-glass-border)',
            flexShrink: 0
          }}
        >
          <Search size={13} color="#8E919A" />
          <input
            type="text"
            value={appSearchQuery}
            onChange={(e) => setAppSearchQuery(e.target.value)}
            placeholder="Search installed Windows apps to add…"
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-ui)',
              fontSize: '12px'
            }}
          />
          {appSearchQuery && (
            <button
              type="button"
              onClick={() => setAppSearchQuery('')}
              style={{ background: 'none', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer', padding: 0, display: 'flex' }}
            >
              <X size={12} />
            </button>
          )}
        </div>

        {/* Installed Apps Picker List */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            borderRadius: '10px',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            padding: '6px',
            display: 'flex',
            flexDirection: 'column',
            gap: '3px'
          }}
        >
          {loadingAppsIndex ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', color: '#8E919A', fontSize: '12px' }}>
              <motion.span animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }} style={{ display: 'flex' }}>
                <Loader2 size={14} />
              </motion.span>
              <span>Loading installed Windows applications…</span>
            </div>
          ) : filteredInstalledApps.length === 0 ? (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#7E828C', fontSize: '12px' }}>
              No matching installed applications
            </div>
          ) : (
            filteredInstalledApps.slice(0, 80).map((appItem) => {
              const checked = selectedMemberIds.has(appItem.id)
              return (
                <button
                  key={appItem.id}
                  type="button"
                  onClick={() => toggleMemberApp(appItem)}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                    padding: '6px 8px',
                    borderRadius: '7px',
                    border: checked ? '1px solid var(--surface-active-border)' : '1px solid transparent',
                    background: checked ? 'var(--surface-active-glass)' : 'transparent',
                    cursor: 'pointer',
                    textAlign: 'left',
                    width: '100%'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <div
                      style={{
                        width: '22px',
                        height: '22px',
                        borderRadius: '5px',
                        backgroundColor: 'var(--control-chip-bg)',
                        border: '1px solid var(--surface-glass-border)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontSize: '11px',
                        fontWeight: 600,
                        color: 'var(--text-primary)',
                        flexShrink: 0,
                        overflow: 'hidden'
                      }}
                    >
                      {appItem.iconDataUrl ? (
                        <img src={appItem.iconDataUrl} alt="" style={{ width: '18px', height: '18px', objectFit: 'contain' }} />
                      ) : (
                        appItem.name.charAt(0).toUpperCase()
                      )}
                    </div>
                    <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12px', fontWeight: 500, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                      {appItem.name}
                    </span>
                  </div>
                  <div
                    style={{
                      width: '16px',
                      height: '16px',
                      borderRadius: '5px',
                      border: checked ? '1px solid var(--surface-active-border)' : '1px solid var(--surface-glass-border-hover)',
                      background: checked ? 'var(--surface-active-glass)' : 'transparent',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-accent, var(--hitodama-accent, #34D399))',
                      flexShrink: 0
                    }}
                  >
                    {checked && <Check size={11} strokeWidth={3} />}
                  </div>
                </button>
              )
            })
          )}
        </div>

        {/* Footer Controls */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontFamily: 'var(--font-ui)', fontSize: '11px', color: 'var(--text-secondary)', cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={!draftAllowDuplicates}
              onChange={(e) => setDraftAllowDuplicates(!e.target.checked)}
            />
            <span>Skip already-running apps</span>
          </label>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setView('groups-manager')}
              style={{
                padding: '6px 12px',
                borderRadius: '8px',
                border: '1px solid var(--surface-glass-border)',
                backgroundColor: 'var(--control-chip-bg)',
                color: 'var(--text-primary)',
                fontFamily: 'var(--font-ui)',
                fontSize: '11.5px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canSave}
              onClick={() => void handleSaveGroup()}
              style={{
                padding: '6px 14px',
                borderRadius: '8px',
                border: canSave ? '1px solid var(--surface-active-border)' : '1px solid var(--surface-glass-border)',
                background: canSave ? 'var(--surface-active-glass)' : 'var(--control-chip-bg)',
                color: canSave ? 'var(--text-accent, var(--hitodama-accent, #34D399))' : 'var(--text-muted)',
                fontFamily: 'var(--font-ui)',
                fontSize: '11.5px',
                fontWeight: 600,
                cursor: canSave ? 'pointer' : 'not-allowed'
              }}
            >
              {savingGroup ? 'Saving…' : 'Save Profile'}
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── View 4: App Groups / Launch Profiles Manager ──────────────────────────

  if (view === 'groups-manager') {
    return (
      <div
        role="region"
        aria-label="App Groups Manager"
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          width: '100%',
          maxWidth: '640px',
          margin: '0 auto',
          height: '100%',
          minHeight: 0,
          boxSizing: 'border-box',
          userSelect: 'none'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <button
              type="button"
              onClick={() => setView('overview')}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '28px',
                height: '28px',
                borderRadius: '8px',
                border: '1px solid rgba(255,255,255,0.08)',
                backgroundColor: 'rgba(255,255,255,0.05)',
                color: '#D8DAE0',
                cursor: 'pointer'
              }}
              aria-label="Back to Power"
            >
              <ArrowLeft size={14} />
            </button>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '13.5px', fontWeight: 600, color: '#F4F5F7' }}>
                App Groups & Launch Profiles
              </span>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: '#8E919A' }}>
                Launch collections of installed apps in one click
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => openGroupEditor()}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '5px',
              padding: '6px 12px',
              borderRadius: '8px',
              border: '1px solid var(--surface-active-border)',
              background: 'var(--surface-active-glass)',
              color: 'var(--text-accent, var(--hitodama-accent, #34D399))',
              fontFamily: 'var(--font-ui)',
              fontSize: '11.5px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            <Plus size={13} />
            <span>New Profile</span>
          </button>
        </div>

        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            borderRadius: '14px',
            clipPath: 'inset(0 round 14px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            padding: '10px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}
        >
          {appGroups.length === 0 ? (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '8px', textAlign: 'center', color: '#8E919A' }}>
              <Layers size={22} />
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12.5px', fontWeight: 600, color: '#E4E6EB' }}>
                No App Groups created yet
              </span>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', maxWidth: '300px' }}>
                Create reusable launch profiles like Study Mode or Work Mode using your installed applications.
              </span>
            </div>
          ) : (
            appGroups.map((profile) => {
              const ProfileIcon = getGroupIconComponent(profile.icon)
              const isLaunching = launchingGroupId === profile.id
              return (
                <div
                  key={profile.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '10px 12px',
                    borderRadius: '10px',
                    backgroundColor: 'var(--surface-glass-subtle)',
                    border: '1px solid var(--surface-glass-border)'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: 1 }}>
                    <div
                      style={{
                        width: '32px',
                        height: '32px',
                        borderRadius: '8px',
                        background: 'var(--surface-active-glass)',
                        border: '1px solid var(--surface-active-border)',
                        color: 'var(--text-accent, var(--hitodama-accent, #34D399))',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        flexShrink: 0
                      }}
                    >
                      <ProfileIcon size={16} />
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                      <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12.5px', fontWeight: 600, color: 'var(--text-primary)' }}>
                        {profile.name}
                      </span>
                      <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {profile.apps.map((a) => a.name).join(' · ')}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    <button
                      type="button"
                      disabled={Boolean(launchingGroupId)}
                      onClick={() => void handleLaunchGroup(profile)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '5px 10px',
                        borderRadius: '7px',
                        border: '1px solid var(--surface-active-border)',
                        background: 'var(--surface-active-glass)',
                        color: 'var(--text-accent, var(--hitodama-accent, #34D399))',
                        fontFamily: 'var(--font-ui)',
                        fontSize: '11px',
                        fontWeight: 600,
                        cursor: launchingGroupId ? 'wait' : 'pointer'
                      }}
                    >
                      {isLaunching ? <Loader2 size={12} /> : <Play size={11} fill="currentColor" />}
                      <span>{isLaunching ? 'Launching' : 'Launch'}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Edit ${profile.name}`}
                      onClick={() => openGroupEditor(profile)}
                      style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: '7px',
                        border: '1px solid rgba(255,255,255,0.08)',
                        backgroundColor: 'rgba(255,255,255,0.04)',
                        color: '#C8CCD6',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer'
                      }}
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${profile.name}`}
                      onClick={() => void handleDeleteGroup(profile)}
                      style={{
                        width: '28px',
                        height: '28px',
                        borderRadius: '7px',
                        border: '1px solid rgba(255,255,255,0.08)',
                        backgroundColor: 'rgba(255,255,255,0.04)',
                        color: '#FCA5A5',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer'
                      }}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {(launchProgress || launchResult) && (
          <div
            style={{
              padding: '7px 10px',
              borderRadius: '8px',
              backgroundColor: launchResult && !launchResult.success ? 'rgba(251, 191, 36, 0.12)' : 'rgba(52, 211, 153, 0.12)',
              border: launchResult && !launchResult.success ? '1px solid rgba(251, 191, 36, 0.25)' : '1px solid rgba(52, 211, 153, 0.25)',
              color: launchResult && !launchResult.success ? '#FDE68A' : '#A7F3D0',
              fontFamily: 'var(--font-ui)',
              fontSize: '11px',
              flexShrink: 0
            }}
          >
            {launchProgress
              ? `Launching ${launchProgress.appName} (${launchProgress.current} of ${launchProgress.total})…`
              : launchResult?.message}
          </div>
        )}
      </div>
    )
  }

  // ── View 1: Main Power Section (4 Power Cards + Application Management) ──

  return (
    <div
      role="region"
      aria-label="Power Actions"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'flex-start',
        gap: '14px',
        width: '100%',
        height: '100%',
        minHeight: 0,
        padding: '4px 0',
        boxSizing: 'border-box',
        userSelect: 'none'
      }}
    >
      {/* Existing Four System Power Actions */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: '12px',
          width: '100%',
          maxWidth: '620px',
          boxSizing: 'border-box',
          flexShrink: 0
        }}
      >
        {POWER_OPTIONS.map((opt, idx) => {
          const IconComponent = opt.icon
          const isHovered = hoveredIndex === idx
          const isSelected = executing === opt.id

          return (
            <motion.button
              key={opt.id}
              role="button"
              aria-label={opt.label}
              onPointerEnter={() => setHoveredIndex(idx)}
              onPointerLeave={() => setHoveredIndex(null)}
              onClick={() => handlePowerAction(opt.id)}
              style={{
                height: '88px',
                borderRadius: '16px',
                clipPath: 'inset(0 round 16px)',
                isolation: 'isolate',
                background: isHovered
                  ? 'var(--surface-active-glass)'
                  : 'var(--surface-glass)',
                border: isHovered
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
                outline: 'none',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                padding: '12px 8px',
                color: isHovered ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: isHovered
                  ? 'var(--surface-active-shadow)'
                  : 'var(--surface-glass-shadow)',
                transition:
                  'background 160ms ease, border-color 160ms ease, color 160ms ease, box-shadow 160ms ease'
              }}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              transition={{ duration: 0.18, ease: HITODAMA_EASING }}
            >
              <IconComponent
                size={23}
                strokeWidth={2}
                style={{
                  color: isSelected
                    ? 'var(--wallpaper-accent-primary, var(--hitodama-accent, #D7B56D))'
                    : isHovered
                    ? 'var(--wallpaper-accent-primary, var(--hitodama-accent, #FFFFFF))'
                    : 'var(--text-secondary, #B4B7C0)',
                  transition: 'color 160ms ease'
                }}
              />
              <span
                style={{
                  fontFamily: 'var(--font-ui)',
                  fontSize: '12px',
                  fontWeight: 600,
                  letterSpacing: '-0.01em',
                  whiteSpace: 'nowrap'
                }}
              >
                {opt.label}
              </span>
            </motion.button>
          )
        })}
      </div>

      {/* Secondary Section: Application Management */}
      <div
        style={{
          width: '100%',
          maxWidth: '620px',
          display: 'flex',
          flexDirection: 'column',
          gap: '10px',
          flex: 1,
          minHeight: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          <span
            style={{
              fontFamily: 'var(--font-ui)',
              fontSize: '11px',
              fontWeight: 600,
              color: 'var(--text-secondary)',
              letterSpacing: '0.03em',
              whiteSpace: 'nowrap'
            }}
          >
            Application Management
          </span>
          <div style={{ flex: 1, height: '1px', backgroundColor: 'var(--divider-subtle)' }} />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', flexShrink: 0 }}>
          {/* Close All Apps Card */}
          <motion.button
            type="button"
            onClick={() => void openCloseAllConfirmation()}
            whileHover={{ scale: 1.015 }}
            whileTap={{ scale: 0.98 }}
            transition={{ duration: 0.16, ease: HITODAMA_EASING }}
            style={{
              height: '64px',
              borderRadius: '14px',
              clipPath: 'inset(0 round 14px)',
              isolation: 'isolate',
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              padding: '0 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              cursor: 'pointer',
              textAlign: 'left'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <div
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '10px',
                  backgroundColor: 'rgba(248, 113, 113, 0.12)',
                  border: '1px solid rgba(248, 113, 113, 0.22)',
                  color: '#FCA5A5',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <AppWindow size={17} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12.5px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  Close All Apps
                </span>
                <span style={{ fontFamily: 'var(--font-ui)', fontSize: '10.5px', color: 'var(--text-secondary)' }}>
                  Gracefully close open windows
                </span>
              </div>
            </div>
          </motion.button>

          {/* App Groups Card */}
          <motion.button
            type="button"
            onClick={() => setView('groups-manager')}
            whileHover={{ scale: 1.015 }}
            whileTap={{ scale: 0.98 }}
            transition={{ duration: 0.16, ease: HITODAMA_EASING }}
            style={{
              height: '64px',
              borderRadius: '14px',
              clipPath: 'inset(0 round 14px)',
              isolation: 'isolate',
              background: 'var(--surface-glass)',
              border: '1px solid var(--surface-glass-border)',
              boxShadow: 'var(--surface-glass-shadow)',
              padding: '0 14px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '10px',
              cursor: 'pointer',
              textAlign: 'left'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0 }}>
              <div
                style={{
                  width: '34px',
                  height: '34px',
                  borderRadius: '10px',
                  background: 'var(--surface-active-glass)',
                  border: '1px solid var(--surface-active-border)',
                  color: 'var(--text-accent, var(--hitodama-accent, #34D399))',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <Layers size={17} />
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12.5px', fontWeight: 600, color: 'var(--text-primary)' }}>
                  App Groups
                </span>
                <span style={{ fontFamily: 'var(--font-ui)', fontSize: '10.5px', color: 'var(--text-secondary)' }}>
                  {appGroups.length > 0
                    ? `${appGroups.length} launch profile${appGroups.length === 1 ? '' : 's'}`
                    : 'Create 1-click launch profiles'}
                </span>
              </div>
            </div>
          </motion.button>
        </div>

        {/* Inline Saved Profiles Quick-Launch Bar */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            borderRadius: '14px',
            clipPath: 'inset(0 round 14px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            padding: '10px 12px',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: appGroups.length === 0 ? 'center' : 'flex-start',
            gap: '8px'
          }}
        >
          {appGroups.length === 0 ? (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11.5px', color: 'var(--text-secondary)' }}>
                No App Groups saved yet. Bundle apps like Study Mode or Work Mode for 1-click launch.
              </span>
              <button
                type="button"
                onClick={() => openGroupEditor()}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                  padding: '5px 10px',
                  borderRadius: '8px',
                  border: '1px solid var(--surface-glass-border)',
                  backgroundColor: 'var(--control-chip-bg)',
                  color: 'var(--text-primary)',
                  fontFamily: 'var(--font-ui)',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  flexShrink: 0
                }}
              >
                <Plus size={12} />
                <span>Create Profile</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              {appGroups.map((profile) => {
                const ProfileIcon = getGroupIconComponent(profile.icon)
                const isLaunching = launchingGroupId === profile.id
                return (
                  <button
                    key={profile.id}
                    type="button"
                    disabled={Boolean(launchingGroupId)}
                    onClick={() => void handleLaunchGroup(profile)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '7px',
                      padding: '6px 11px',
                      borderRadius: '999px',
                      background: isLaunching
                        ? 'var(--surface-active-glass)'
                        : 'var(--control-chip-bg)',
                      border: isLaunching
                        ? '1px solid var(--surface-active-border)'
                        : '1px solid var(--surface-glass-border)',
                      color: 'var(--text-primary)',
                      fontFamily: 'var(--font-ui)',
                      fontSize: '11.5px',
                      fontWeight: 600,
                      cursor: launchingGroupId ? 'wait' : 'pointer'
                    }}
                    title={`Launch ${profile.name} (${profile.apps.map((a) => a.name).join(', ')})`}
                  >
                    <ProfileIcon size={13} color="var(--text-accent, var(--hitodama-accent, #34D399))" />
                    <span>{profile.name}</span>
                    <span style={{ fontFamily: 'var(--font-mono)', fontSize: '10px', color: 'var(--text-secondary)' }}>
                      {profile.apps.length}
                    </span>
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => openGroupEditor()}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '6px 10px',
                  borderRadius: '999px',
                  backgroundColor: 'transparent',
                  border: '1px dashed var(--surface-glass-border-hover)',
                  color: 'var(--text-secondary)',
                  fontFamily: 'var(--font-ui)',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <Plus size={12} />
                <span>Add</span>
              </button>
            </div>
          )}

          {(launchProgress || launchResult || closeResult) && (
            <div style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', color: '#A7F3D0', marginTop: '2px' }}>
              {launchProgress
                ? `Launching ${launchProgress.appName} (${launchProgress.current}/${launchProgress.total})…`
                : launchResult
                ? launchResult.message
                : closeResult?.message}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export default PowerWidget
