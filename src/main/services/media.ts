import { spawn, ChildProcess } from 'child_process'
import { join } from 'path'
import { app } from 'electron'
import { existsSync } from 'fs'
import {
  MediaState,
  MediaSourceItem,
  MediaSessionItem,
  AudioOutputItem,
  MediaControlAction
} from '../../shared/types'
import { MediaSessionService } from './media-session'
import { AudioSessionService } from './audio-session'
import { getCachedMediaArtwork, processMediaArtwork } from './media-artwork'

const mediaSessionService = new MediaSessionService()
const audioSessionService = new AudioSessionService()

let daemonProc: ChildProcess | null = null
let mediaChangeListeners: ((state: MediaState) => void)[] = []
let isStarting = false
let isStopped = false
let consecutiveFailures = 0
let restartTimer: NodeJS.Timeout | null = null
let currentPollIntervalMs = 600

function arraysEqualByKey<T>(a: T[], b: T[], compare: (x: T, y: T) => boolean): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!compare(a[i], b[i])) return false
  }
  return true
}

function isMediaStateEquivalent(prev: MediaState, next: MediaState): boolean {
  if (
    prev.hasSession !== next.hasSession ||
    prev.activeSessionId !== next.activeSessionId ||
    prev.volume !== next.volume ||
    prev.isMuted !== next.isMuted ||
    prev.sessionId !== next.sessionId ||
    prev.isPlaying !== next.isPlaying ||
    prev.title !== next.title ||
    prev.artist !== next.artist ||
    prev.album !== next.album ||
    prev.durationSec !== next.durationSec ||
    Math.round(prev.positionSec * 2) !== Math.round(next.positionSec * 2) ||
    prev.app !== next.app ||
    prev.status !== next.status ||
    prev.artworkHash !== next.artworkHash ||
    prev.thumbnailUrl !== next.thumbnailUrl ||
    prev.canPlay !== next.canPlay ||
    prev.canPause !== next.canPause ||
    prev.canNext !== next.canNext ||
    prev.canPrev !== next.canPrev ||
    prev.canToggle !== next.canToggle ||
    prev.canSeek !== next.canSeek
  ) {
    return false
  }

  const sameSources = arraysEqualByKey(prev.sources, next.sources, (x, y) => (
    x.id === y.id &&
    x.sourceType === y.sourceType &&
    x.appId === y.appId &&
    x.appName === y.appName &&
    x.title === y.title &&
    x.artist === y.artist &&
    x.album === y.album &&
    x.artworkHash === y.artworkHash &&
    x.thumbnailUrl === y.thumbnailUrl &&
    x.status === y.status &&
    x.isPlaying === y.isPlaying &&
    x.isAudioActive === y.isAudioActive &&
    Math.round(x.peakLevel * 50) === Math.round(y.peakLevel * 50) &&
    Math.round(x.positionSec * 2) === Math.round(y.positionSec * 2) &&
    x.durationSec === y.durationSec &&
    x.canPlay === y.canPlay &&
    x.canPause === y.canPause &&
    x.canNext === y.canNext &&
    x.canPrev === y.canPrev &&
    x.canToggle === y.canToggle &&
    x.canSeek === y.canSeek &&
    x.canVolume === y.canVolume &&
    x.appVolume === y.appVolume &&
    x.isAppMuted === y.isAppMuted &&
    x.processId === y.processId
  ))
  if (!sameSources) return false

  const sameSessions = arraysEqualByKey(prev.sessions, next.sessions, (x, y) => (
    x.sessionId === y.sessionId &&
    x.status === y.status &&
    x.isPlaying === y.isPlaying &&
    x.title === y.title &&
    x.artist === y.artist &&
    x.artworkHash === y.artworkHash &&
    Math.round(x.positionSec * 2) === Math.round(y.positionSec * 2) &&
    x.durationSec === y.durationSec &&
    x.appVolume === y.appVolume &&
    x.isAppMuted === y.isAppMuted
  ))
  if (!sameSessions) return false

  return arraysEqualByKey(prev.audioOutputs, next.audioOutputs, (x, y) => (
    x.processId === y.processId &&
    x.name === y.name &&
    Math.round(x.peakLevel * 50) === Math.round(y.peakLevel * 50) &&
    x.volume === y.volume &&
    x.isMuted === y.isMuted &&
    x.isActive === y.isActive
  ))
}

export function setMediaPollInterval(intervalMs: number): void {
  const clamped = Math.max(500, Math.min(10000, Math.round(intervalMs)))
  if (clamped === currentPollIntervalMs) return
  currentPollIntervalMs = clamped
  if (daemonProc && daemonProc.stdin && daemonProc.stdin.writable) {
    try {
      daemonProc.stdin.write(`${JSON.stringify({ action: 'interval', value: clamped })}\n`)
    } catch {}
  }
}

let currentMedia: MediaState = {
  hasSession: false,
  sources: [],
  sessions: [],
  audioOutputs: [],
  activeSessionId: '',
  isPlaying: false,
  title: 'No media active',
  artist: 'Desktop Audio Idle',
  durationSec: 0,
  positionSec: 0,
  volume: 75,
  isMuted: false,
  app: '',
  status: 'Closed'
}

export function onMediaChange(listener: (state: MediaState) => void): () => void {
  mediaChangeListeners.push(listener)
  return () => {
    mediaChangeListeners = mediaChangeListeners.filter((l) => l !== listener)
  }
}

function broadcastMedia(state: MediaState): void {
  currentMedia = { ...state }
  for (const listener of mediaChangeListeners) {
    try {
      listener(currentMedia)
    } catch (err) {
      console.error('[is-delulu:media] Listener error:', err)
    }
  }
}

function resolveDaemonPath(): string | null {
  const possiblePaths = [
    join(__dirname, 'services/gsmtc-daemon.ps1'),
    join(__dirname, 'gsmtc-daemon.ps1'),
    join(app.getAppPath(), 'src/main/services/gsmtc-daemon.ps1'),
    join(app.getAppPath(), 'out/main/services/gsmtc-daemon.ps1'),
    join(process.cwd(), 'src/main/services/gsmtc-daemon.ps1')
  ]

  for (const p of possiblePaths) {
    if (existsSync(p)) return p
  }
  return null
}

export function startMediaMonitor(): void {
  isStopped = false
  if (restartTimer) {
    clearTimeout(restartTimer)
    restartTimer = null
  }
  if (daemonProc && !daemonProc.killed) return
  if (isStarting) return
  isStarting = true

  const scriptPath = resolveDaemonPath()
  if (!scriptPath) {
    console.error('[is-delulu:media] Could not find gsmtc-daemon.ps1')
    isStarting = false
    return
  }

  console.log('[is-delulu:media] Spawning Windows GSMTC & Audio daemon:', scriptPath)

  try {
    daemonProc = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true
      }
    )

    isStarting = false

    if (currentPollIntervalMs !== 600 && daemonProc.stdin && daemonProc.stdin.writable) {
      try {
        daemonProc.stdin.write(`${JSON.stringify({ action: 'interval', value: currentPollIntervalMs })}\n`)
      } catch {}
    }

    daemonProc.stderr?.on('data', (chunk: Buffer) => {
      const errStr = chunk.toString('utf8').trim()
      if (errStr) {
        console.error('[is-delulu:media] daemon stderr:', errStr)
      }
    })

    let lineBuffer = ''

    daemonProc.stdout?.on('data', (chunk: Buffer) => {
      consecutiveFailures = 0
      lineBuffer += chunk.toString('utf8')
      const lines = lineBuffer.split('\n')
      lineBuffer = lines.pop() || ''

      for (const rawLine of lines) {
        const trimmed = rawLine.trim()
        if (!trimmed.startsWith('{')) continue
        try {
          const payload = JSON.parse(trimmed)
          if (payload.type === 'media') {
            const rawSessions = Array.isArray(payload.sessions) ? payload.sessions : []
            const sessions: MediaSessionItem[] = rawSessions.map((s: Record<string, unknown>) => {
              const artHash = typeof s.thumbnailHash === 'string' && s.thumbnailHash ? s.thumbnailHash : undefined
              const artBase64 = typeof s.thumbnailBase64 === 'string' && s.thumbnailBase64 ? s.thumbnailBase64 : undefined
              const artwork = artHash
                ? (artBase64 ? processMediaArtwork(artHash, artBase64) : getCachedMediaArtwork(artHash))
                : undefined

              return {
                sessionId: String(s.sessionId || s.appId || ''),
                appId: String(s.appId || ''),
                app: String(s.app || ''),
                title: String(s.title || 'Active Playback'),
                artist: typeof s.artist === 'string' ? s.artist : '',
                album: s.album ? String(s.album) : undefined,
                thumbnailUrl: artwork?.thumbnailUrl,
                artworkHash: artHash,
                artworkPalette: artwork?.palette,
                status: String(s.status || 'Closed'),
                isPlaying: Boolean(s.isPlaying),
                positionSec: Number(s.positionSec) || 0,
                durationSec: Number(s.durationSec) || 0,
                canPlay: s.canPlay !== undefined ? Boolean(s.canPlay) : true,
                canPause: s.canPause !== undefined ? Boolean(s.canPause) : true,
                canNext: s.canNext !== undefined ? Boolean(s.canNext) : false,
                canPrev: s.canPrev !== undefined ? Boolean(s.canPrev) : false,
                canToggle: s.canToggle !== undefined ? Boolean(s.canToggle) : true,
                canSeek: s.canSeek !== undefined ? Boolean(s.canSeek) : Boolean(Number(s.durationSec) > 0),
                appVolume: typeof s.appVolume === 'number' ? s.appVolume : undefined,
                isAppMuted: typeof s.isAppMuted === 'boolean' ? s.isAppMuted : undefined,
                processId: typeof s.processId === 'number' ? s.processId : undefined,
                lastUpdated: s.lastUpdated ? Number(s.lastUpdated) : Date.now()
              }
            })

            const rawOutputs = Array.isArray(payload.audioOutputs) ? payload.audioOutputs : []
            const audioOutputs: AudioOutputItem[] = rawOutputs.map((o: Record<string, unknown>) => ({
              processId: Number(o.processId) || 0,
              name: String(o.name || ''),
              displayName: o.displayName ? String(o.displayName) : undefined,
              peakLevel: Number(o.peakLevel) || 0,
              volume: typeof o.volume === 'number' ? o.volume : 100,
              isMuted: Boolean(o.isMuted),
              isActive: Boolean(o.isActive)
            }))

            const rawSources = Array.isArray(payload.sources) ? payload.sources : []
            const sources: MediaSourceItem[] = rawSources.map((src: Record<string, unknown>) => {
              const artHash = typeof src.thumbnailHash === 'string' && src.thumbnailHash ? src.thumbnailHash : undefined
              const artBase64 = typeof src.thumbnailBase64 === 'string' && src.thumbnailBase64 ? src.thumbnailBase64 : undefined
              const artwork = artHash
                ? (artBase64 ? processMediaArtwork(artHash, artBase64) : getCachedMediaArtwork(artHash))
                : undefined

              return {
                id: String(src.id || src.sessionId || src.appId || ''),
                sourceType: (src.sourceType === 'audio-session' ? 'audio-session' : 'media-session') as 'media-session' | 'audio-session',
                appId: String(src.appId || ''),
                appName: String(src.appName || src.app || ''),
                title: String(src.title || 'Active Playback'),
                artist: typeof src.artist === 'string' ? src.artist : '',
                album: src.album ? String(src.album) : undefined,
                thumbnailUrl: artwork?.thumbnailUrl,
                artworkHash: artHash,
                artworkPalette: artwork?.palette,
                status: String(src.status || 'Closed'),
                isPlaying: Boolean(src.isPlaying),
                isAudioActive: Boolean(src.isAudioActive),
                peakLevel: Number(src.peakLevel) || 0,
                positionSec: Number(src.positionSec) || 0,
                durationSec: Number(src.durationSec) || 0,
                canPlay: Boolean(src.canPlay),
                canPause: Boolean(src.canPause),
                canNext: Boolean(src.canNext),
                canPrev: Boolean(src.canPrev),
                canToggle: Boolean(src.canToggle),
                canSeek: Boolean(src.canSeek),
                canVolume: Boolean(src.canVolume),
                appVolume: typeof src.appVolume === 'number' ? src.appVolume : 100,
                isAppMuted: Boolean(src.isAppMuted),
                processId: typeof src.processId === 'number' ? src.processId : undefined,
                lastUpdated: src.lastUpdated ? Number(src.lastUpdated) : Date.now()
              }
            })

            const allSourceIds = sources.map((s) => s.id)
            mediaSessionService.updateSessions(sessions, payload.activeSessionId, allSourceIds)
            audioSessionService.updateOutputs(audioOutputs, payload.volume, payload.isMuted)

            const resolvedActiveId = mediaSessionService.getActiveSessionId() || sources[0]?.id || ''
            const activeSource = sources.find((s) => s.id === resolvedActiveId) || sources[0]
            const activeSession = sessions.find((s) => s.sessionId === resolvedActiveId) || mediaSessionService.getActiveSession()

            const nextState: MediaState = {
              hasSession: sources.length > 0 || sessions.length > 0,
              sources,
              sessions,
              activeSessionId: activeSource?.id ?? resolvedActiveId,
              audioOutputs,
              volume: audioSessionService.getMasterVolume(),
              isMuted: audioSessionService.isMasterMuted(),
              sessionId: activeSource?.id ?? activeSession?.sessionId ?? '',
              isPlaying: activeSource ? activeSource.isPlaying : false,
              title: activeSource ? activeSource.title : 'No media active',
              artist: activeSource ? activeSource.artist : '',
              album: activeSource?.album ?? activeSession?.album,
              thumbnailUrl: activeSource?.thumbnailUrl ?? activeSession?.thumbnailUrl,
              artworkHash: activeSource?.artworkHash ?? activeSession?.artworkHash,
              artworkPalette: activeSource?.artworkPalette ?? activeSession?.artworkPalette,
              durationSec: activeSource ? activeSource.durationSec : 0,
              positionSec: activeSource ? activeSource.positionSec : 0,
              app: activeSource ? activeSource.appName : '',
              status: activeSource ? activeSource.status : 'Closed',
              canPlay: activeSource ? activeSource.canPlay : false,
              canPause: activeSource ? activeSource.canPause : false,
              canNext: activeSource ? activeSource.canNext : false,
              canPrev: activeSource ? activeSource.canPrev : false,
              canToggle: activeSource ? activeSource.canToggle : false,
              canSeek: activeSource ? activeSource.canSeek : false
            }

            if (!isMediaStateEquivalent(currentMedia, nextState)) {
              broadcastMedia(nextState)
            }
          }
        } catch {
          // ignore transient parse error
        }
      }
    })

    daemonProc.on('exit', (code) => {
      console.log(`[is-delulu:media] GSMTC daemon exited with code ${code}`)
      daemonProc = null
      isStarting = false
      if (isStopped || code === 0) {
        consecutiveFailures = 0
        return
      }
      consecutiveFailures++
      if (consecutiveFailures > 5) {
        console.warn('[is-delulu:media] GSMTC daemon failed repeatedly, pausing restarts.')
        return
      }
      const delay = Math.min(30000, 2000 * Math.pow(1.5, consecutiveFailures - 1))
      restartTimer = setTimeout(() => {
        restartTimer = null
        if (!isStopped) startMediaMonitor()
      }, delay)
    })

    daemonProc.on('error', (err) => {
      console.error('[is-delulu:media] Failed to spawn GSMTC daemon:', err)
      daemonProc = null
      isStarting = false
    })
  } catch (err) {
    console.error('[is-delulu:media] Error initiating media monitor:', err)
    daemonProc = null
    isStarting = false
  }
}

export function stopMediaMonitor(): void {
  isStopped = true
  isStarting = false
  if (restartTimer) {
    clearTimeout(restartTimer)
    restartTimer = null
  }
  if (daemonProc) {
    try {
      daemonProc.kill()
    } catch {}
    daemonProc = null
  }
}

let lastCommandTime = 0
let lastCommandAction = ''

export function getMediaState(): MediaState {
  return { ...currentMedia }
}

export function selectMediaSource(sourceId: string): MediaState {
  if (!sourceId) return { ...currentMedia }
  mediaSessionService.selectSession(sourceId)
  const src = currentMedia.sources.find((s) => s.id === sourceId)
  if (!src) {
    return { ...currentMedia }
  }
  const nextState: MediaState = {
    ...currentMedia,
    activeSessionId: src.id,
    sessionId: src.id,
    isPlaying: src.isPlaying,
    title: src.title,
    artist: src.artist,
    album: src.album,
    thumbnailUrl: src.thumbnailUrl,
    artworkHash: src.artworkHash,
    artworkPalette: src.artworkPalette,
    durationSec: src.durationSec,
    positionSec: src.positionSec,
    app: src.appName,
    status: src.status,
    canPlay: src.canPlay,
    canPause: src.canPause,
    canNext: src.canNext,
    canPrev: src.canPrev,
    canToggle: src.canToggle,
    canSeek: src.canSeek
  }
  broadcastMedia(nextState)
  return { ...currentMedia }
}

export function controlMedia(
  action: MediaControlAction,
  value?: number | boolean,
  sessionId?: string,
  processId?: number
): MediaState {
  if (action === 'select-session' && sessionId) {
    return selectMediaSource(sessionId)
  }

  const now = Date.now()
  const targetSessionId = sessionId || currentMedia.activeSessionId
  const targetKey = `${action}:${targetSessionId || 'global'}:${processId || 'none'}`

  // Guard against accidental double-clicks (debounce per action+session by 100ms)
  if (action !== 'volume' && action !== 'app-volume' && action !== 'seek' && targetKey === lastCommandAction && now - lastCommandTime < 100) {
    return { ...currentMedia }
  }
  lastCommandTime = now
  lastCommandAction = targetKey

  // Optimistic UI updates
  if (action === 'volume' && typeof value === 'number') {
    audioSessionService.applyOptimisticMasterVolume(value)
    currentMedia.volume = audioSessionService.getMasterVolume()
    currentMedia.isMuted = audioSessionService.isMasterMuted()
    broadcastMedia(currentMedia)
  } else if (action === 'mute') {
    audioSessionService.applyOptimisticMasterMute(typeof value === 'boolean' ? value : undefined)
    currentMedia.isMuted = audioSessionService.isMasterMuted()
    broadcastMedia(currentMedia)
  } else if (action === 'app-volume' && typeof processId === 'number' && typeof value === 'number') {
    audioSessionService.applyOptimisticAppVolume(processId, value)
    const src = currentMedia.sources.find((s) => s.processId === processId || s.id === targetSessionId)
    if (src) {
      src.appVolume = Math.max(0, Math.min(100, Math.round(value)))
      src.isAppMuted = src.appVolume === 0
    }
    broadcastMedia(currentMedia)
  } else if (action === 'app-mute' && typeof processId === 'number') {
    audioSessionService.applyOptimisticAppMute(processId, typeof value === 'boolean' ? value : undefined)
    const src = currentMedia.sources.find((s) => s.processId === processId || s.id === targetSessionId)
    if (src) {
      src.isAppMuted = typeof value === 'boolean' ? value : !src.isAppMuted
    }
    broadcastMedia(currentMedia)
  } else {
    // Media session transport action
    const updatedSession = mediaSessionService.applyOptimisticTransport(action, targetSessionId, value)
    if (updatedSession) {
      const src = currentMedia.sources.find((s) => s.id === targetSessionId || s.appId === targetSessionId)
      if (src) {
        src.isPlaying = updatedSession.isPlaying
        src.status = updatedSession.status
        src.positionSec = updatedSession.positionSec
      }
      if (updatedSession.sessionId === currentMedia.activeSessionId || !currentMedia.activeSessionId) {
        currentMedia.isPlaying = updatedSession.isPlaying
        currentMedia.status = updatedSession.status
        currentMedia.positionSec = updatedSession.positionSec
      }
      broadcastMedia(currentMedia)
    }
  }

  // Forward command payload to native daemon
  if (daemonProc && daemonProc.stdin && daemonProc.stdin.writable) {
    try {
      const cmdPayload = JSON.stringify({
        action,
        value,
        sessionId: targetSessionId || null,
        processId: processId ?? null
      })
      daemonProc.stdin.write(`${cmdPayload}\n`)
    } catch (err) {
      console.error('[is-delulu:media] Failed to write command to daemon:', err)
    }
  }

  return { ...currentMedia }
}
