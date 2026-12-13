import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react'
import { motion } from 'motion/react'
import {
  Search,
  Settings,
  FileText,
  Code,
  Link as LinkIcon,
  Image as ImageIcon,
  FolderOpen,
  Pause,
  Play,
  Pin,
  Trash2,
  Check,
  X
} from 'lucide-react'
import { useIslandStore } from '../../store/useIslandStore'
import { ClipboardItem, HITODAMA_EASING } from '../../shared'

const FILTER_CHIPS = ['All', 'Text', 'Images', 'Links'] as const
type FilterChip = (typeof FILTER_CHIPS)[number]

export const ClipboardWidget: React.FC = () => {
  const clipboardItems = useIslandStore((s) => s.clipboardItems)
  const setClipboardItems = useIslandStore((s) => s.setClipboardItems)
  const preferences = useIslandStore((s) => s.preferences)
  const setPreferences = useIslandStore((s) => s.setPreferences)
  const setStatusMessage = useIslandStore((s) => s.setStatusMessage)
  const setActiveTab = useIslandStore((s) => s.setActiveTab)

  const copyTimerRef = useRef<NodeJS.Timeout | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map())

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const [search, setSearch] = useState('')
  const [activeChip, setActiveChip] = useState<FilterChip>('All')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [togglingMonitor, setTogglingMonitor] = useState(false)
  const [imagePreviewUrl, setImagePreviewUrl] = useState<{ id: string; url: string } | null>(null)

  const isMonitoring = preferences?.integrations?.clipboard === true

  const allItems = useMemo(() => {
    // Keep pinned entries prioritized while preserving relative recency
    return [...clipboardItems].sort((a, b) => {
      const aPinned = a.pinned ? 1 : 0
      const bPinned = b.pinned ? 1 : 0
      return bPinned - aPinned
    })
  }, [clipboardItems])

  const filteredItems = useMemo(() => {
    const query = search.trim().toLowerCase()
    return allItems.filter((item) => {
      if (query) {
        const hay = `${item.text} ${item.preview}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      if (activeChip === 'Text') return item.type === 'text' || item.type === 'code' || item.type === 'files'
      if (activeChip === 'Links') return item.type === 'url'
      if (activeChip === 'Images') return item.type === 'image'
      return true
    })
  }, [allItems, search, activeChip])

  const selectedIndex = useMemo(() => {
    if (filteredItems.length === 0) return -1
    if (selectedId) {
      const idx = filteredItems.findIndex((item) => item.id === selectedId)
      if (idx !== -1) return idx
    }
    return 0
  }, [filteredItems, selectedId])

  const selectedItem = selectedIndex >= 0 ? filteredItems[selectedIndex] : undefined

  // Lazy-load full-resolution PNG preview only for the currently selected image item
  useEffect(() => {
    let cancelled = false
    if (!selectedItem || selectedItem.type !== 'image') {
      setImagePreviewUrl(null)
      return
    }
    if (selectedItem.imageDataUrl) {
      setImagePreviewUrl({ id: selectedItem.id, url: selectedItem.imageDataUrl })
      return
    }
    if (window.isDelulu?.getClipboardImagePreview) {
      window.isDelulu
        .getClipboardImagePreview(selectedItem.id)
        .then((url) => {
          if (!cancelled && url) {
            setImagePreviewUrl({ id: selectedItem.id, url })
          }
        })
        .catch(() => {})
    }
    return () => {
      cancelled = true
    }
  }, [selectedItem])

  // Scroll selected entry into view during keyboard navigation
  useEffect(() => {
    if (!selectedItem) return
    const el = itemRefs.current.get(selectedItem.id)
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ block: 'nearest' })
    }
  }, [selectedItem])

  const toggleMonitoring = useCallback(async (): Promise<void> => {
    if (togglingMonitor || !window.isDelulu?.updatePreferences) return
    const nextEnabled = !isMonitoring
    setTogglingMonitor(true)
    try {
      const updated = await window.isDelulu.updatePreferences({
        integrations: {
          ...(preferences?.integrations || {}),
          clipboard: nextEnabled
        }
      } as Parameters<NonNullable<typeof window.isDelulu>['updatePreferences']>[0])
      setPreferences(updated)
      setStatusMessage(nextEnabled ? 'Clipboard capture resumed' : 'Clipboard capture paused')
      if (nextEnabled && window.isDelulu?.getClipboardHistory) {
        const items = await window.isDelulu.getClipboardHistory()
        setClipboardItems(items)
      }
    } catch (err) {
      console.warn('[ClipboardWidget] Toggle monitoring failed:', err)
    } finally {
      setTogglingMonitor(false)
    }
  }, [togglingMonitor, isMonitoring, preferences, setPreferences, setStatusMessage, setClipboardItems])

  const handleCopy = useCallback(
    async (item: ClipboardItem): Promise<void> => {
      try {
        let ok = false
        if (window.isDelulu?.copyClipboardItem) {
          ok = await window.isDelulu.copyClipboardItem(item.id)
        } else if (item.type === 'image' && (item.imageDataUrl || item.thumbnailDataUrl)) {
          if (window.isDelulu?.copyImage) {
            ok = await window.isDelulu.copyImage((item.imageDataUrl || item.thumbnailDataUrl)!)
          }
        } else if (window.isDelulu?.copyText) {
          ok = await window.isDelulu.copyText(item.text)
        } else if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(item.text)
          ok = true
        }

        if (ok) {
          setCopiedId(item.id)
          setStatusMessage(
            item.type === 'image'
              ? 'Image copied to clipboard'
              : item.type === 'files'
              ? 'Files copied to clipboard'
              : 'Copied to clipboard'
          )
          if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
          copyTimerRef.current = setTimeout(() => {
            copyTimerRef.current = null
            setCopiedId(null)
          }, 1500)
        }
      } catch (err) {
        console.warn('[ClipboardWidget] Copy failed:', err)
      }
    },
    [setStatusMessage]
  )

  const togglePin = useCallback(
    async (id: string, e?: React.MouseEvent): Promise<void> => {
      if (e) e.stopPropagation()
      const optimistic = clipboardItems.map((item) =>
        item.id === id ? { ...item, pinned: !item.pinned } : item
      )
      setClipboardItems(optimistic)
      if (window.isDelulu?.togglePinClipboardItem) {
        try {
          const updated = await window.isDelulu.togglePinClipboardItem(id)
          setClipboardItems(updated)
        } catch (err) {
          console.warn('[ClipboardWidget] Failed to toggle pin:', err)
        }
      }
    },
    [clipboardItems, setClipboardItems]
  )

  const handleDelete = useCallback(
    async (id: string, e?: React.MouseEvent): Promise<void> => {
      if (e) e.stopPropagation()
      const currentIdx = filteredItems.findIndex((i) => i.id === id)
      const fallbackNext = filteredItems[currentIdx + 1]?.id ?? filteredItems[currentIdx - 1]?.id ?? null

      const localNext = clipboardItems.filter((i) => i.id !== id)
      setClipboardItems(localNext)
      setSelectedId(fallbackNext)

      if (window.isDelulu?.removeClipboardItem) {
        try {
          const updated = await window.isDelulu.removeClipboardItem(id)
          setClipboardItems(updated)
        } catch (err) {
          console.warn('[ClipboardWidget] Failed to remove clipboard item:', err)
        }
      }
    },
    [filteredItems, clipboardItems, setClipboardItems]
  )

  // Real keyboard shortcuts matching the bottom shortcut legend bar
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const activeEl = document.activeElement
      const isTypingInSearch = activeEl === searchInputRef.current

      if (e.key === 'ArrowDown') {
        if (filteredItems.length === 0) return
        e.preventDefault()
        const nextIdx = Math.min(filteredItems.length - 1, Math.max(0, selectedIndex + 1))
        setSelectedId(filteredItems[nextIdx].id)
        return
      }

      if (e.key === 'ArrowUp') {
        if (filteredItems.length === 0) return
        e.preventDefault()
        const prevIdx = Math.max(0, selectedIndex - 1)
        setSelectedId(filteredItems[prevIdx].id)
        return
      }

      if (e.key === 'Tab') {
        e.preventDefault()
        const curIdx = FILTER_CHIPS.indexOf(activeChip)
        const nextChip = FILTER_CHIPS[(curIdx + 1) % FILTER_CHIPS.length]
        setActiveChip(nextChip)
        setSelectedId(null)
        return
      }

      if (e.key === 'Enter' && selectedItem) {
        e.preventDefault()
        void handleCopy(selectedItem)
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p' && selectedItem) {
        e.preventDefault()
        void togglePin(selectedItem.id)
        return
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && selectedItem) {
        const selectionText = window.getSelection()?.toString() || ''
        if (!isTypingInSearch && !selectionText) {
          e.preventDefault()
          void handleCopy(selectedItem)
        }
        return
      }

      if (e.key === 'Delete' && selectedItem && !isTypingInSearch) {
        e.preventDefault()
        void handleDelete(selectedItem.id)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [filteredItems, selectedIndex, selectedItem, activeChip, handleCopy, togglePin, handleDelete])

  // Inspector metadata calculations
  const textBody = selectedItem?.text ?? ''
  const charCount = selectedItem?.type === 'image' ? 0 : textBody.length
  const wordCount =
    selectedItem?.type === 'image'
      ? 0
      : textBody.trim()
      ? textBody.trim().split(/\s+/).length
      : 0
  const lineCount = selectedItem?.type === 'image' ? 0 : textBody ? textBody.split(/\r?\n/).length : 0

  const formatTimestamp = (ts: number): string => {
    const d = new Date(ts)
    const now = new Date()
    const isToday =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate()
    const timePart = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    return isToday
      ? `Today, ${timePart}`
      : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timePart}`
  }

  const formatShortTime = (ts: number): string => {
    return new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  }

  const formatTypeLabel = (item?: ClipboardItem): string => {
    if (!item) return '—'
    switch (item.type) {
      case 'url':
        return 'Link'
      case 'code':
        return 'Code'
      case 'image':
        return item.sourceFormat ? `Image (${item.sourceFormat})` : 'Image'
      case 'files':
        return 'Files'
      default:
        return 'Text'
    }
  }

  const formatByteSize = (bytes?: number): string => {
    if (!bytes || bytes <= 0) return '0 KB'
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  const getTypeIcon = (type: ClipboardItem['type']): React.ReactNode => {
    switch (type) {
      case 'url':
        return <LinkIcon size={14} color="#60A5FA" style={{ flexShrink: 0 }} />
      case 'code':
        return <Code size={14} color="#7DD3FC" style={{ flexShrink: 0 }} />
      case 'image':
        return <ImageIcon size={14} color="#C084FC" style={{ flexShrink: 0 }} />
      case 'files':
        return <FolderOpen size={14} color="#FBBF24" style={{ flexShrink: 0 }} />
      default:
        return <FileText size={14} color="#8E919A" style={{ flexShrink: 0 }} />
    }
  }

  const selectedIsPinned = Boolean(selectedItem?.pinned)
  const resolvedFullPreview =
    selectedItem?.type === 'image'
      ? (imagePreviewUrl?.id === selectedItem.id ? imagePreviewUrl.url : null) ||
        selectedItem.imageDataUrl ||
        selectedItem.thumbnailDataUrl
      : null

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        width: '100%',
        maxWidth: '832px',
        margin: '0 auto',
        height: '100%',
        minHeight: 0,
        boxSizing: 'border-box',
        userSelect: 'none'
      }}
    >
      {/* Search Bar & Filter Chips Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          height: '40px',
          padding: '0 12px',
          borderRadius: '12px',
          clipPath: 'inset(0 round 12px)',
          isolation: 'isolate',
          background: 'var(--surface-glass)',
          border: '1px solid var(--surface-glass-border)',
          boxShadow: 'var(--surface-glass-shadow)',
          flexShrink: 0,
          boxSizing: 'border-box'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0 }}>
          <Search size={15} color="var(--text-secondary)" style={{ flexShrink: 0 }} />
          <input
            ref={searchInputRef}
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setSelectedId(null)
            }}
            placeholder={`Search ${allItems.length} item${allItems.length === 1 ? '' : 's'}…`}
            style={{
              background: 'none',
              border: 'none',
              outline: 'none',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-ui)',
              fontSize: '12.5px',
              flex: 1,
              minWidth: 0
            }}
          />
          {search && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => {
                setSearch('')
                setSelectedId(null)
              }}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                background: 'var(--control-chip-bg)',
                border: 'none',
                borderRadius: '999px',
                width: '18px',
                height: '18px',
                color: 'var(--text-secondary)',
                cursor: 'pointer',
                padding: 0,
                flexShrink: 0
              }}
            >
              <X size={11} />
            </button>
          )}
        </div>

        {/* Filter Chips & Monitoring Controls */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          {FILTER_CHIPS.map((chip) => {
            const isActive = activeChip === chip
            return (
              <button
                key={chip}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  setActiveChip(chip)
                  setSelectedId(null)
                }}
                style={{
                  padding: '4px 9px',
                  borderRadius: '7px',
                  border: isActive ? '1px solid var(--surface-active-border)' : '1px solid transparent',
                  fontFamily: 'var(--font-ui)',
                  fontSize: '11px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  background: isActive ? 'var(--surface-active-glass)' : 'transparent',
                  color: isActive ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)',
                  transition: 'background 140ms ease, border-color 140ms ease, color 140ms ease'
                }}
              >
                {chip}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          aria-label={isMonitoring ? 'Pause clipboard capture' : 'Resume clipboard capture'}
          title={isMonitoring ? 'Pause clipboard monitoring' : 'Resume clipboard monitoring'}
          disabled={togglingMonitor}
          onClick={() => void toggleMonitoring()}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '5px',
            padding: '4px 8px',
            borderRadius: '6px',
            border: isMonitoring
              ? '1px solid rgba(52, 211, 153, 0.28)'
              : '1px solid rgba(251, 191, 36, 0.28)',
            backgroundColor: isMonitoring
              ? 'rgba(16, 185, 129, 0.14)'
              : 'rgba(245, 158, 11, 0.14)',
            color: isMonitoring ? '#10B981' : '#D97706',
            fontFamily: 'var(--font-ui)',
            fontSize: '10.5px',
            fontWeight: 600,
            cursor: togglingMonitor ? 'wait' : 'pointer',
            flexShrink: 0
          }}
        >
          {isMonitoring ? <Pause size={10} /> : <Play size={10} />}
          <span>{isMonitoring ? 'Live' : 'Paused'}</span>
        </button>

        <button
          type="button"
          aria-label="Clipboard Settings"
          title="Clipboard privacy & integration settings"
          onClick={() => setActiveTab('settings')}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'none',
            border: 'none',
            padding: '4px',
            borderRadius: '6px',
            color: '#8E919A',
            cursor: 'pointer',
            flexShrink: 0
          }}
        >
          <Settings size={15} />
        </button>
      </div>

      {/* Split Layout: Item List + Inspector Preview */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'minmax(0, 1.06fr) minmax(0, 0.94fr)',
          gap: '12px',
          flex: 1,
          minHeight: 0
        }}
      >
        {/* Left: Clipboard History List */}
        <div
          style={{
            borderRadius: '14px',
            clipPath: 'inset(0 round 14px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            padding: '8px',
            overflowY: 'auto',
            display: 'flex',
            flexDirection: 'column',
            gap: '5px',
            minHeight: 0,
            boxSizing: 'border-box'
          }}
        >
          {filteredItems.length === 0 ? (
            <div
              style={{
                flex: 1,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                textAlign: 'center',
                padding: '20px 12px',
                gap: '8px',
                color: '#6E727A'
              }}
            >
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12px', fontWeight: 500, color: '#9BA0AA' }}>
                {!isMonitoring && allItems.length === 0
                  ? 'Clipboard capture is paused'
                  : activeChip === 'Images'
                  ? 'No copied images yet'
                  : search.trim()
                  ? 'No matching clipboard items'
                  : 'Clipboard history is empty'}
              </span>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', maxWidth: '240px', lineHeight: 1.45 }}>
                {!isMonitoring && allItems.length === 0
                  ? 'Resume capture to sync text, links, screenshots, images, and files from Windows.'
                  : activeChip === 'Images'
                  ? 'Capture a screenshot (Snipping Tool) or copy an image from Chrome/Brave to preview it here.'
                  : 'Copy text, code, links, screenshots, or files anywhere in Windows to capture them.'}
              </span>
              {!isMonitoring && allItems.length === 0 && (
                <button
                  type="button"
                  onClick={() => void toggleMonitoring()}
                  style={{
                    marginTop: '4px',
                    padding: '6px 12px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: 'var(--hitodama-accent, #D7B56D)',
                    color: '#141310',
                    fontFamily: 'var(--font-ui)',
                    fontSize: '11px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Resume Capture
                </button>
              )}
            </div>
          ) : (
            filteredItems.map((item) => {
              const isSelected = selectedItem?.id === item.id
              const isPinned = Boolean(item.pinned)
              const listThumb = item.thumbnailDataUrl || item.imageDataUrl

              return (
                <motion.div
                  key={item.id}
                  ref={(el) => {
                    if (el) itemRefs.current.set(item.id, el)
                    else itemRefs.current.delete(item.id)
                  }}
                  onClick={() => setSelectedId(item.id)}
                  onDoubleClick={() => void handleCopy(item)}
                  title={item.type === 'image' ? item.preview : item.text}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '9px 10px',
                    borderRadius: '10px',
                    cursor: 'pointer',
                    background: isSelected ? 'var(--surface-active-glass)' : 'transparent',
                    border: isSelected
                      ? '1px solid var(--surface-active-border)'
                      : '1px solid transparent',
                    transition: 'background 140ms ease, border-color 140ms ease',
                    flexShrink: 0
                  }}
                  whileHover={{
                    background: isSelected
                      ? 'var(--surface-active-glass-hover)'
                      : 'var(--surface-glass-subtle)'
                  }}
                  transition={{ duration: 0.14, ease: HITODAMA_EASING }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '9px', flex: 1, minWidth: 0 }}>
                    {item.type === 'image' && listThumb ? (
                      <img
                        src={listThumb}
                        alt={item.preview}
                        style={{
                          width: '26px',
                          height: '26px',
                          borderRadius: '5px',
                          objectFit: 'cover',
                          border: '1px solid var(--surface-glass-border)',
                          flexShrink: 0
                        }}
                      />
                    ) : (
                      getTypeIcon(item.type)
                    )}
                    <span
                      style={{
                        fontSize: '12px',
                        lineHeight: '16px',
                        color: 'var(--text-primary)',
                        fontWeight: isSelected ? 600 : 400,
                        fontFamily: item.type === 'code' ? 'var(--font-mono)' : 'var(--font-ui)',
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        wordBreak: 'break-word',
                        flex: 1,
                        minWidth: 0
                      }}
                    >
                      {item.preview}
                    </span>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    {isPinned && (
                      <Pin
                        size={11}
                        color="var(--hitodama-accent, #D7B56D)"
                        fill="var(--hitodama-accent, #D7B56D)"
                      />
                    )}
                    <span
                      className="tabular-nums font-mono"
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '10px',
                        color: isSelected ? '#C8CCD6' : '#7E828C',
                        whiteSpace: 'nowrap'
                      }}
                    >
                      {formatShortTime(item.timestamp)}
                    </span>
                  </div>
                </motion.div>
              )
            })
          )}
        </div>

        {/* Right: Rich Preview Panel & Actions */}
        <div
          style={{
            borderRadius: '14px',
            clipPath: 'inset(0 round 14px)',
            isolation: 'isolate',
            background: 'var(--surface-glass)',
            border: '1px solid var(--surface-glass-border)',
            boxShadow: 'var(--surface-glass-shadow)',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
            minHeight: 0,
            overflow: 'hidden',
            boxSizing: 'border-box'
          }}
        >
          {/* Preview Content Area */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              overflowY: 'auto',
              overflowX: 'hidden',
              paddingRight: '2px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: selectedItem?.type === 'image' ? 'center' : 'flex-start',
              alignItems: selectedItem?.type === 'image' ? 'center' : 'stretch'
            }}
          >
            {!selectedItem ? (
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12px', color: '#6E727A' }}>
                No item selected
              </span>
            ) : selectedItem.type === 'image' && resolvedFullPreview ? (
              <img
                src={resolvedFullPreview}
                alt={selectedItem.preview}
                style={{
                  maxWidth: '100%',
                  maxHeight: '100%',
                  borderRadius: '8px',
                  objectFit: 'contain',
                  border: '1px solid rgba(255, 255, 255, 0.08)'
                }}
              />
            ) : selectedItem.type === 'files' && selectedItem.files && selectedItem.files.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                {selectedItem.files.map((filePath) => (
                  <div
                    key={filePath}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '6px 8px',
                      borderRadius: '7px',
                      backgroundColor: 'rgba(255, 255, 255, 0.03)',
                      border: '1px solid rgba(255, 255, 255, 0.05)'
                    }}
                  >
                    <FolderOpen size={13} color="#FBBF24" style={{ flexShrink: 0 }} />
                    <span
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: '11px',
                        color: 'var(--text-primary)',
                        wordBreak: 'break-all',
                        userSelect: 'text'
                      }}
                    >
                      {filePath}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div
                style={{
                  fontFamily:
                    selectedItem.type === 'code' || selectedItem.type === 'url'
                      ? 'var(--font-mono)'
                      : 'var(--font-ui)',
                  fontSize: selectedItem.type === 'code' ? '11.5px' : '12px',
                  lineHeight: 1.55,
                  color: selectedItem.type === 'url' ? '#3B82F6' : 'var(--text-primary)',
                  textDecoration: selectedItem.type === 'url' ? 'underline' : 'none',
                  whiteSpace: 'pre-wrap',
                  wordBreak: selectedItem.type === 'url' ? 'break-all' : 'break-word',
                  userSelect: 'text'
                }}
              >
                {textBody}
              </div>
            )}
          </div>

          {/* Divider */}
          <div style={{ width: '100%', height: '1px', backgroundColor: 'var(--divider-subtle)', flexShrink: 0 }} />

          {/* Metadata Table */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '11px', flexShrink: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontFamily: 'var(--font-ui)', color: 'var(--text-secondary)', fontWeight: 500 }}>Type</span>
              <span style={{ fontFamily: 'var(--font-ui)', color: 'var(--text-primary)', fontWeight: 600 }}>
                {formatTypeLabel(selectedItem)}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontFamily: 'var(--font-ui)', color: 'var(--text-secondary)', fontWeight: 500 }}>Size</span>
              <span
                className="tabular-nums font-mono"
                style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-primary)', textAlign: 'right' }}
              >
                {!selectedItem
                  ? '—'
                  : selectedItem.type === 'image'
                  ? `${selectedItem.imageWidth ?? '--'} × ${selectedItem.imageHeight ?? '--'} px · ${formatByteSize(
                      selectedItem.imageBytes
                    )}`
                  : selectedItem.type === 'files'
                  ? `${selectedItem.fileCount ?? selectedItem.files?.length ?? 0} file${
                      (selectedItem.fileCount ?? selectedItem.files?.length ?? 0) === 1 ? '' : 's'
                    } · ${formatByteSize(selectedItem.totalBytes)}`
                  : `${charCount} chars · ${wordCount} word${wordCount === 1 ? '' : 's'} · ${lineCount} line${
                      lineCount === 1 ? '' : 's'
                    }`}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontFamily: 'var(--font-ui)', color: 'var(--text-secondary)', fontWeight: 500 }}>Copied</span>
              <span
                className="tabular-nums font-mono"
                style={{ fontFamily: 'var(--font-mono)', color: 'var(--text-primary)', textAlign: 'right' }}
              >
                {selectedItem ? formatTimestamp(selectedItem.timestamp) : '—'}
              </span>
            </div>
          </div>

          {/* Primary Copy & Secondary Pin/Remove Actions */}
          {selectedItem && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => void handleCopy(selectedItem)}
                style={{
                  flex: 1,
                  height: '32px',
                  borderRadius: '9px',
                  background: 'var(--surface-active-glass)',
                  border: '1px solid var(--surface-active-border)',
                  boxShadow: 'var(--surface-active-shadow)',
                  color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))',
                  fontFamily: 'var(--font-ui)',
                  fontSize: '11.5px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                {copiedId === selectedItem.id ? <Check size={14} /> : null}
                <span>{copiedId === selectedItem.id ? 'Copied' : 'Copy to Clipboard'}</span>
              </button>

              <button
                type="button"
                aria-label={selectedIsPinned ? 'Unpin item' : 'Pin item'}
                title={selectedIsPinned ? 'Unpin item (Ctrl+P)' : 'Pin item (Ctrl+P)'}
                onClick={(e) => void togglePin(selectedItem.id, e)}
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '9px',
                  background: selectedIsPinned
                    ? 'var(--surface-active-glass)'
                    : 'var(--control-chip-bg)',
                  border: selectedIsPinned
                    ? '1px solid var(--surface-active-border)'
                    : '1px solid var(--surface-glass-border)',
                  color: selectedIsPinned ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))' : 'var(--text-secondary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <Pin size={13} fill={selectedIsPinned ? 'currentColor' : 'none'} />
              </button>

              <button
                type="button"
                aria-label="Remove item"
                title="Remove item (Del)"
                onClick={(e) => void handleDelete(selectedItem.id, e)}
                style={{
                  width: '32px',
                  height: '32px',
                  borderRadius: '9px',
                  backgroundColor: 'var(--control-chip-bg)',
                  border: '1px solid var(--surface-glass-border)',
                  color: 'var(--text-secondary)',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Keyboard Shortcuts Legend Bar */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          fontFamily: 'var(--font-ui)',
          fontSize: '11px',
          color: '#8E919A',
          padding: '2px 4px',
          flexShrink: 0
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
          <span>
            <kbd style={{ backgroundColor: 'var(--control-chip-bg)', border: '1px solid var(--surface-glass-border)', color: 'var(--text-primary)', padding: '1px 5px', borderRadius: '4px', marginRight: '4px', fontFamily: 'var(--font-mono)', fontSize: '10px' }}>↵</kbd>
            Copy
          </span>
          <span>
            <kbd style={{ backgroundColor: 'var(--control-chip-bg)', border: '1px solid var(--surface-glass-border)', color: 'var(--text-primary)', padding: '1px 5px', borderRadius: '4px', marginRight: '4px', fontFamily: 'var(--font-mono)', fontSize: '10px' }}>Ctrl+C</kbd>
            Copy
          </span>
          <span>
            <kbd style={{ backgroundColor: 'var(--control-chip-bg)', border: '1px solid var(--surface-glass-border)', color: 'var(--text-primary)', padding: '1px 5px', borderRadius: '4px', marginRight: '4px', fontFamily: 'var(--font-mono)', fontSize: '10px' }}>Ctrl+P</kbd>
            Pin
          </span>
          <span>
            <kbd style={{ backgroundColor: 'var(--control-chip-bg)', border: '1px solid var(--surface-glass-border)', color: 'var(--text-primary)', padding: '1px 5px', borderRadius: '4px', marginRight: '4px', fontFamily: 'var(--font-mono)', fontSize: '10px' }}>Del</kbd>
            Remove
          </span>
        </div>
        <span style={{ color: '#7E828C', whiteSpace: 'nowrap', flexShrink: 0 }}>
          ↑↓ Move · Tab Filter
        </span>
      </div>
    </div>
  )
}

export default ClipboardWidget
