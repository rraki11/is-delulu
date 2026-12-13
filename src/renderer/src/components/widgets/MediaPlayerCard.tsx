import React, { useState, useRef, useEffect, useCallback } from 'react'
import { motion, AnimatePresence } from 'motion/react'
import {
  Volume2,
  Headphones,
  SkipBack,
  Play,
  Pause,
  SkipForward,
  Disc
} from 'lucide-react'
import { MediaState, MediaArtworkPalette } from '../../../../shared/types'
import { HITODAMA_EASING } from '../../shared'

const NEUTRAL_PALETTE: MediaArtworkPalette = {
  hash: '',
  accent: '#E5E7EB',
  accentMuted: '#9CA3AF',
  backdropStart: 'rgba(255, 255, 255, 0.04)',
  backdropEnd: 'rgba(18, 19, 22, 0.96)',
  textOnAccent: '#111214',
  isNeutral: true
}

function getShortAppLabel(name: string): string {
  if (!name) return 'Media'
  if (/vlc/i.test(name)) return 'VLC'
  if (/apple music/i.test(name)) return 'Music'
  return name.split(' ')[0]
}

export interface MediaPlayerCardProps {
  mediaState: MediaState | null
  outputName: string
  positionSec: number
  durationSec: number
  formattedPosition: string
  formattedDuration: string
  onPrev: () => void
  onToggle: () => void
  onNext: () => void
  onSeek: (targetSec: number) => void
  onSelectSource: (sessionId: string) => void
}

export const MediaPlayerCard: React.FC<MediaPlayerCardProps> = ({
  mediaState,
  outputName,
  positionSec,
  durationSec,
  formattedPosition,
  formattedDuration,
  onPrev,
  onToggle,
  onNext,
  onSeek,
  onSelectSource
}) => {
  const sources = mediaState?.sources ?? []
  const activeSource =
    sources.find((s) => s.id === mediaState?.activeSessionId) ?? sources[0] ?? null

  const hasMedia = Boolean(mediaState?.hasSession && activeSource)
  const isPlaying = hasMedia ? Boolean(activeSource?.isPlaying ?? mediaState?.isPlaying) : false
  const thumbnailUrl = hasMedia
    ? activeSource?.thumbnailUrl ?? mediaState?.thumbnailUrl
    : undefined
  const artworkHash = hasMedia
    ? activeSource?.artworkHash ?? mediaState?.artworkHash ?? thumbnailUrl ?? ''
    : ''
  const palette =
    hasMedia && thumbnailUrl && (activeSource?.artworkPalette || mediaState?.artworkPalette)
      ? (activeSource?.artworkPalette ?? mediaState?.artworkPalette)!
      : NEUTRAL_PALETTE

  const appName = hasMedia ? activeSource?.appName || mediaState?.app || '' : ''
  const cleanOutput = outputName.replace(/\s*\([^)]*\)/g, '').trim() || 'Speakers'
  const isHeadphone = /headphone|headset|earbud|airpod|buds|wh-1000/i.test(outputName)

  const title = hasMedia
    ? activeSource?.title || mediaState?.title || 'Active Playback'
    : 'No media playing'

  const rawArtist = hasMedia ? (activeSource?.artist ?? mediaState?.artist ?? '').trim() : ''
  const rawAlbum = hasMedia ? (activeSource?.album ?? mediaState?.album ?? '').trim() : ''
  const hasDistinctArtist =
    rawArtist.length > 0 && rawArtist.toLowerCase() !== appName.toLowerCase()

  const subtitle = !hasMedia
    ? 'Play audio in Spotify, Brave, or VLC'
    : hasDistinctArtist
      ? rawAlbum && rawAlbum.toLowerCase() !== rawArtist.toLowerCase()
        ? `${rawArtist} · ${rawAlbum}`
        : rawArtist
      : activeSource?.sourceType === 'audio-session'
        ? 'Local Audio · Controls unavailable'
        : durationSec > 0
          ? appName
          : `${appName} · Live / Unknown duration`

  const canToggle = hasMedia && (activeSource?.canToggle ?? mediaState?.canToggle ?? false)
  const canSeek =
    hasMedia &&
    durationSec > 0 &&
    Boolean(activeSource?.canSeek ?? mediaState?.canSeek)
  const canPrev =
    hasMedia &&
    activeSource?.sourceType !== 'audio-session' &&
    Boolean((activeSource?.canPrev ?? mediaState?.canPrev) || durationSec > 0)
  const canNext =
    hasMedia &&
    activeSource?.sourceType !== 'audio-session' &&
    Boolean((activeSource?.canNext ?? mediaState?.canNext) || durationSec > 0)

  // Interactive seek bar dragging state
  const seekBarRef = useRef<HTMLDivElement>(null)
  const [isScrubbing, setIsScrubbing] = useState(false)
  const [scrubSec, setScrubSec] = useState(positionSec)
  const [isSeekHovered, setIsSeekHovered] = useState(false)
  const scrubSecRef = useRef(scrubSec)
  scrubSecRef.current = scrubSec

  useEffect(() => {
    if (!isScrubbing) {
      setScrubSec(positionSec)
    }
  }, [positionSec, isScrubbing])

  const computeSeekTime = useCallback(
    (clientX: number): number => {
      const el = seekBarRef.current
      if (!el || durationSec <= 0) return 0
      const rect = el.getBoundingClientRect()
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)))
      return Math.round(ratio * durationSec)
    },
    [durationSec]
  )

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!canSeek) return
    e.preventDefault()
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setIsScrubbing(true)
    setScrubSec(computeSeekTime(e.clientX))
  }

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isScrubbing || !canSeek) return
    setScrubSec(computeSeekTime(e.clientX))
  }

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (!isScrubbing || !canSeek) return
    const target = computeSeekTime(e.clientX)
    setIsScrubbing(false)
    setScrubSec(target)
    onSeek(target)
  }

  const handleSeekKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!canSeek) return
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      onSeek(Math.min(durationSec, positionSec + 5))
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      onSeek(Math.max(0, positionSec - 5))
    }
  }

  const formatLocalTime = (sec: number): string => {
    const safe = Math.max(0, Math.floor(sec))
    const m = Math.floor(safe / 60)
    const s = String(safe % 60).padStart(2, '0')
    return `${m}:${s}`
  }

  const displayPosSec = isScrubbing ? scrubSec : positionSec
  const displayRatio =
    hasMedia && durationSec > 0
      ? Math.max(0, Math.min(100, (displayPosSec / durationSec) * 100))
      : 0

  const leftTimeLabel =
    hasMedia && durationSec > 0
      ? isScrubbing
        ? formatLocalTime(scrubSec)
        : formattedPosition
      : activeSource?.isAudioActive
        ? 'Audio Active'
        : '--:--'

  const rightTimeLabel = hasMedia && durationSec > 0 ? formattedDuration : '--:--'

  return (
    <div
      data-testid="media-player-card"
      style={{
        width: '100%',
        borderRadius: '16px',
        clipPath: 'inset(0 round 16px)',
        WebkitClipPath: 'inset(0 round 16px)',
        isolation: 'isolate',
        transform: 'translateZ(0)',
        backgroundColor: 'rgba(19, 20, 24, 0.88)',
        padding: '10px 14px',
        boxSizing: 'border-box',
        position: 'relative',
        overflow: 'hidden',
        display: 'flex',
        flexDirection: 'column',
        gap: '7px'
      }}
    >
      {/* Clipped Background Layer Group (prevents blur/gradient spill past 16px corners) */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: 'inherit',
          clipPath: 'inset(0 round 16px)',
          WebkitClipPath: 'inset(0 round 16px)',
          overflow: 'hidden',
          pointerEvents: 'none',
          zIndex: 0
        }}
      >
        {thumbnailUrl && (
          <img
            src={thumbnailUrl}
            alt=""
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              transform: 'scale(1.42)',
              filter: 'blur(32px) saturate(112%)',
              opacity: 0.14,
              maskImage:
                'radial-gradient(ellipse 72% 92% at 15% 48%, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 0.45) 55%, rgba(0, 0, 0, 0) 100%)',
              WebkitMaskImage:
                'radial-gradient(ellipse 72% 92% at 15% 48%, rgba(0, 0, 0, 1) 0%, rgba(0, 0, 0, 0.45) 55%, rgba(0, 0, 0, 0) 100%)',
              pointerEvents: 'none',
              transition: 'opacity 320ms ease'
            }}
          />
        )}

        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `radial-gradient(ellipse 68% 96% at 14% 46%, ${palette.backdropStart} 0%, transparent 72%), linear-gradient(115deg, ${palette.backdropEnd} 0%, rgba(18, 19, 23, 0.90) 68%)`,
            pointerEvents: 'none',
            transition: 'background 320ms ease'
          }}
        />
      </div>

      {/* Subtle Uniform Anti-Aliased Glass Hairline Rim */}
      <div
        aria-hidden="true"
        style={{
          position: 'absolute',
          inset: 0,
          borderRadius: 'inherit',
          border: '1px solid rgba(255, 255, 255, 0.065)',
          boxSizing: 'border-box',
          pointerEvents: 'none',
          zIndex: 2
        }}
      />

      {/* Foreground content */}
      <div
        style={{
          position: 'relative',
          zIndex: 1,
          display: 'flex',
          flexDirection: 'column',
          gap: '7px'
        }}
      >
        {/* Top Row: Source/Output Badge + Conditional Multi-Source Switcher (>= 2 sources) */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            minHeight: '20px'
          }}
        >
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              height: '20px',
              padding: '0 8px',
              borderRadius: '9999px',
              backgroundColor: 'rgba(255, 255, 255, 0.05)',
              border: '1px solid rgba(255, 255, 255, 0.07)',
              minWidth: 0,
              maxWidth: sources.length >= 2 ? '55%' : '100%'
            }}
          >
            {isHeadphone ? (
              <Headphones size={11} color="#9CA3AF" style={{ flexShrink: 0 }} />
            ) : (
              <Volume2 size={11} color="#9CA3AF" style={{ flexShrink: 0 }} />
            )}
            <span
              style={{
                fontFamily: 'var(--font-ui)',
                fontSize: '11px',
                fontWeight: 500,
                color: '#A1A6B0',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
            >
              {hasMedia && appName ? `${appName} · ${cleanOutput}` : cleanOutput}
            </span>
          </div>

          {sources.length >= 2 && (
            <div
              role="group"
              aria-label="Media source switcher"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '2px',
                padding: '2px',
                borderRadius: '9999px',
                backgroundColor: 'rgba(255, 255, 255, 0.04)',
                border: '1px solid rgba(255, 255, 255, 0.07)',
                flexShrink: 0
              }}
            >
              {sources.slice(0, 4).map((src) => {
                const isSelected = src.id === activeSource?.id
                return (
                  <button
                    key={src.id}
                    type="button"
                    aria-pressed={isSelected}
                    title={`${src.appName}: ${src.title}`}
                    onClick={() => onSelectSource(src.id)}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px',
                      height: '16px',
                      padding: '0 7px',
                      borderRadius: '9999px',
                      border: 'none',
                      backgroundColor: isSelected ? 'rgba(255, 255, 255, 0.12)' : 'transparent',
                      color: isSelected ? '#F4F5F7' : '#8E919A',
                      fontFamily: 'var(--font-ui)',
                      fontSize: '10px',
                      fontWeight: isSelected ? 600 : 500,
                      cursor: 'pointer',
                      transition: 'background-color 160ms ease, color 160ms ease'
                    }}
                  >
                    <span>{getShortAppLabel(src.appName)}</span>
                    {(src.isPlaying || src.isAudioActive) && (
                      <span
                        aria-hidden="true"
                        style={{
                          width: '4px',
                          height: '4px',
                          borderRadius: '50%',
                          backgroundColor: isSelected ? palette.accent : '#6B7280'
                        }}
                      />
                    )}
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Main Row: 72x72px Artwork + Track Metadata + Playback Controls */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '14px'
          }}
        >
          {/* Left: Artwork + Title/Artist */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: 1 }}>
            <div
              style={{
                width: '72px',
                height: '72px',
                borderRadius: '12px',
                clipPath: 'inset(0 round 12px)',
                WebkitClipPath: 'inset(0 round 12px)',
                isolation: 'isolate',
                background: thumbnailUrl
                  ? 'transparent'
                  : 'linear-gradient(135deg, #212329 0%, #16181D 100%)',
                boxShadow: thumbnailUrl ? '0 4px 14px rgba(0, 0, 0, 0.32)' : 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                flexShrink: 0,
                position: 'relative'
              }}
            >
              <AnimatePresence mode="wait">
                {thumbnailUrl ? (
                  <motion.img
                    key={artworkHash}
                    src={thumbnailUrl}
                    alt={`${title} artwork`}
                    initial={{ opacity: 0.4 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0.2 }}
                    transition={{ duration: 0.2, ease: HITODAMA_EASING }}
                    style={{
                      width: '100%',
                      height: '100%',
                      objectFit: 'cover',
                      display: 'block',
                      borderRadius: 'inherit'
                    }}
                  />
                ) : (
                  <motion.div
                    key="no-artwork-fallback"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.16 }}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: '100%',
                      height: '100%'
                    }}
                  >
                    <Disc size={24} color="rgba(229, 231, 235, 0.72)" strokeWidth={1.75} />
                  </motion.div>
                )}
              </AnimatePresence>
              <div
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: 'inherit',
                  boxShadow: thumbnailUrl
                    ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.10)'
                    : 'inset 0 0 0 1px rgba(255, 255, 255, 0.075)',
                  pointerEvents: 'none',
                  zIndex: 2
                }}
              />
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0, flex: 1 }}>
              <span
                title={title}
                style={{
                  fontFamily: 'var(--font-ui)',
                  fontSize: '14.5px',
                  fontWeight: 600,
                  color: hasMedia ? '#F4F5F7' : '#A1A6B0',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  lineHeight: 1.25
                }}
              >
                {title}
              </span>
              <span
                title={subtitle}
                style={{
                  fontFamily: 'var(--font-ui)',
                  fontSize: '12px',
                  fontWeight: 500,
                  color: '#9CA3AF',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                  lineHeight: 1.25
                }}
              >
                {subtitle}
              </span>
            </div>
          </div>

          {/* Right: Transport Controls */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexShrink: 0 }}>
            <motion.button
              type="button"
              aria-label="Previous track"
              disabled={!canPrev}
              onClick={onPrev}
              style={{
                background: 'none',
                border: 'none',
                color: '#B8BCC6',
                opacity: canPrev ? 1 : 0.3,
                cursor: canPrev ? 'pointer' : 'default',
                display: 'flex',
                alignItems: 'center',
                padding: '4px'
              }}
              whileHover={canPrev ? { color: '#F4F5F7', scale: 1.1 } : undefined}
              whileTap={canPrev ? { scale: 0.94 } : undefined}
            >
              <SkipBack size={15} fill="currentColor" />
            </motion.button>

            <motion.button
              type="button"
              aria-label={isPlaying ? 'Pause' : 'Play'}
              disabled={!canToggle}
              onClick={onToggle}
              style={{
                width: '38px',
                height: '38px',
                borderRadius: '50%',
                backgroundColor: canToggle ? palette.accent : 'rgba(255, 255, 255, 0.14)',
                color: canToggle ? palette.textOnAccent : '#6B7280',
                border: 'none',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: canToggle ? 'pointer' : 'default',
                opacity: canToggle ? 1 : 0.45,
                transition: 'background-color 300ms ease, color 300ms ease, opacity 160ms ease'
              }}
              whileHover={canToggle ? { scale: 1.06 } : undefined}
              whileTap={canToggle ? { scale: 0.94 } : undefined}
            >
              {isPlaying ? (
                <Pause size={17} fill="currentColor" />
              ) : (
                <Play size={17} fill="currentColor" style={{ marginLeft: '2px' }} />
              )}
            </motion.button>

            <motion.button
              type="button"
              aria-label="Next track"
              disabled={!canNext}
              onClick={onNext}
              style={{
                background: 'none',
                border: 'none',
                color: '#B8BCC6',
                opacity: canNext ? 1 : 0.3,
                cursor: canNext ? 'pointer' : 'default',
                display: 'flex',
                alignItems: 'center',
                padding: '4px'
              }}
              whileHover={canNext ? { color: '#F4F5F7', scale: 1.1 } : undefined}
              whileTap={canNext ? { scale: 0.94 } : undefined}
            >
              <SkipForward size={15} fill="currentColor" />
            </motion.button>
          </div>
        </div>

        {/* Bottom Row: Interactive Seek Bar + Monospace Timestamps */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
          <div
            ref={seekBarRef}
            role={canSeek ? 'slider' : undefined}
            tabIndex={canSeek ? 0 : undefined}
            aria-label={canSeek ? 'Playback progress' : undefined}
            aria-valuemin={canSeek ? 0 : undefined}
            aria-valuemax={canSeek ? durationSec : undefined}
            aria-valuenow={canSeek ? Math.round(displayPosSec) : undefined}
            onPointerDown={handleSeekPointerDown}
            onPointerMove={handleSeekPointerMove}
            onPointerUp={handleSeekPointerUp}
            onPointerCancel={() => setIsScrubbing(false)}
            onPointerEnter={() => setIsSeekHovered(true)}
            onPointerLeave={() => setIsSeekHovered(false)}
            onKeyDown={handleSeekKeyDown}
            style={{
              width: '100%',
              height: '12px',
              display: 'flex',
              alignItems: 'center',
              cursor: canSeek ? 'pointer' : 'default',
              position: 'relative',
              touchAction: 'none',
              outline: 'none'
            }}
          >
            <div
              style={{
                width: '100%',
                height: '4px',
                borderRadius: '9999px',
                backgroundColor: 'rgba(255, 255, 255, 0.12)',
                position: 'relative'
              }}
            >
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  borderRadius: 'inherit',
                  overflow: 'hidden',
                  clipPath: 'inset(0 round 9999px)'
                }}
              >
                {hasMedia && durationSec > 0 ? (
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: `${displayRatio}%`,
                      background: `linear-gradient(90deg, ${palette.accentMuted}, ${palette.accent})`,
                      borderRadius: '9999px',
                      transition: isScrubbing ? 'none' : 'width 160ms linear, background 300ms ease'
                    }}
                  />
                ) : activeSource?.isAudioActive ? (
                  <div
                    style={{
                      position: 'absolute',
                      left: '26%',
                      width: '18%',
                      top: 0,
                      bottom: 0,
                      borderRadius: '9999px',
                      backgroundColor: 'rgba(209, 213, 219, 0.35)'
                    }}
                  />
                ) : null}
              </div>
              {hasMedia && durationSec > 0 && canSeek && (
                <div
                  style={{
                    position: 'absolute',
                    top: '50%',
                    left: `clamp(4px, ${displayRatio}%, calc(100% - 4px))`,
                    width: isScrubbing || isSeekHovered ? '10px' : '8px',
                    height: isScrubbing || isSeekHovered ? '10px' : '8px',
                    borderRadius: '50%',
                    backgroundColor: '#F9FAFB',
                    boxShadow: '0 1px 4px rgba(0, 0, 0, 0.55)',
                    transform: 'translate(-50%, -50%)',
                    opacity: isScrubbing || isSeekHovered ? 1 : 0.85,
                    transition: 'width 120ms ease, height 120ms ease, opacity 120ms ease',
                    pointerEvents: 'none'
                  }}
                />
              )}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '10.5px',
              color: '#9CA3AF',
              fontWeight: 500,
              lineHeight: 1.1
            }}
          >
            <span className="tabular-nums font-mono" style={{ fontFamily: 'var(--font-mono)' }}>
              {leftTimeLabel}
            </span>
            <span className="tabular-nums font-mono" style={{ fontFamily: 'var(--font-mono)' }}>
              {rightTimeLabel}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}

export default MediaPlayerCard
