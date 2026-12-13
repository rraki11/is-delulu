import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { motion } from 'motion/react'
import { Search, Zap, Star, RefreshCw, X } from 'lucide-react'
import { useIslandStore } from '../../store/useIslandStore'
import {
  AppSearchMatch,
  AppsIndexResponse,
  DiscoveredApp,
  HITODAMA_EASING,
  searchApps
} from '../../shared'

interface DisplayEntry {
  app: DiscoveredApp
  secondaryLabel: string
  isBestMatch?: boolean
  matchReason?: string
}

export const AppsWidget: React.FC = () => {
  const setStatusMessage = useIslandStore((s) => s.setStatusMessage)

  const [search, setSearch] = useState('')
  const [apps, setApps] = useState<DiscoveredApp[]>([])
  const [quickLaunchIds, setQuickLaunchIds] = useState<string[]>([])
  const [indexing, setIndexing] = useState(true)
  const [focusedIndex, setFocusedIndex] = useState(0)
  const [remoteMatches, setRemoteMatches] = useState<{ query: string; matches: AppSearchMatch[] } | null>(null)

  const inputRef = useRef<HTMLInputElement>(null)
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  const applySnapshot = useCallback((data: AppsIndexResponse): void => {
    setApps(data.apps || [])
    setQuickLaunchIds(data.quickLaunchIds || [])
    setIndexing(Boolean(data.indexing))
  }, [])

  // Hydrate cached apps immediately and listen for background index/usage updates
  useEffect(() => {
    let mounted = true
    if (window.isDelulu?.getInstalledApps) {
      window.isDelulu
        .getInstalledApps(false)
        .then((res) => {
          if (mounted) applySnapshot(res)
        })
        .catch(() => {
          if (mounted) setIndexing(false)
        })
    } else {
      setIndexing(false)
    }

    const unsub = window.isDelulu?.onAppsIndexUpdate?.((data) => {
      if (mounted) applySnapshot(data)
    })

    return () => {
      mounted = false
      unsub?.()
    }
  }, [applySnapshot])

  // Debounced IPC search sync while instant local search gives 0ms responsiveness
  useEffect(() => {
    const trimmed = search.trim()
    if (!trimmed) {
      setRemoteMatches(null)
      return
    }
    const timer = setTimeout(() => {
      if (window.isDelulu?.searchInstalledApps) {
        window.isDelulu
          .searchInstalledApps(trimmed)
          .then((matches) => {
            setRemoteMatches({ query: trimmed, matches })
          })
          .catch(() => {})
      }
    }, 55)
    return () => clearTimeout(timer)
  }, [search])

  const quickLaunchApps = useMemo(() => {
    const byId = new Map(apps.map((a) => [a.id, a]))
    return quickLaunchIds.map((id) => byId.get(id)).filter((a): a is DiscoveredApp => Boolean(a))
  }, [apps, quickLaunchIds])

  const getSecondaryInfo = useCallback((item: DiscoveredApp, matchReason?: string): string => {
    const typeTag =
      item.kind === 'store'
        ? 'Microsoft Store'
        : item.isStandaloneExe
        ? 'Executable'
        : item.exeName || 'Application'

    if (matchReason && matchReason !== 'All') {
      if (item.exeName && !item.exeName.toLowerCase().includes(item.name.toLowerCase())) {
        return `${item.exeName} · ${matchReason}`
      }
      return `${typeTag} · ${matchReason}`
    }
    return item.exeName || typeTag
  }, [])

  // Organize either active search results or Starred -> Frequently Used -> All Applications
  const groupedSections = useMemo(() => {
    const trimmed = search.trim()
    if (trimmed) {
      const activeMatches: AppSearchMatch[] =
        remoteMatches && remoteMatches.query === trimmed
          ? remoteMatches.matches
          : searchApps(apps, trimmed)

      if (activeMatches.length === 0) return []

      const best = activeMatches[0]
      const rest = activeMatches.slice(1)

      const sections: { title: string; items: DisplayEntry[] }[] = [
        {
          title: 'BEST MATCH',
          items: [
            {
              app: best.app,
              secondaryLabel: getSecondaryInfo(best.app, best.matchReason),
              isBestMatch: true,
              matchReason: best.matchReason
            }
          ]
        }
      ]

      if (rest.length > 0) {
        sections.push({
          title: 'MATCHING APPS',
          items: rest.map((m) => ({
            app: m.app,
            secondaryLabel: getSecondaryInfo(m.app, m.matchReason),
            matchReason: m.matchReason
          }))
        })
      }
      return sections
    }

    const starred = apps
      .filter((a) => a.starred)
      .sort((a, b) => a.name.localeCompare(b.name))
    const starredIds = new Set(starred.map((a) => a.id))

    const frequentlyUsed = apps
      .filter((a) => !starredIds.has(a.id) && (a.launchCount || 0) > 0 && !a.isStandaloneExe)
      .sort((a, b) => {
        const countDiff = (b.launchCount || 0) - (a.launchCount || 0)
        if (countDiff !== 0) return countDiff
        return (b.lastUsedAt || 0) - (a.lastUsedAt || 0) || a.name.localeCompare(b.name)
      })
      .slice(0, 8)
    const frequentIds = new Set(frequentlyUsed.map((a) => a.id))

    const allRemaining = apps
      .filter((a) => !starredIds.has(a.id) && !frequentIds.has(a.id))
      .sort((a, b) => {
        // Formal installed apps appear before standalone folder executables
        if (Boolean(a.isStandaloneExe) !== Boolean(b.isStandaloneExe)) {
          return a.isStandaloneExe ? 1 : -1
        }
        return a.name.localeCompare(b.name)
      })

    const sections: { title: string; items: DisplayEntry[] }[] = []
    if (starred.length > 0) {
      sections.push({
        title: 'STARRED',
        items: starred.map((a) => ({ app: a, secondaryLabel: getSecondaryInfo(a) }))
      })
    }
    if (frequentlyUsed.length > 0) {
      sections.push({
        title: 'FREQUENTLY USED',
        items: frequentlyUsed.map((a) => ({ app: a, secondaryLabel: getSecondaryInfo(a) }))
      })
    }
    if (allRemaining.length > 0) {
      sections.push({
        title: 'ALL APPLICATIONS',
        items: allRemaining.map((a) => ({ app: a, secondaryLabel: getSecondaryInfo(a) }))
      })
    }
    return sections
  }, [apps, search, remoteMatches, getSecondaryInfo])

  const flatItems = useMemo(() => {
    return groupedSections.flatMap((s) => s.items)
  }, [groupedSections])

  useEffect(() => {
    if (focusedIndex >= flatItems.length && flatItems.length > 0) {
      setFocusedIndex(0)
    }
  }, [flatItems.length, focusedIndex])

  useEffect(() => {
    const focused = flatItems[focusedIndex]
    if (!focused) return
    const el = rowRefs.current.get(focused.app.id)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [focusedIndex, flatItems])

  const toggleStar = useCallback(
    async (appId: string, e: React.MouseEvent): Promise<void> => {
      e.stopPropagation()
      // Optimistic star state update synced immediately with persisted backend
      setApps((prev) =>
        prev.map((a) => (a.id === appId ? { ...a, starred: !a.starred } : a))
      )
      if (window.isDelulu?.toggleStarApp) {
        try {
          const updated = await window.isDelulu.toggleStarApp(appId)
          applySnapshot(updated)
        } catch (err) {
          console.warn('[AppsWidget] Toggle star failed:', err)
        }
      }
    },
    [applySnapshot]
  )

  const handleLaunch = useCallback(
    async (item: DiscoveredApp): Promise<void> => {
      if (window.isDelulu?.launchApp) {
        const res = await window.isDelulu.launchApp(item.id)
        setStatusMessage(res.message)
      } else if (window.isDelulu?.launchShortcut) {
        const res = await window.isDelulu.launchShortcut(item.id, item.target)
        setStatusMessage(res.message)
      }
    },
    [setStatusMessage]
  )

  const handleRefreshIndex = useCallback(async (): Promise<void> => {
    if (indexing || !window.isDelulu?.getInstalledApps) return
    setIndexing(true)
    try {
      const updated = await window.isDelulu.getInstalledApps(true)
      applySnapshot(updated)
      setStatusMessage(`Indexed ${updated.apps.length} installed applications`)
    } catch {
      setIndexing(false)
    }
  }, [indexing, applySnapshot, setStatusMessage])

  const handleKeyDown = useCallback(
    (e: KeyboardEvent): void => {
      if (e.key === 'ArrowDown') {
        if (flatItems.length === 0) return
        e.preventDefault()
        setFocusedIndex((prev) => (prev + 1) % flatItems.length)
      } else if (e.key === 'ArrowUp') {
        if (flatItems.length === 0) return
        e.preventDefault()
        setFocusedIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length)
      } else if (e.key === 'Enter') {
        const target = flatItems[focusedIndex]
        const activeTag = document.activeElement?.tagName
        // Avoid hijacking Enter when user explicitly focuses an action button like Refresh or Star
        if (target && (document.activeElement === inputRef.current || activeTag !== 'BUTTON')) {
          e.preventDefault()
          void handleLaunch(target.app)
        }
      } else if (e.key === 'Escape' && search) {
        e.preventDefault()
        e.stopPropagation()
        e.stopImmediatePropagation()
        setSearch('')
        setFocusedIndex(0)
      }
    },
    [flatItems, focusedIndex, handleLaunch, search]
  )

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown, true)
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [handleKeyDown])

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        width: '100%',
        maxWidth: '680px',
        margin: '0 auto',
        height: '100%',
        minHeight: 0,
        boxSizing: 'border-box'
      }}
    >
      {/* ── Search Bar ──────────────────────────────────────────────── */}
      <div
        style={{
          position: 'relative',
          width: '100%',
          height: '42px',
          borderRadius: '12px',
          clipPath: 'inset(0 round 12px)',
          isolation: 'isolate',
          background: 'var(--surface-glass)',
          border: '1px solid var(--surface-glass-border)',
          boxShadow: 'var(--surface-glass-shadow)',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '0 12px',
          boxSizing: 'border-box',
          flexShrink: 0
        }}
      >
        <Search size={17} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
        <input
          ref={inputRef}
          type="text"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value)
            setFocusedIndex(0)
          }}
          placeholder="Search installed apps, executables and aliases…"
          style={{
            flex: 1,
            minWidth: 0,
            background: 'none',
            border: 'none',
            outline: 'none',
            color: 'var(--text-primary)',
            fontFamily: 'var(--font-ui)',
            fontSize: '13px',
            fontWeight: 500
          }}
          autoFocus
        />

        {search && (
          <button
            type="button"
            aria-label="Clear app search"
            onClick={() => {
              setSearch('')
              setFocusedIndex(0)
              inputRef.current?.focus()
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '20px',
              height: '20px',
              borderRadius: '999px',
              border: 'none',
              backgroundColor: 'var(--control-chip-bg)',
              color: 'var(--text-secondary)',
              cursor: 'pointer',
              padding: 0,
              flexShrink: 0
            }}
          >
            <X size={11} />
          </button>
        )}

        <button
          type="button"
          aria-label="Refresh installed apps index"
          title="Rescan installed Windows applications"
          onClick={() => void handleRefreshIndex()}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'none',
            border: 'none',
            color: indexing ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)',
            cursor: indexing ? 'wait' : 'pointer',
            padding: '4px',
            borderRadius: '6px',
            flexShrink: 0
          }}
        >
          <motion.span
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
            animate={{ rotate: indexing ? 360 : 0 }}
            transition={
              indexing
                ? { repeat: Infinity, duration: 0.9, ease: 'linear' }
                : { duration: 0.15 }
            }
          >
            <RefreshCw size={14} />
          </motion.span>
        </button>

        <span
          style={{
            fontFamily: 'var(--font-mono)',
            fontSize: '11px',
            fontWeight: 600,
            color: 'var(--text-secondary)',
            backgroundColor: 'var(--control-chip-bg)',
            border: '1px solid var(--surface-glass-border)',
            padding: '2px 6px',
            borderRadius: '5px',
            flexShrink: 0
          }}
        >
          Win+A
        </span>
      </div>

      {/* ── Quick-Launch Real App Suggestions ───────────────────────── */}
      {quickLaunchApps.length > 0 && (
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flexShrink: 0 }}>
          {quickLaunchApps.map((quickApp) => (
            <motion.button
              key={quickApp.id}
              type="button"
              onClick={() => void handleLaunch(quickApp)}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                borderRadius: '9999px',
                backgroundColor: 'var(--control-chip-bg)',
                border: '1px solid var(--surface-glass-border)',
                color: 'var(--text-primary)',
                fontFamily: 'var(--font-ui)',
                fontSize: '12px',
                fontWeight: 500,
                cursor: 'pointer'
              }}
              whileHover={{ backgroundColor: 'var(--control-chip-hover-bg)' }}
              whileTap={{ scale: 0.95 }}
            >
              {quickApp.iconDataUrl ? (
                <img
                  src={quickApp.iconDataUrl}
                  alt=""
                  style={{ width: '13px', height: '13px', objectFit: 'contain', borderRadius: '2px' }}
                />
              ) : (
                <Zap
                  size={12}
                  fill="var(--hitodama-accent, #D7B56D)"
                  color="var(--hitodama-accent, #D7B56D)"
                />
              )}
              <span>{quickApp.name}</span>
            </motion.button>
          ))}
        </div>
      )}

      {/* ── Grouped App List ────────────────────────────────────────── */}
      <div
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '12px',
          paddingRight: '4px'
        }}
      >
        {groupedSections.length === 0 ? (
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              textAlign: 'center',
              padding: '32px 16px',
              gap: '6px'
            }}
          >
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '13px', fontWeight: 600, color: '#D8DAE0' }}>
              {indexing && apps.length === 0
                ? 'Scanning installed Windows applications…'
                : 'No apps found'}
            </span>
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11.5px', color: '#7E828C' }}>
              {indexing && apps.length === 0
                ? 'Discovering Start Menu shortcuts, Store apps, and executables.'
                : 'Try searching by app name, executable filename (e.g. code.exe), or alias.'}
            </span>
          </div>
        ) : (
          groupedSections.map((group) => (
            <div key={group.title} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {/* Section Header */}
              <span
                style={{
                  fontFamily: 'var(--font-ui)',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#6E727A',
                  letterSpacing: '0.04em',
                  paddingLeft: '4px',
                  marginBottom: '2px'
                }}
              >
                {group.title}
              </span>

              {/* Rows */}
              {group.items.map((entry) => {
                const { app: appItem, secondaryLabel, isBestMatch } = entry
                const flatIdx = flatItems.indexOf(entry)
                const isFocused = flatIdx === focusedIndex

                return (
                  <motion.div
                    key={`${group.title}-${appItem.id}`}
                    ref={(el) => {
                      if (el) rowRefs.current.set(appItem.id, el)
                      else rowRefs.current.delete(appItem.id)
                    }}
                    onClick={() => void handleLaunch(appItem)}
                    onPointerEnter={() => setFocusedIndex(flatIdx)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '12px',
                      padding: '8px 12px',
                      borderRadius: '10px',
                      cursor: 'pointer',
                      background: isFocused ? 'var(--surface-active-glass)' : 'transparent',
                      border: isFocused
                        ? '1px solid var(--surface-active-border)'
                        : '1px solid transparent',
                      transition: 'background 140ms ease, border-color 140ms ease'
                    }}
                    whileTap={{ scale: 0.99 }}
                    transition={{ duration: 0.14, ease: HITODAMA_EASING }}
                  >
                    {/* Left: Real App Icon + Name & Executable/Location Hint */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                      <div
                        style={{
                          width: '28px',
                          height: '28px',
                          borderRadius: '7px',
                          backgroundColor: 'var(--control-chip-bg)',
                          border: '1px solid var(--surface-glass-border)',
                          color: 'var(--text-primary)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '13px',
                          fontWeight: 600,
                          overflow: 'hidden',
                          flexShrink: 0
                        }}
                      >
                        {appItem.iconDataUrl ? (
                          <img
                            src={appItem.iconDataUrl}
                            alt=""
                            style={{ width: '22px', height: '22px', objectFit: 'contain' }}
                          />
                        ) : (
                          appItem.name.charAt(0).toUpperCase()
                        )}
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0 }}>
                          <span
                            style={{
                              fontFamily: 'var(--font-ui)',
                              fontSize: '13px',
                              fontWeight: isFocused ? 600 : 500,
                              color: 'var(--text-primary)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                            }}
                          >
                            {appItem.name}
                          </span>
                          {isBestMatch && (
                            <span
                              style={{
                                fontFamily: 'var(--font-ui)',
                                fontSize: '9.5px',
                                fontWeight: 600,
                                padding: '1px 6px',
                                borderRadius: '5px',
                                background: 'var(--surface-active-glass)',
                                border: '1px solid var(--surface-active-border)',
                                color: 'var(--text-accent, var(--hitodama-accent, #34D399))',
                                flexShrink: 0
                              }}
                            >
                              Best Match
                            </span>
                          )}
                        </div>
                        {search.trim() && (
                          <span
                            style={{
                              fontFamily: 'var(--font-mono)',
                              fontSize: '10.5px',
                              color: 'var(--text-muted)',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis'
                            }}
                          >
                            {appItem.exePath || appItem.target}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right: Executable / Type + Open Indicator + Star */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
                      <span
                        style={{
                          fontFamily: 'var(--font-ui)',
                          fontSize: '11px',
                          color: isFocused ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)',
                          fontWeight: isFocused ? 600 : 500,
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {isFocused ? '↵ Open' : secondaryLabel}
                      </span>
                      <button
                        type="button"
                        aria-label={appItem.starred ? `Unstar ${appItem.name}` : `Star ${appItem.name}`}
                        onClick={(e) => void toggleStar(appItem.id, e)}
                        style={{
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          padding: '2px',
                          display: 'flex',
                          alignItems: 'center',
                          color: appItem.starred
                            ? 'var(--hitodama-accent, #D7B56D)'
                            : '#5E6268'
                        }}
                        title={appItem.starred ? 'Unstar' : 'Star'}
                      >
                        <Star
                          size={15}
                          fill={appItem.starred ? 'var(--hitodama-accent, #D7B56D)' : 'none'}
                          strokeWidth={appItem.starred ? 0 : 2}
                        />
                      </button>
                    </div>
                  </motion.div>
                )
              })}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export default AppsWidget
