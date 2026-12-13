import { nativeImage } from 'electron'
import { MediaArtworkPalette } from '../../shared/types'

export interface CachedMediaArtwork {
  hash: string
  thumbnailUrl: string
  palette: MediaArtworkPalette
}

const MAX_CACHE_ENTRIES = 24
const artworkCache = new Map<string, CachedMediaArtwork>()

export function getNeutralMediaPalette(hash = ''): MediaArtworkPalette {
  return {
    hash,
    accent: '#E5E7EB',
    accentMuted: '#9CA3AF',
    backdropStart: 'rgba(255, 255, 255, 0.04)',
    backdropEnd: 'rgba(18, 19, 22, 0.96)',
    textOnAccent: '#111214',
    isNeutral: true
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255
  const gn = g / 255
  const bn = b / 255
  const max = Math.max(rn, gn, bn)
  const min = Math.min(rn, gn, bn)
  let h = 0
  let s = 0
  const l = (max + min) / 2

  if (max !== min) {
    const d = max - min
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
    switch (max) {
      case rn:
        h = ((gn - bn) / d + (gn < bn ? 6 : 0)) * 60
        break
      case gn:
        h = ((bn - rn) / d + 2) * 60
        break
      case bn:
        h = ((rn - gn) / d + 4) * 60
        break
    }
  }
  return { h: Math.round(h), s, l }
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let rPrime = 0
  let gPrime = 0
  let bPrime = 0

  if (h < 60) {
    rPrime = c
    gPrime = x
  } else if (h < 120) {
    rPrime = x
    gPrime = c
  } else if (h < 180) {
    gPrime = c
    bPrime = x
  } else if (h < 240) {
    gPrime = x
    bPrime = c
  } else if (h < 300) {
    rPrime = x
    bPrime = c
  } else {
    rPrime = c
    bPrime = x
  }

  return {
    r: Math.round((rPrime + m) * 255),
    g: Math.round((gPrime + m) * 255),
    b: Math.round((bPrime + m) * 255)
  }
}

function toHex(r: number, g: number, b: number): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0'))
      .join('')
  )
}

export function extractMediaPaletteFromBitmap(
  bitmap: Uint8Array | Buffer,
  hash: string
): MediaArtworkPalette {
  if (!bitmap || bitmap.length < 4) {
    return getNeutralMediaPalette(hash)
  }

  const BUCKET_COUNT = 16
  const BUCKET_SIZE = 360 / BUCKET_COUNT
  const buckets = Array.from({ length: BUCKET_COUNT }, () => ({
    count: 0,
    sSum: 0,
    lSum: 0
  }))

  let totalValid = 0
  let neutralCount = 0

  for (let i = 0; i + 3 < bitmap.length; i += 4) {
    // Electron toBitmap() returns BGRA pixels
    const b = bitmap[i]
    const g = bitmap[i + 1]
    const r = bitmap[i + 2]
    const a = bitmap[i + 3]
    if (a < 180) continue

    totalValid++
    const { h, s, l } = rgbToHsl(r, g, b)
    const spread = Math.max(r, g, b) - Math.min(r, g, b)
    if (spread <= 14 || s < 0.12 || l > 0.96 || l < 0.06) {
      neutralCount++
      continue
    }

    const idx = Math.min(Math.floor(h / BUCKET_SIZE), BUCKET_COUNT - 1)
    buckets[idx].count++
    buckets[idx].sSum += s
    buckets[idx].lSum += l
  }

  if (totalValid === 0 || neutralCount / totalValid >= 0.78) {
    return getNeutralMediaPalette(hash)
  }

  const scored = buckets
    .map((bkt, idx) => {
      if (bkt.count === 0) return null
      const avgS = bkt.sSum / bkt.count
      const avgL = bkt.lSum / bkt.count
      const ratio = bkt.count / totalValid
      const hue = Math.round((idx + 0.5) * BUCKET_SIZE)
      const score = bkt.count * (0.85 + avgS * 1.2) * (1 - Math.abs(avgL - 0.52) * 0.75)
      return { hue, avgS, avgL, ratio, score }
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score)

  if (scored.length === 0 || scored[0].ratio < 0.05) {
    return getNeutralMediaPalette(hash)
  }

  const winner = scored[0]
  // Restrained, dark-glass-calibrated accent (avoids overly saturated neon colors)
  const accentS = clamp(winner.avgS, 0.30, 0.62)
  const accentL = clamp(winner.avgL, 0.58, 0.72)
  const accentRgb = hslToRgb(winner.hue, accentS, accentL)
  const accentMutedRgb = hslToRgb(winner.hue, clamp(accentS * 0.78, 0.22, 0.48), 0.38)

  // Subtle low-luminance ambient backdrop wash
  const washRgb = hslToRgb(winner.hue, clamp(winner.avgS * 0.65, 0.18, 0.45), 0.22)
  const secondary = scored.slice(1).find((c) => {
    const diff = Math.abs(c.hue - winner.hue)
    return Math.min(diff, 360 - diff) >= 30
  })
  const secHue = secondary ? secondary.hue : (winner.hue + 28) % 360
  const secRgb = hslToRgb(secHue, clamp((secondary?.avgS ?? accentS) * 0.5, 0.14, 0.36), 0.14)

  const lum = (0.299 * accentRgb.r + 0.587 * accentRgb.g + 0.114 * accentRgb.b) / 255

  return {
    hash,
    accent: toHex(accentRgb.r, accentRgb.g, accentRgb.b),
    accentMuted: toHex(accentMutedRgb.r, accentMutedRgb.g, accentMutedRgb.b),
    backdropStart: `rgba(${washRgb.r}, ${washRgb.g}, ${washRgb.b}, 0.34)`,
    backdropEnd: `rgba(${secRgb.r}, ${secRgb.g}, ${secRgb.b}, 0.14)`,
    textOnAccent: lum > 0.52 ? '#111214' : '#F4F5F7',
    isNeutral: false
  }
}

export function getCachedMediaArtwork(hash?: string): CachedMediaArtwork | undefined {
  if (!hash) return undefined
  const hit = artworkCache.get(hash)
  if (hit) {
    // Refresh LRU order
    artworkCache.delete(hash)
    artworkCache.set(hash, hit)
  }
  return hit
}

export function processMediaArtwork(
  hash: string,
  base64Payload?: string
): CachedMediaArtwork | undefined {
  if (!hash) return undefined
  const existing = getCachedMediaArtwork(hash)
  if (existing) return existing
  if (!base64Payload) return undefined

  try {
    const rawBuf = Buffer.from(base64Payload, 'base64')
    if (rawBuf.length === 0) return undefined

    const img = nativeImage.createFromBuffer(rawBuf)
    if (img.isEmpty()) return undefined

    // Display size 144px wide (2x retina for 72px slot) + JPEG compression to keep IPC light
    const displayImg = img.resize({ width: 144, quality: 'good' })
    const thumbBuf = displayImg.toJPEG(88)
    const thumbnailUrl = `data:image/jpeg;base64,${thumbBuf.toString('base64')}`

    // Tiny 32px downsample once for palette extraction
    const sampleImg = displayImg.resize({ width: 32, height: 32, quality: 'good' })
    const palette = extractMediaPaletteFromBitmap(sampleImg.toBitmap(), hash)

    const entry: CachedMediaArtwork = {
      hash,
      thumbnailUrl,
      palette
    }

    artworkCache.set(hash, entry)
    if (artworkCache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = artworkCache.keys().next().value
      if (oldestKey) artworkCache.delete(oldestKey)
    }

    return entry
  } catch {
    return undefined
  }
}

export function clearMediaArtworkCache(): void {
  artworkCache.clear()
}
