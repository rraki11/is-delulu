import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import {
  Folder,
  Check,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Image as ImageIcon,
  AlertCircle,
  RefreshCw,
  Monitor
} from 'lucide-react'
import { DesktopWallpaperState, WallpaperItem, HITODAMA_EASING } from '../../shared'

function normalizeFsPath(p?: string | null): string {
  return (p || '').trim().replace(/\//g, '\\').toLowerCase()
}

function getFolderLeafName(folderPath: string | null): string {
  if (!folderPath) return 'No folder'
  const cleaned = folderPath.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[\\/]/)
  return parts[parts.length - 1] || cleaned
}

interface WallpaperCardProps {
  wall: WallpaperItem
  offset: number
  index: number
  isCenter: boolean
  isApplied: boolean
  isExternalApplied?: boolean
  isApplying: boolean
  onSelect: () => void
}

const FALLBACK_GRADIENTS = [
  'linear-gradient(135deg, #1A2230, #243447)',
  'linear-gradient(135deg, #1F242D, #2E3440)',
  'linear-gradient(135deg, #1B2A26, #28423A)',
  'linear-gradient(135deg, #24212E, #38324A)'
]

const WallpaperCard: React.FC<WallpaperCardProps> = React.memo(
  ({ wall, offset, index, isCenter, isApplied, isExternalApplied, isApplying, onSelect }) => {
    const [imageLoaded, setImageLoaded] = useState(false)
    const [imageError, setImageError] = useState(false)

    // Reset load status cleanly whenever the file path changes
    useEffect(() => {
      setImageLoaded(false)
      setImageError(false)
    }, [wall.filePath])

    const absOffset = Math.abs(offset)
    const norm = Math.min(absOffset, 1)
    const d = norm * norm * (3 - 2 * norm)

    // Balanced 16:9 center card with clean neighboring side slices
    const cardWidth = Math.round(332 - 266 * d)
    const cardHeight = Math.round(187 - 15 * d)
    const p = 213 * d + 78 * Math.max(0, absOffset - 1)
    const posX = offset < 0 ? -p : p
    const opacity = Math.max(0.14, 1 - 0.22 * norm - 0.11 * Math.max(0, absOffset - 1))
    const zIndex = 20 - Math.round(2 * absOffset)

    const fallbackBg = FALLBACK_GRADIENTS[Math.abs(index) % FALLBACK_GRADIENTS.length]

    const imageSrc = useMemo(() => {
      if (!wall.filePath) return ''
      return `wallpaper-thumb://thumb?file=${encodeURIComponent(wall.filePath)}&v=${wall.modifiedTime || 0}`
    }, [wall.filePath, wall.modifiedTime])

    return (
      <motion.div
        onClick={onSelect}
        style={{
          position: 'absolute',
          width: `${cardWidth}px`,
          height: `${cardHeight}px`,
          x: posX,
          zIndex,
          opacity,
          cursor: 'pointer',
          borderRadius: '12px',
          overflow: 'hidden',
          boxShadow: isCenter
            ? isApplied
              ? '0 14px 36px rgba(0, 0, 0, 0.72), 0 0 22px var(--accent-glow, rgba(52, 211, 153, 0.22))'
              : '0 14px 34px rgba(0, 0, 0, 0.7)'
            : '0 4px 14px rgba(0, 0, 0, 0.4)',
          border: isCenter
            ? isApplied
              ? '2px solid var(--hitodama-accent, #D7B56D)'
              : '1.5px solid rgba(255, 255, 255, 0.3)'
            : isApplied
            ? '1.5px solid var(--border-active, rgba(215, 181, 109, 0.5))'
            : '1px solid rgba(255, 255, 255, 0.08)',
          transformOrigin: 'center center'
        }}
        animate={{
          width: cardWidth,
          height: cardHeight,
          x: posX,
          opacity,
          zIndex
        }}
        whileHover={
          !isCenter
            ? { opacity: Math.min(1, opacity + 0.18) }
            : undefined
        }
        transition={{ duration: 0.24, ease: HITODAMA_EASING }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            backgroundColor: '#141619',
            backgroundImage: fallbackBg,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {imageSrc && !imageError ? (
            <img
              src={imageSrc}
              alt={wall.name || wall.fileName}
              loading="lazy"
              decoding="async"
              draggable={false}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                opacity: imageLoaded ? 1 : 0,
                transition: 'opacity 0.18s ease',
                display: 'block'
              }}
              onLoad={() => setImageLoaded(true)}
              onError={() => setImageError(true)}
            />
          ) : null}

          {/* Subtle vignette gradient for badge legibility on bright wallpapers */}
          {isCenter && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                background:
                  'linear-gradient(180deg, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0) 35%, rgba(0,0,0,0.28) 100%)',
                pointerEvents: 'none'
              }}
            />
          )}

          {!imageLoaded && !imageError && wall.filePath && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: 'rgba(20, 22, 26, 0.6)'
              }}
            >
              <motion.span
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8E919A' }}
                animate={{ rotate: 360 }}
                transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
              >
                <Loader2 size={18} />
              </motion.span>
            </div>
          )}

          {(imageError || !wall.filePath) && (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '4px',
                padding: '8px',
                textAlign: 'center'
              }}
            >
              <ImageIcon size={20} style={{ color: '#A0A3AD', opacity: 0.75 }} />
              <span
                style={{
                  fontFamily: 'var(--font-ui)',
                  fontSize: '11px',
                  fontWeight: 600,
                  color: '#D8DAE0',
                  maxWidth: '90%',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap'
                }}
              >
                {imageError ? 'File missing or unreadable' : wall.name || wall.fileName}
              </span>
            </div>
          )}

          {/* Authoritative "Currently applied" indicator pill */}
          {isApplied && isCenter && !isApplying && (
            <div
              style={{
                position: 'absolute',
                top: '8px',
                right: '8px',
                backgroundColor: 'rgba(14, 16, 20, 0.88)',
                border: '1px solid var(--surface-active-border, var(--hitodama-accent, #D7B56D))',
                borderRadius: '9999px',
                padding: '3px 9px',
                display: 'flex',
                alignItems: 'center',
                gap: '5px',
                color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))',
                fontFamily: 'var(--font-ui)',
                fontSize: '10px',
                fontWeight: 600,
                zIndex: 10,
                boxShadow: '0 2px 8px rgba(0, 0, 0, 0.45)'
              }}
            >
              <Check size={10} />
              <span>{isExternalApplied ? 'Currently applied · Outside folder' : 'Currently applied'}</span>
            </div>
          )}

          {/* Small subtle check dot on applied side slices so user spots where it sits */}
          {isApplied && !isCenter && (
            <div
              title="Currently applied desktop wallpaper"
              style={{
                position: 'absolute',
                top: '6px',
                left: '50%',
                transform: 'translateX(-50%)',
                width: '16px',
                height: '16px',
                borderRadius: '9999px',
                backgroundColor: 'rgba(14, 16, 20, 0.85)',
                border: '1px solid var(--hitodama-accent, #D7B56D)',
                color: 'var(--hitodama-accent, #D7B56D)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 10
              }}
            >
              <Check size={9} />
            </div>
          )}

          {isApplying && isCenter && (
            <div
              style={{
                position: 'absolute',
                inset: 0,
                backgroundColor: 'rgba(0, 0, 0, 0.65)',
                backdropFilter: 'blur(3px)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                color: 'var(--hitodama-accent, #D7B56D)',
                zIndex: 10
              }}
            >
              <motion.span
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                animate={{ rotate: 360 }}
                transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
              >
                <Loader2 size={22} />
              </motion.span>
              <span style={{ fontFamily: 'var(--font-ui)', fontSize: '11px', fontWeight: 600, color: '#FFFFFF' }}>
                Applying to desktop…
              </span>
            </div>
          )}
        </div>
      </motion.div>
    )
  }
)

type FeedbackStatus = 'idle' | 'applying' | 'success' | 'error'

interface FeedbackState {
  status: FeedbackStatus
  message?: string
  targetPath?: string
}

export const WallpaperWidget: React.FC = () => {
  const [wallpapers, setWallpapers] = useState<WallpaperItem[]>([])
  const [activeCenter, setActiveCenter] = useState(0)
  const [appliedWallpaperPath, setAppliedWallpaperPath] = useState<string | null>(null)
  const [externalAppliedItem, setExternalAppliedItem] = useState<WallpaperItem | null>(null)
  const [isViewingExternal, setIsViewingExternal] = useState(false)
  const [wallpaperUnavailable, setWallpaperUnavailable] = useState(false)
  const [feedback, setFeedback] = useState<FeedbackState>({ status: 'idle' })
  const [activeFolderFilter, setActiveFolderFilter] = useState<'recent' | 'custom'>('recent')
  const [loading, setLoading] = useState(true)
  const [folderPath, setFolderPath] = useState<string | null>(null)
  const [folderError, setFolderError] = useState<string | null>(null)
  const [metaCache, setMetaCache] = useState<
    Record<string, { width?: number; height?: number; aspectRatio?: string; exists: boolean }>
  >({})

  const isMountedRef = useRef(true)
  const isApplyingRef = useRef(false)
  const hasInitializedCenterRef = useRef(false)
  const wallpapersRef = useRef<WallpaperItem[]>([])
  const activeCenterRef = useRef(0)
  const appliedWallpaperPathRef = useRef<string | null>(null)
  const externalAppliedItemRef = useRef<WallpaperItem | null>(null)
  const loadRequestIdRef = useRef(0)
  const feedbackTimerRef = useRef<NodeJS.Timeout | null>(null)
  const pointerUpTimerRef = useRef<NodeJS.Timeout | null>(null)
  const isDraggingRef = useRef(false)
  const [isDraggingState, setIsDraggingState] = useState(false)
  const hasDraggedRef = useRef(false)
  const dragStartXRef = useRef(0)
  const wheelAccumulatorRef = useRef(0)
  const lastWheelTimeRef = useRef(0)
  const lastWheelStepTimeRef = useRef(0)

  wallpapersRef.current = wallpapers
  activeCenterRef.current = activeCenter
  appliedWallpaperPathRef.current = appliedWallpaperPath
  externalAppliedItemRef.current = externalAppliedItem

  // Updates ONLY applied desktop wallpaper badges/metadata without altering the user's carousel index
  const updateAppliedStateOnly = useCallback(
    (images: WallpaperItem[], desktopState: DesktopWallpaperState | null) => {
      const desktopNorm = normalizeFsPath(desktopState?.filePath)
      setAppliedWallpaperPath(desktopState?.filePath || null)
      setWallpaperUnavailable(!desktopState?.filePath)

      if (!desktopNorm) {
        setExternalAppliedItem(null)
        return
      }

      const appliedIdx = images.findIndex((w) => normalizeFsPath(w.filePath) === desktopNorm)
      if (appliedIdx >= 0) {
        setExternalAppliedItem(null)
      } else {
        setExternalAppliedItem(desktopState?.item || null)
      }
    },
    []
  )

  // Centers carousel explicitly (used ONLY once on initial open, on new folder pick, or "Go to current wallpaper")
  const centerOnDesktopWallpaper = useCallback(
    (images: WallpaperItem[], desktopState: DesktopWallpaperState | null) => {
      const desktopNorm = normalizeFsPath(desktopState?.filePath)
      setAppliedWallpaperPath(desktopState?.filePath || null)
      setWallpaperUnavailable(!desktopState?.filePath)

      if (!desktopNorm) {
        setExternalAppliedItem(null)
        setIsViewingExternal(false)
        setActiveCenter(0)
        return
      }

      const appliedIdx = images.findIndex((w) => normalizeFsPath(w.filePath) === desktopNorm)
      if (appliedIdx >= 0) {
        setExternalAppliedItem(null)
        setIsViewingExternal(false)
        setActiveCenter(appliedIdx)
      } else {
        setExternalAppliedItem(desktopState?.item || null)
        setIsViewingExternal(Boolean(desktopState?.item))
        setActiveCenter(0)
      }
    },
    []
  )

  const goToCurrentWallpaper = useCallback(() => {
    const desktopNorm = normalizeFsPath(appliedWallpaperPathRef.current)
    const gallery = wallpapersRef.current
    if (!desktopNorm) return

    const idx = gallery.findIndex((w) => normalizeFsPath(w.filePath) === desktopNorm)
    if (idx >= 0) {
      setIsViewingExternal(false)
      setActiveCenter(idx)
    } else if (externalAppliedItemRef.current) {
      setIsViewingExternal(true)
    }
  }, [])

  const resolveDesktopState = useCallback(async (): Promise<DesktopWallpaperState | null> => {
    if (window.isDelulu?.getDesktopWallpaperState) {
      return window.isDelulu.getDesktopWallpaperState()
    }
    if (window.isDelulu?.getCurrentDesktopWallpaper) {
      const p = await window.isDelulu.getCurrentDesktopWallpaper()
      return { filePath: p, item: null, source: 'fallback' }
    }
    return null
  }, [])

  const loadWallpapers = useCallback(
    async (opts?: { preserveSelection?: boolean; forceRecenter?: boolean; targetFolder?: string }): Promise<void> => {
      const reqId = ++loadRequestIdRef.current
      const prevGallery = wallpapersRef.current
      const prevCenterIdx = activeCenterRef.current
      const currentSelectedPath = opts?.preserveSelection
        ? prevGallery[prevCenterIdx]?.filePath || null
        : null

      try {
        setLoading(true)
        setFolderError(null)

        const [imagesRes, desktopState] = await Promise.all([
          window.isDelulu?.getWallpaperImages
            ? window.isDelulu.getWallpaperImages(opts?.targetFolder)
            : Promise.resolve({ success: false, folderPath: null, images: [], error: undefined }),
          resolveDesktopState()
        ])

        if (!isMountedRef.current || reqId !== loadRequestIdRef.current) return

        const images = imagesRes?.images || []
        wallpapersRef.current = images
        setWallpapers(images)
        setFolderPath(imagesRes?.folderPath ?? null)
        setFolderError(imagesRes && !imagesRes.success ? imagesRes.error || 'Folder inaccessible' : null)

        const shouldCenterNow = opts?.forceRecenter || !hasInitializedCenterRef.current
        if (shouldCenterNow && !opts?.preserveSelection) {
          hasInitializedCenterRef.current = true
          centerOnDesktopWallpaper(images, desktopState)
        } else {
          updateAppliedStateOnly(images, desktopState)
          if (currentSelectedPath) {
            const keepIdx = images.findIndex(
              (w) => normalizeFsPath(w.filePath) === normalizeFsPath(currentSelectedPath)
            )
            if (keepIdx >= 0) {
              setActiveCenter(keepIdx)
            } else if (images.length > 0) {
              setActiveCenter(Math.min(prevCenterIdx, images.length - 1))
            } else {
              setActiveCenter(0)
            }
          } else if (prevCenterIdx >= images.length && images.length > 0) {
            setActiveCenter(images.length - 1)
          }
        }
      } catch (err) {
        if (isMountedRef.current && reqId === loadRequestIdRef.current) {
          console.error('[WallpaperWidget] Error loading wallpapers:', err)
          setFolderError('Unable to scan wallpaper folder')
        }
      } finally {
        if (isMountedRef.current && reqId === loadRequestIdRef.current) {
          setLoading(false)
        }
      }
    },
    [resolveDesktopState, centerOnDesktopWallpaper, updateAppliedStateOnly]
  )

  // One-time initial load & centering on section mount; background listeners NEVER hijack user scroll position
  useEffect(() => {
    isMountedRef.current = true
    hasInitializedCenterRef.current = false
    void loadWallpapers({ forceRecenter: true })

    const unsubDesktop = window.isDelulu?.onDesktopWallpaperChanged?.((desktopState) => {
      if (!isMountedRef.current) return
      // External desktop change: update applied badge & state only; preserve carousel position
      updateAppliedStateOnly(wallpapersRef.current, desktopState)
    })

    const unsubFolder = window.isDelulu?.onWallpaperFolderChanged?.(() => {
      if (!isMountedRef.current) return
      void loadWallpapers({ preserveSelection: true })
    })

    return () => {
      isMountedRef.current = false
      unsubDesktop?.()
      unsubFolder?.()
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)
      if (pointerUpTimerRef.current) clearTimeout(pointerUpTimerRef.current)
    }
    // Intentionally mounted once per Wallpaper section open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSelectFolder = async (): Promise<void> => {
    const reqId = ++loadRequestIdRef.current
    try {
      if (!window.isDelulu?.selectWallpaperFolder) return
      setLoading(true)
      const [res, desktopState] = await Promise.all([
        window.isDelulu.selectWallpaperFolder(),
        resolveDesktopState()
      ])
      if (!isMountedRef.current || reqId !== loadRequestIdRef.current) return
      if (!res.canceled) {
        if (res.error) {
          setFolderError(res.error)
        } else {
          const nextImages = res.images || []
          wallpapersRef.current = nextImages
          setWallpapers(nextImages)
          setFolderPath(res.folderPath || null)
          setFolderError(null)
          setActiveFolderFilter('custom')
          hasInitializedCenterRef.current = true
          centerOnDesktopWallpaper(nextImages, desktopState)
        }
      }
    } catch (err) {
      if (isMountedRef.current && reqId === loadRequestIdRef.current) {
        console.warn('[WallpaperWidget] Failed to select wallpaper folder:', err)
        setFolderError('Failed to open folder picker')
      }
    } finally {
      if (isMountedRef.current && reqId === loadRequestIdRef.current) {
        setLoading(false)
      }
    }
  }

  // Apply selected wallpaper only when user activates "Set as Desktop" or presses Enter
  const handleApplyWallpaper = useCallback(async (item: WallpaperItem): Promise<void> => {
    if (!item || !item.filePath) return
    if (isApplyingRef.current) return
    isApplyingRef.current = true

    if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current)

    setFeedback({
      status: 'applying',
      targetPath: item.filePath,
      message: 'Applying wallpaper…'
    })

    try {
      if (window.isDelulu?.applyDesktopWallpaper) {
        const result = await window.isDelulu.applyDesktopWallpaper(item.filePath)
        if (!isMountedRef.current) return

        if (result && result.success) {
          setAppliedWallpaperPath(item.filePath)
          setWallpaperUnavailable(false)

          // Move newly applied wallpaper to center without reordering gallery items
          const idx = wallpapers.findIndex(
            (w) => normalizeFsPath(w.filePath) === normalizeFsPath(item.filePath)
          )
          if (idx >= 0) {
            setIsViewingExternal(false)
            setExternalAppliedItem(null)
            setActiveCenter(idx)
          }

          setFeedback({
            status: 'success',
            targetPath: item.filePath,
            message: 'Desktop wallpaper updated'
          })

          feedbackTimerRef.current = setTimeout(() => {
            setFeedback((prev) => (prev.status === 'success' ? { status: 'idle' } : prev))
          }, 2600)
        } else {
          setFeedback({
            status: 'error',
            targetPath: item.filePath,
            message: result?.message || 'Failed to apply wallpaper'
          })
        }
      }
    } catch (err) {
      console.error('[WallpaperWidget] Error applying desktop wallpaper:', err)
      if (isMountedRef.current) {
        setFeedback({
          status: 'error',
          targetPath: item.filePath,
          message: 'Unexpected error while applying wallpaper'
        })
      }
    } finally {
      isApplyingRef.current = false
    }
  }, [wallpapers])

  const count = wallpapers.length

  const activeWall: WallpaperItem | undefined = useMemo(() => {
    if (isViewingExternal && externalAppliedItem) return externalAppliedItem
    return wallpapers[activeCenter]
  }, [isViewingExternal, externalAppliedItem, wallpapers, activeCenter])

  // Lazily fetch resolution & aspect ratio only for the centered preview (zero upfront decode overhead)
  useEffect(() => {
    const filePath = activeWall?.filePath
    if (!filePath || !window.isDelulu?.getWallpaperImageMeta) return
    if (activeWall.width && activeWall.height) return
    const key = `${filePath}:${activeWall.modifiedTime || 0}`
    if (metaCache[key]) return

    let cancelled = false
    window.isDelulu
      .getWallpaperImageMeta(filePath)
      .then((meta) => {
        if (!cancelled && isMountedRef.current) {
          setMetaCache((prev) => ({ ...prev, [key]: meta }))
        }
      })
      .catch(() => {})

    return () => {
      cancelled = true
    }
  }, [activeWall, metaCache])

  const handleStep = useCallback(
    (direction: 1 | -1) => {
      if (count === 0) return
      if (isViewingExternal) {
        setIsViewingExternal(false)
        setActiveCenter(direction > 0 ? 0 : count - 1)
        return
      }
      setActiveCenter((prev) => {
        const next = prev + direction
        if (next < 0) return count - 1
        if (next >= count) return 0
        return next
      })
    },
    [count, isViewingExternal]
  )

  // Clicking any non-centered card selects & centers it for preview without applying immediately
  const handleCardClick = (index: number, offset: number): void => {
    if (hasDraggedRef.current) return
    if (offset !== 0) {
      setIsViewingExternal(false)
      setActiveCenter(index)
      setFeedback((prev) => (prev.status === 'error' ? { status: 'idle' } : prev))
    }
  }

  const handleWheel = (e: React.WheelEvent): void => {
    e.stopPropagation()
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
    if (Math.abs(delta) < 1) return

    const now = Date.now()
    // Reset stale remainder between separate scroll gestures so lifting fingers never triggers a step
    if (now - lastWheelTimeRef.current > 150) {
      wheelAccumulatorRef.current = 0
    }
    lastWheelTimeRef.current = now
    wheelAccumulatorRef.current += delta

    if (Math.abs(wheelAccumulatorRef.current) >= 40 && now - lastWheelStepTimeRef.current >= 45) {
      const step = wheelAccumulatorRef.current > 0 ? 1 : -1
      wheelAccumulatorRef.current = 0
      lastWheelStepTimeRef.current = now
      handleStep(step)
    }
  }

  const handlePointerDown = (e: React.PointerEvent): void => {
    isDraggingRef.current = true
    setIsDraggingState(true)
    hasDraggedRef.current = false
    dragStartXRef.current = e.clientX
  }

  const handlePointerMove = (e: React.PointerEvent): void => {
    if (!isDraggingRef.current) return
    const deltaX = e.clientX - dragStartXRef.current
    if (Math.abs(deltaX) > 8) {
      hasDraggedRef.current = true
    }
    if (Math.abs(deltaX) > 40) {
      handleStep(deltaX > 0 ? -1 : 1)
      dragStartXRef.current = e.clientX
    }
  }

  const handlePointerUp = (): void => {
    isDraggingRef.current = false
    setIsDraggingState(false)
    if (pointerUpTimerRef.current) clearTimeout(pointerUpTimerRef.current)
    pointerUpTimerRef.current = setTimeout(() => {
      pointerUpTimerRef.current = null
      hasDraggedRef.current = false
    }, 60)
  }

  // Global keyboard arrow navigation while Wallpaper section is active; Enter applies previewed wallpaper
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault()
        handleStep(-1)
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        handleStep(1)
      } else if (e.key === 'Enter' && activeWall) {
        const isAlreadyApplied =
          normalizeFsPath(activeWall.filePath) === normalizeFsPath(appliedWallpaperPath)
        if (!isAlreadyApplied) {
          e.preventDefault()
          void handleApplyWallpaper(activeWall)
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleStep, activeWall, appliedWallpaperPath, handleApplyWallpaper])

  const handleScrubberClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    if (count === 0) return
    const rect = e.currentTarget.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const percent = Math.max(0, Math.min(1, clickX / rect.width))
    const targetIndex = Math.min(count - 1, Math.floor(percent * count))
    setIsViewingExternal(false)
    setActiveCenter(targetIndex)
  }

  // Virtualized window: max ±5 side cards rendered even when folder contains thousands of images
  const visibleCards = useMemo(() => {
    const cards: { wall: WallpaperItem; offset: number; index: number; external?: boolean }[] = []

    if (isViewingExternal && externalAppliedItem) {
      cards.push({ wall: externalAppliedItem, offset: 0, index: -1, external: true })
      if (count > 0) {
        const sideRange = Math.min(5, Math.floor(count / 2))
        for (let offset = 1; offset <= sideRange; offset++) {
          const rightIdx = (offset - 1) % count
          cards.push({ wall: wallpapers[rightIdx], offset, index: rightIdx })
          const leftIdx = (count - offset + count) % count
          if (leftIdx !== rightIdx || count > sideRange * 2) {
            cards.push({ wall: wallpapers[leftIdx], offset: -offset, index: leftIdx })
          }
        }
      }
      cards.sort((a, b) => a.offset - b.offset)
      return cards
    }

    if (count === 0) return cards
    const range = Math.min(5, Math.floor((count - 1) / 2))
    for (let offset = -range; offset <= range; offset++) {
      let index = (activeCenter + offset) % count
      if (index < 0) index += count
      const wall = wallpapers[index]
      if (wall) {
        cards.push({ wall, offset, index })
      }
    }
    return cards
  }, [isViewingExternal, externalAppliedItem, count, wallpapers, activeCenter])

  const activeMeta = useMemo(() => {
    if (!activeWall) return null
    if (activeWall.width && activeWall.height) {
      return {
        width: activeWall.width,
        height: activeWall.height,
        aspectRatio: activeWall.aspectRatio,
        exists: true
      }
    }
    const key = `${activeWall.filePath}:${activeWall.modifiedTime || 0}`
    return metaCache[key] || null
  }, [activeWall, metaCache])

  const isActiveWallApplied =
    Boolean(activeWall?.filePath) &&
    normalizeFsPath(activeWall?.filePath) === normalizeFsPath(appliedWallpaperPath)

  const appliedNorm = normalizeFsPath(appliedWallpaperPath)
  const folderDisplayName = getFolderLeafName(folderPath)

  return (
    <div
      role="region"
      aria-label="Wallpaper Carousel"
      tabIndex={0}
      style={{
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
        maxWidth: '1000px',
        margin: '0 auto',
        padding: '0 8px',
        boxSizing: 'border-box',
        outline: 'none',
        userSelect: 'none'
      }}
    >
      {/* ── Top Header Controls ──────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '6px',
          height: '28px',
          gap: '10px'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          <button
            type="button"
            onClick={() => {
              setActiveFolderFilter('recent')
              void loadWallpapers({ forceRecenter: true })
            }}
            style={{
              padding: '3px 12px',
              borderRadius: '9999px',
              border:
                activeFolderFilter === 'recent'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              cursor: 'pointer',
              fontFamily: 'var(--font-ui)',
              fontSize: '11px',
              fontWeight: 600,
              background:
                activeFolderFilter === 'recent'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              color:
                activeFolderFilter === 'recent'
                  ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))'
                  : 'var(--text-secondary)',
              transition: 'background 160ms ease, border-color 160ms ease, color 160ms ease',
              flexShrink: 0
            }}
          >
            Recent
          </button>
          <button
            type="button"
            onClick={() => void handleSelectFolder()}
            style={{
              padding: '3px 12px',
              borderRadius: '9999px',
              border:
                activeFolderFilter === 'custom'
                  ? '1px solid var(--surface-active-border)'
                  : '1px solid var(--surface-glass-border)',
              cursor: 'pointer',
              fontFamily: 'var(--font-ui)',
              fontSize: '11px',
              fontWeight: 600,
              background:
                activeFolderFilter === 'custom'
                  ? 'var(--surface-active-glass)'
                  : 'var(--control-chip-bg)',
              color:
                activeFolderFilter === 'custom'
                  ? 'var(--text-accent, var(--hitodama-accent, #D7B56D))'
                  : 'var(--text-secondary)',
              transition: 'background 160ms ease, border-color 160ms ease, color 160ms ease',
              flexShrink: 0
            }}
          >
            My folder
          </button>

          <span
            title={folderPath || undefined}
            style={{
              fontFamily: 'var(--font-ui)',
              fontSize: '11px',
              color: 'var(--text-secondary)',
              fontWeight: 500,
              marginLeft: '4px',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}
          >
            {folderPath ? `${folderDisplayName} · ${count} picture${count === 1 ? '' : 's'}` : `${count} pictures`}
          </span>

          {appliedWallpaperPath && !isActiveWallApplied && (
            <button
              type="button"
              onClick={goToCurrentWallpaper}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '4px',
                padding: '2px 9px',
                borderRadius: '9999px',
                border: '1px solid var(--surface-active-border)',
                background: 'var(--surface-active-glass)',
                color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))',
                fontFamily: 'var(--font-ui)',
                fontSize: '10px',
                fontWeight: 600,
                cursor: 'pointer',
                flexShrink: 0
              }}
              title="Jump back to currently applied desktop wallpaper"
            >
              <Monitor size={10} />
              <span>Go to current wallpaper</span>
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
          <button
            type="button"
            aria-label="Refresh wallpaper gallery"
            title="Refresh folder & desktop wallpaper state"
            onClick={() => void loadWallpapers({ preserveSelection: true })}
            style={{
              background: 'none',
              border: 'none',
              color: loading ? 'var(--hitodama-accent, #D7B56D)' : '#8E919A',
              cursor: loading ? 'wait' : 'pointer',
              padding: '4px',
              display: 'flex',
              alignItems: 'center',
              borderRadius: '6px'
            }}
          >
            <motion.span
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              animate={{ rotate: loading ? 360 : 0 }}
              transition={
                loading
                  ? { repeat: Infinity, duration: 0.9, ease: 'linear' }
                  : { duration: 0.15 }
              }
            >
              <RefreshCw size={14} />
            </motion.span>
          </button>

          <button
            type="button"
            aria-label="Select Wallpaper Folder"
            onClick={() => void handleSelectFolder()}
            style={{
              background: 'none',
              border: 'none',
              color: '#8E919A',
              cursor: 'pointer',
              padding: '4px',
              display: 'flex',
              alignItems: 'center',
              borderRadius: '6px',
              transition: 'color 140ms ease'
            }}
            title={folderPath ? `Current folder: ${folderPath}` : 'Select Wallpaper Folder'}
          >
            <Folder size={15} />
          </button>
        </div>
      </div>

      {/* ── 3D Perspective Carousel Track ────────────────────────────────── */}
      <div
        onWheel={handleWheel}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerLeave={handlePointerUp}
        style={{
          position: 'relative',
          width: '100%',
          height: '200px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          perspective: '1000px',
          overflow: 'visible',
          cursor: isDraggingState ? 'grabbing' : 'grab'
        }}
      >
        {visibleCards.length > 0 ? (
          <>
            <button
              type="button"
              aria-label="Previous Wallpaper"
              onClick={(e) => {
                e.stopPropagation()
                handleStep(-1)
              }}
              style={{
                position: 'absolute',
                left: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                zIndex: 30,
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                backgroundColor: 'rgba(18, 20, 24, 0.84)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.45)',
                color: '#F4F5F7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'background-color 150ms ease, transform 150ms ease'
              }}
              title="Previous Wallpaper (←)"
            >
              <ChevronLeft size={16} />
            </button>

            <button
              type="button"
              aria-label="Next Wallpaper"
              onClick={(e) => {
                e.stopPropagation()
                handleStep(1)
              }}
              style={{
                position: 'absolute',
                right: '12px',
                top: '50%',
                transform: 'translateY(-50%)',
                zIndex: 30,
                width: '32px',
                height: '32px',
                borderRadius: '50%',
                backgroundColor: 'rgba(18, 20, 24, 0.84)',
                border: '1px solid rgba(255, 255, 255, 0.14)',
                boxShadow: '0 4px 12px rgba(0, 0, 0, 0.45)',
                color: '#F4F5F7',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                transition: 'background-color 150ms ease, transform 150ms ease'
              }}
              title="Next Wallpaper (→)"
            >
              <ChevronRight size={16} />
            </button>

            {visibleCards.map(({ wall, offset, index, external }) => (
              <WallpaperCard
                key={external ? `ext-${wall.filePath}` : wall.filePath || `${wall.id}-${index}`}
                wall={wall}
                offset={offset}
                index={index}
                isCenter={offset === 0}
                isApplied={
                  Boolean(wall.filePath) && normalizeFsPath(wall.filePath) === appliedNorm
                }
                isExternalApplied={external}
                isApplying={
                  feedback.status === 'applying' &&
                  normalizeFsPath(feedback.targetPath) === normalizeFsPath(wall.filePath)
                }
                onSelect={() => handleCardClick(index, offset)}
              />
            ))}
          </>
        ) : (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              textAlign: 'center',
              padding: '16px 24px',
              borderRadius: '14px',
              backgroundColor: 'rgba(22, 24, 28, 0.75)',
              border: '1px solid rgba(255, 255, 255, 0.08)'
            }}
          >
            <ImageIcon size={22} color="#8E919A" />
            <span style={{ fontFamily: 'var(--font-ui)', fontSize: '12.5px', fontWeight: 600, color: '#E4E6EB' }}>
              {loading
                ? 'Loading wallpaper collection…'
                : folderError
                ? folderError
                : folderPath
                ? 'No supported wallpapers found in this folder'
                : 'Choose a Windows wallpaper folder'}
            </span>
            {!loading && (
              <button
                type="button"
                onClick={() => void handleSelectFolder()}
                style={{
                  padding: '5px 12px',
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
                Choose Folder
              </button>
            )}
          </div>
        )}
      </div>

      {/* ── Bottom Controls, Metadata & Apply Action ─────────────────────── */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '7px',
          marginTop: '6px',
          width: '100%'
        }}
      >
        {/* Interactive Scrubber Track & Position */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: '12px',
            width: '100%',
            maxWidth: '640px'
          }}
        >
          <div
            onClick={handleScrubberClick}
            style={{
              flex: 1,
              height: '4px',
              borderRadius: '2px',
              backgroundColor: 'var(--slider-track-bg)',
              position: 'relative',
              cursor: count > 0 ? 'pointer' : 'default',
              overflow: 'hidden'
            }}
            title="Click to jump across gallery"
          >
            <div
              style={{
                height: '100%',
                width: `${
                  isViewingExternal
                    ? 0
                    : count > 0
                    ? Math.round(((activeCenter + 1) / count) * 100)
                    : 0
                }%`,
                backgroundColor: 'var(--hitodama-accent, #D7B56D)',
                borderRadius: '2px',
                transition: 'width 140ms ease'
              }}
            />
          </div>

          <span
            className="tabular-nums font-mono"
            style={{
              fontFamily: 'var(--font-mono)',
              fontSize: '11px',
              color: '#8E919A',
              fontVariantNumeric: 'tabular-nums',
              fontWeight: 500,
              minWidth: '68px',
              textAlign: 'right'
            }}
          >
            {isViewingExternal
              ? 'Outside'
              : `${count > 0 ? activeCenter + 1 : 0} of ${count}`}
          </span>
        </div>

        {/* Selected File Info + Resolution/Aspect Ratio + Set as Desktop Action */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            width: '100%',
            maxWidth: '640px',
            height: '26px'
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0, flex: 1 }}>
            <span
              style={{
                fontFamily: 'var(--font-ui)',
                fontSize: '11.5px',
                color: 'var(--text-primary)',
                maxWidth: '280px',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                fontWeight: 500
              }}
              title={activeWall?.filePath || ''}
            >
              {activeWall?.fileName || activeWall?.name || (wallpaperUnavailable ? 'Desktop wallpaper unavailable' : 'No wallpaper selected')}
            </span>

            {activeMeta?.width && activeMeta?.height && (
              <span
                className="tabular-nums font-mono"
                style={{
                  fontFamily: 'var(--font-mono)',
                  fontSize: '10.5px',
                  color: 'var(--text-secondary)',
                  whiteSpace: 'nowrap',
                  flexShrink: 0
                }}
              >
                {activeMeta.width}×{activeMeta.height}
                {activeMeta.aspectRatio ? ` · ${activeMeta.aspectRatio}` : ''}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
            <AnimatePresence mode="wait">
              {feedback.status === 'applying' && (
                <motion.div
                  key="applying"
                  initial={{ opacity: 0, y: 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -2 }}
                  transition={{ duration: 0.14 }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    color: 'var(--hitodama-accent, #D7B56D)',
                    fontFamily: 'var(--font-ui)',
                    fontSize: '11px',
                    fontWeight: 600
                  }}
                >
                  <motion.span
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                    animate={{ rotate: 360 }}
                    transition={{ repeat: Infinity, duration: 0.9, ease: 'linear' }}
                  >
                    <Loader2 size={12} />
                  </motion.span>
                  <span>Applying…</span>
                </motion.div>
              )}

              {feedback.status === 'success' && (
                <motion.div
                  key="success"
                  initial={{ opacity: 0, y: 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -2 }}
                  transition={{ duration: 0.14 }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    color: '#4ADE80',
                    fontFamily: 'var(--font-ui)',
                    fontSize: '11px',
                    fontWeight: 600
                  }}
                >
                  <Check size={13} />
                  <span>{feedback.message || 'Wallpaper applied'}</span>
                </motion.div>
              )}

              {feedback.status === 'error' && (
                <motion.div
                  key="error"
                  initial={{ opacity: 0, y: 2 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -2 }}
                  transition={{ duration: 0.14 }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '5px',
                    color: '#F87171',
                    fontFamily: 'var(--font-ui)',
                    fontSize: '11px',
                    fontWeight: 600
                  }}
                >
                  <AlertCircle size={13} />
                  <span>{feedback.message || 'Failed to apply'}</span>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeWall) void handleApplyWallpaper(activeWall)
                    }}
                    style={{
                      background: 'rgba(248, 113, 113, 0.16)',
                      border: '1px solid rgba(248, 113, 113, 0.35)',
                      color: '#FCA5A5',
                      borderRadius: '4px',
                      padding: '1px 6px',
                      fontSize: '10px',
                      cursor: 'pointer',
                      fontWeight: 600
                    }}
                  >
                    Retry
                  </button>
                </motion.div>
              )}

              {feedback.status === 'idle' && activeWall?.filePath && (
                isActiveWallApplied ? (
                  <motion.div
                    key="applied"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '5px',
                      fontFamily: 'var(--font-ui)',
                      fontSize: '11px',
                      fontWeight: 600,
                      color: 'var(--hitodama-accent, #D7B56D)'
                    }}
                  >
                    <Check size={12} />
                    <span>Currently applied</span>
                  </motion.div>
                ) : (
                  <motion.button
                    key="apply-btn"
                    type="button"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.14 }}
                    onClick={() => void handleApplyWallpaper(activeWall)}
                    style={{
                      padding: '4px 12px',
                      borderRadius: '8px',
                      border: '1px solid var(--surface-active-border)',
                      background: 'var(--surface-active-glass)',
                      color: 'var(--text-accent, var(--hitodama-accent, #D7B56D))',
                      fontFamily: 'var(--font-ui)',
                      fontSize: '11px',
                      fontWeight: 600,
                      cursor: 'pointer',
                      boxShadow: 'var(--surface-active-shadow)'
                    }}
                    whileHover={{ filter: 'brightness(1.08)' }}
                    whileTap={{ scale: 0.96 }}
                  >
                    Set as Desktop
                  </motion.button>
                )
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  )
}

export default WallpaperWidget
