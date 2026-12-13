import { dialog, BrowserWindow, nativeImage, app, screen } from 'electron'
import { readdirSync, statSync, existsSync, watch, FSWatcher } from 'fs'
import { stat, readdir, open } from 'fs/promises'
import { join, extname, basename, resolve } from 'path'
import { spawn } from 'child_process'
import { pathToFileURL } from 'url'
import { DesktopWallpaperState, WallpaperItem } from '../../shared/types'
import { getPreferences, updatePreferences } from './preferences'
import {
  extractPaletteFromWallpaper,
  getWindowsWallpaperPath,
  resolveWindowsDesktopWallpaperAsync,
  pauseWallpaperMonitor,
  resumeWallpaperMonitor
} from './wallpaper'
import { getMainWindow } from '../window'

const SUPPORTED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.bmp', '.avif'])

// In-memory LRU thumbnail cache: key = `${filePath}:${mtimeMs}` -> dataUrl
const thumbnailCache = new Map<string, string>()
const MAX_CACHE_ITEMS = 150
// Lightweight LRU metadata cache (resolution + aspect ratio)
const imageMetaCache = new Map<string, { width?: number; height?: number; aspectRatio?: string; exists: boolean }>()
const MAX_META_ITEMS = 600
let deferredPaletteTimer: NodeJS.Timeout | null = null

let activeFolderWatcher: FSWatcher | null = null
let watchedFolderPath = ''
let folderWatchDebounce: NodeJS.Timeout | null = null
let folderChangeListeners: ((folderPath: string) => void)[] = []

export function onWallpaperFolderChange(cb: (folderPath: string) => void): () => void {
  folderChangeListeners.push(cb)
  return () => {
    folderChangeListeners = folderChangeListeners.filter((l) => l !== cb)
  }
}

export function stopWallpaperFolderWatch(): void {
  if (folderWatchDebounce) {
    clearTimeout(folderWatchDebounce)
    folderWatchDebounce = null
  }
  if (activeFolderWatcher) {
    try {
      activeFolderWatcher.close()
    } catch {}
    activeFolderWatcher = null
  }
  watchedFolderPath = ''
}

function watchWallpaperFolder(folderPath: string): void {
  const norm = resolve(folderPath)
  if (watchedFolderPath.toLowerCase() === norm.toLowerCase() && activeFolderWatcher) return
  stopWallpaperFolderWatch()
  if (!existsSync(norm)) return
  try {
    watchedFolderPath = norm
    activeFolderWatcher = watch(norm, () => {
      if (folderWatchDebounce) clearTimeout(folderWatchDebounce)
      folderWatchDebounce = setTimeout(() => {
        for (const cb of folderChangeListeners) {
          try {
            cb(norm)
          } catch {}
        }
      }, 450)
    })
  } catch {
    watchedFolderPath = ''
  }
}

// Rate-limit concurrent thumbnail generation so gallery grids don't block the main event loop
let activeThumbJobs = 0
const thumbWaitQueue: (() => void)[] = []

async function runWithThumbSlot<T>(task: () => Promise<T>): Promise<T> {
  if (activeThumbJobs >= 2) {
    await new Promise<void>((resolve) => thumbWaitQueue.push(resolve))
  }
  activeThumbJobs++
  try {
    return await task()
  } finally {
    activeThumbJobs--
    const next = thumbWaitQueue.shift()
    if (next) next()
  }
}

export type TransitionLifecycleState =
  | 'idle'
  | 'preparing'
  | 'animating'
  | 'applying'
  | 'completed'
  | 'failed'

let transitionState: TransitionLifecycleState = 'idle'
let transitionStartTime = 0
let activeTransitionWin: BrowserWindow | null = null
let latestWallpaperSessionId = 0

const TRANSITION_WATCHDOG_TIMEOUT_MS = 10000 // 10 seconds max duration before auto-recovery
const SET_WALLPAPER_TIMEOUT_MS = 6000 // 6 seconds max for native wallpaper update

function executeWithTimeout<T>(promise: Promise<T>, timeoutMs: number, errorMsg: string): Promise<T> {
  let timer: NodeJS.Timeout
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(errorMsg)), timeoutMs)
  })
  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timer)
  })
}

function resolveWallpaperExePath(): string | null {
  const possiblePaths = [
    join(process.cwd(), 'src/main/services/set-wallpaper.exe'),
    join(app.getAppPath(), 'src/main/services/set-wallpaper.exe'),
    join(app.getAppPath(), 'out/main/services/set-wallpaper.exe'),
    join(__dirname, 'services/set-wallpaper.exe'),
    join(__dirname, 'set-wallpaper.exe')
  ]

  for (const p of possiblePaths) {
    if (existsSync(p)) return p
  }
  return null
}

function resolveWallpaperScriptPath(): string | null {
  const possiblePaths = [
    join(process.cwd(), 'src/main/services/set-wallpaper.ps1'),
    join(process.cwd(), 'scripts/set-wallpaper.ps1'),
    join(app.getAppPath(), 'src/main/services/set-wallpaper.ps1'),
    join(app.getAppPath(), 'scripts/set-wallpaper.ps1'),
    join(__dirname, 'services/set-wallpaper.ps1'),
    join(__dirname, 'set-wallpaper.ps1'),
    join(app.getAppPath(), 'out/main/services/set-wallpaper.ps1')
  ]

  for (const p of possiblePaths) {
    if (existsSync(p)) return p
  }
  return null
}

function executeSetWallpaperPowerShellAsync(filePath: string): Promise<boolean> {
  const scriptPath = resolveWallpaperScriptPath()
  return new Promise<boolean>((resolve) => {
    let settled = false
    let child: any = null

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        if (child) {
          try {
            child.kill()
          } catch {}
        }
        console.warn('[WallpaperGallery] PowerShell wallpaper update timed out after', SET_WALLPAPER_TIMEOUT_MS, 'ms')
        resolve(false)
      }
    }, SET_WALLPAPER_TIMEOUT_MS)

    try {
      if (scriptPath && existsSync(scriptPath)) {
        child = spawn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, '-ImagePath', filePath],
          { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }
        )
      } else {
        const psScript = `
$code = @'
using System;
using System.Runtime.InteropServices;
public class DesktopWallpaper {
    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    public static extern int SystemParametersInfo(int uAction, int uParam, string lpvParam, int fuWinIni);
}
'@
if (-not ([System.Management.Automation.PSTypeName]'DesktopWallpaper').Type) {
    Add-Type -TypeDefinition $code
}
$res = [DesktopWallpaper]::SystemParametersInfo(0x0014, 0, '${filePath.replace(/'/g, "''")}', 0x03)
if ($res -eq 0) { exit 1 }
`
        const buffer = Buffer.from(psScript, 'utf16le')
        const encoded = buffer.toString('base64')
        child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        })
      }

      child.on('close', (code: number) => {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(code === 0)
        }
      })

      child.on('error', (err: any) => {
        console.warn('[WallpaperGallery] PowerShell child error:', err)
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(false)
        }
      })
    } catch (spawnErr) {
      console.warn('[WallpaperGallery] Failed to spawn PowerShell:', spawnErr)
      if (!settled) {
        settled = true
        clearTimeout(timer)
        resolve(false)
      }
    }
  })
}

function executeSetWallpaperAsync(filePath: string): Promise<boolean> {
  const exePath = resolveWallpaperExePath()
  if (exePath && existsSync(exePath)) {
    return new Promise<boolean>((resolve) => {
      let settled = false
      let child: any = null

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true
          if (child) {
            try {
              child.kill()
            } catch {}
          }
          console.warn('[WallpaperGallery] Helper exe timed out, falling back to PowerShell')
          resolve(false)
        }
      }, 5000)

      try {
        child = spawn(exePath, [filePath], {
          stdio: ['ignore', 'ignore', 'ignore'],
          windowsHide: true
        })

        child.on('close', (code: number) => {
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolve(code === 0)
          }
        })

        child.on('error', (err: any) => {
          console.warn('[WallpaperGallery] Helper exe error, falling back:', err)
          if (!settled) {
            settled = true
            clearTimeout(timer)
            resolve(false)
          }
        })
      } catch {
        if (!settled) {
          settled = true
          clearTimeout(timer)
          resolve(false)
        }
      }
    }).then((ok) => {
      if (ok) return true
      return executeSetWallpaperPowerShellAsync(filePath)
    })
  }

  return executeSetWallpaperPowerShellAsync(filePath)
}

function resolveRevealHtmlPath(): string {
  const possiblePaths = [
    join(process.cwd(), 'src/main/services/wallpaper-reveal.html'),
    join(app.getAppPath(), 'src/main/services/wallpaper-reveal.html'),
    join(app.getAppPath(), 'out/main/services/wallpaper-reveal.html'),
    join(__dirname, 'services/wallpaper-reveal.html'),
    join(__dirname, 'wallpaper-reveal.html')
  ]

  for (const p of possiblePaths) {
    if (existsSync(p)) return p
  }
  return join(__dirname, 'wallpaper-reveal.html')
}

/**
 * Scans a folder for supported wallpaper images.
 */
export function scanWallpaperFolder(folderPath: string): WallpaperItem[] {
  if (!folderPath || !existsSync(folderPath)) return []

  try {
    const stat = statSync(folderPath)
    if (!stat.isDirectory()) return []

    const entries = readdirSync(folderPath, { withFileTypes: true })
    const items: WallpaperItem[] = []

    for (const entry of entries) {
      if (!entry.isFile()) continue
      const ext = extname(entry.name).toLowerCase()
      if (!SUPPORTED_EXTENSIONS.has(ext)) continue

      const fullPath = join(folderPath, entry.name)
      try {
        const fileStat = statSync(fullPath)
        if (fileStat.size <= 0) continue

        items.push({
          id: `${fullPath}:${fileStat.mtimeMs}`,
          name: basename(entry.name, ext),
          fileName: entry.name,
          filePath: fullPath,
          fileSize: fileStat.size,
          modifiedTime: fileStat.mtimeMs
        })
      } catch {
        // Skip unreadable files
      }
    }

    // Natural alphabetical sort
    items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    return items
  } catch (err) {
    console.warn('[WallpaperGallery] Failed to scan directory:', err)
    return []
  }
}

function formatAspectRatio(w: number, h: number): string {
  if (!w || !h) return ''
  const ratio = w / h
  const known: [number, string][] = [
    [16 / 9, '16:9'],
    [16 / 10, '16:10'],
    [21 / 9, '21:9'],
    [32 / 9, '32:9'],
    [3 / 2, '3:2'],
    [4 / 3, '4:3'],
    [5 / 4, '5:4'],
    [1, '1:1'],
    [9 / 16, '9:16'],
    [9 / 19.5, '9:19.5']
  ]
  for (const [val, label] of known) {
    if (Math.abs(ratio - val) < 0.025) return label
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))
  const d = gcd(w, h)
  const rw = Math.round(w / d)
  const rh = Math.round(h / d)
  if (rw <= 24 && rh <= 24) return `${rw}:${rh}`
  return `${ratio.toFixed(2)}:1`
}

function parseImageDimensionsFromBuffer(buf: Buffer, ext: string): { width: number; height: number } | null {
  try {
    if (ext === '.png' && buf.length >= 24 && buf.toString('ascii', 1, 4) === 'PNG') {
      const width = buf.readUInt32BE(16)
      const height = buf.readUInt32BE(20)
      if (width > 0 && height > 0) return { width, height }
    }

    if (ext === '.bmp' && buf.length >= 26 && buf.toString('ascii', 0, 2) === 'BM') {
      const width = buf.readInt32LE(18)
      const height = Math.abs(buf.readInt32LE(22))
      if (width > 0 && height > 0) return { width, height }
    }

    if ((ext === '.jpg' || ext === '.jpeg') && buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2
      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) {
          i++
          continue
        }
        const marker = buf[i + 1]
        if (marker === 0xd9 || marker === 0xda) break
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          const height = buf.readUInt16BE(i + 5)
          const width = buf.readUInt16BE(i + 7)
          if (width > 0 && height > 0) return { width, height }
        }
        const segLen = buf.readUInt16BE(i + 2)
        if (segLen < 2) break
        i += 2 + segLen
      }
    }

    if (ext === '.webp' && buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16)
      if (chunk === 'VP8X' && buf.length >= 30) {
        const wMinus1 = buf[24] | (buf[25] << 8) | (buf[26] << 16)
        const hMinus1 = buf[27] | (buf[28] << 8) | (buf[29] << 16)
        return { width: wMinus1 + 1, height: hMinus1 + 1 }
      }
      if (chunk === 'VP8 ' && buf.length >= 30) {
        const width = buf.readUInt16LE(26) & 0x3fff
        const height = buf.readUInt16LE(28) & 0x3fff
        if (width > 0 && height > 0) return { width, height }
      }
      if (chunk === 'VP8L' && buf.length >= 25) {
        const bits = buf.readUInt32LE(21)
        const width = (bits & 0x3fff) + 1
        const height = ((bits >> 14) & 0x3fff) + 1
        if (width > 0 && height > 0) return { width, height }
      }
    }
  } catch {
    // fallback handled by caller
  }
  return null
}

/**
 * Lightweight asynchronous image dimension & aspect-ratio lookup using header reads.
 */
export async function getWallpaperImageMetaAsync(
  filePath: string
): Promise<{ width?: number; height?: number; aspectRatio?: string; exists: boolean }> {
  if (!filePath) return { exists: false }
  try {
    const fileStat = await stat(filePath)
    if (!fileStat.isFile() || fileStat.size <= 0) return { exists: false }
    const cacheKey = `${filePath}:${fileStat.mtimeMs}`
    if (imageMetaCache.has(cacheKey)) {
      return imageMetaCache.get(cacheKey)!
    }

    const ext = extname(filePath).toLowerCase()
    let dims: { width: number; height: number } | null = null
    let fh: Awaited<ReturnType<typeof open>> | null = null
    try {
      fh = await open(filePath, 'r')
      const headerBuf = Buffer.alloc(65536)
      const { bytesRead } = await fh.read(headerBuf, 0, headerBuf.length, 0)
      dims = parseImageDimensionsFromBuffer(headerBuf.subarray(0, bytesRead), ext)
    } finally {
      if (fh) await fh.close()
    }

    if (!dims) {
      const img = nativeImage.createFromPath(filePath)
      if (!img.isEmpty()) {
        const sz = img.getSize()
        if (sz.width > 0 && sz.height > 0) dims = sz
      }
    }

    const meta = dims
      ? {
          width: dims.width,
          height: dims.height,
          aspectRatio: formatAspectRatio(dims.width, dims.height),
          exists: true
        }
      : { exists: true }

    if (imageMetaCache.size >= MAX_META_ITEMS) {
      const firstKey = imageMetaCache.keys().next().value
      if (firstKey) imageMetaCache.delete(firstKey)
    }
    imageMetaCache.set(cacheKey, meta)
    return meta
  } catch {
    return { exists: false }
  }
}

/**
 * Non-blocking asynchronous folder scan with path deduplication and yielding across large directories.
 */
export async function scanWallpaperFolderAsync(folderPath: string): Promise<WallpaperItem[]> {
  if (!folderPath) return []
  try {
    const dirStat = await stat(folderPath)
    if (!dirStat.isDirectory()) return []

    const entries = await readdir(folderPath, { withFileTypes: true })
    const items: WallpaperItem[] = []
    const seenPaths = new Set<string>()
    const BATCH_SIZE = 48

    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
      const slice = entries.slice(i, i + BATCH_SIZE)
      const results = await Promise.all(
        slice.map(async (entry) => {
          if (!entry.isFile()) return null
          const ext = extname(entry.name).toLowerCase()
          if (!SUPPORTED_EXTENSIONS.has(ext)) return null
          const fullPath = resolve(join(folderPath, entry.name))
          const normKey = fullPath.toLowerCase()
          if (seenPaths.has(normKey)) return null
          seenPaths.add(normKey)
          try {
            const fileStat = await stat(fullPath)
            if (fileStat.size <= 0) return null
            return {
              id: `${fullPath}:${fileStat.mtimeMs}`,
              name: basename(entry.name, ext),
              fileName: entry.name,
              filePath: fullPath,
              fileSize: fileStat.size,
              modifiedTime: fileStat.mtimeMs
            } as WallpaperItem
          } catch {
            return null
          }
        })
      )
      for (const item of results) {
        if (item) items.push(item)
      }
      if (i + BATCH_SIZE < entries.length) {
        await new Promise<void>((r) => setImmediate(r))
      }
    }

    items.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))
    return items
  } catch (err) {
    console.warn('[WallpaperGallery] Failed async directory scan:', err)
    return []
  }
}

/**
 * Generates or retrieves a lightweight base64 thumbnail for a wallpaper image.
 */
export function getWallpaperThumbnail(filePath: string): string | null {
  if (!filePath || !existsSync(filePath)) return null

  try {
    const ext = extname(filePath).toLowerCase()
    const isTranscoded = basename(filePath).toLowerCase() === 'transcodedwallpaper'
    if (!isTranscoded && !SUPPORTED_EXTENSIONS.has(ext)) return null

    const stat = statSync(filePath)
    const cacheKey = `${filePath}:${stat.mtimeMs}`

    if (thumbnailCache.has(cacheKey)) {
      return thumbnailCache.get(cacheKey)!
    }

    const img = nativeImage.createFromPath(filePath)
    if (img.isEmpty()) return null

    const size = img.getSize()
    if (size.width === 0 || size.height === 0) return null

    // Target thumbnail max bounds: 360x225 (16:10 / 16:9 ratio)
    const maxW = 360
    const maxH = 225
    const scale = Math.min(maxW / size.width, maxH / size.height, 1)
    const targetW = Math.max(1, Math.round(size.width * scale))
    const targetH = Math.max(1, Math.round(size.height * scale))

    const thumb = img.resize({ width: targetW, height: targetH, quality: 'good' })
    const dataUrl = thumb.toDataURL()

    if (thumbnailCache.size >= MAX_CACHE_ITEMS) {
      const firstKey = thumbnailCache.keys().next().value
      if (firstKey) thumbnailCache.delete(firstKey)
    }

    thumbnailCache.set(cacheKey, dataUrl)
    return dataUrl
  } catch (err) {
    console.warn('[WallpaperGallery] Error generating thumbnail for:', filePath, err)
    return null
  }
}

/**
 * Asynchronous, concurrency-limited thumbnail helper that prefers OS native shell thumbnails
 * so loading large wallpaper folders does not block the main thread.
 */
export async function getWallpaperThumbnailAsync(filePath: string): Promise<string | null> {
  if (!filePath) return null
  const ext = extname(filePath).toLowerCase()
  const isTranscoded = basename(filePath).toLowerCase() === 'transcodedwallpaper'
  if (!isTranscoded && !SUPPORTED_EXTENSIONS.has(ext)) return null

  return runWithThumbSlot(async () => {
    try {
      const fileStat = await stat(filePath)
      const cacheKey = `${filePath}:${fileStat.mtimeMs}`
      if (thumbnailCache.has(cacheKey)) {
        return thumbnailCache.get(cacheKey)!
      }

      if (typeof nativeImage.createThumbnailFromPath === 'function') {
        try {
          const thumb = await nativeImage.createThumbnailFromPath(filePath, { width: 360, height: 225 })
          if (thumb && !thumb.isEmpty()) {
            const dataUrl = thumb.toDataURL()
            if (thumbnailCache.size >= MAX_CACHE_ITEMS) {
              const firstKey = thumbnailCache.keys().next().value
              if (firstKey) thumbnailCache.delete(firstKey)
            }
            thumbnailCache.set(cacheKey, dataUrl)
            return dataUrl
          }
        } catch {
          // Fall back to direct decode on next event-loop tick
        }
      }

      await new Promise<void>((resolve) => setImmediate(resolve))
      return getWallpaperThumbnail(filePath)
    } catch {
      return null
    }
  })
}

/**
 * Opens native Windows folder picker dialog and returns scanned images without reordering or freezing main thread.
 */
export async function selectWallpaperFolder(window?: BrowserWindow | null): Promise<{
  canceled: boolean
  folderPath?: string
  images?: WallpaperItem[]
  error?: string
}> {
  try {
    const parentWin = window || getMainWindow() || undefined
    const prefs = getPreferences()
    const defaultPath =
      prefs.wallpaperFolderPath && existsSync(prefs.wallpaperFolderPath)
        ? prefs.wallpaperFolderPath
        : undefined

    const result = await dialog.showOpenDialog(parentWin as BrowserWindow, {
      title: 'Select Wallpaper Collection Folder',
      properties: ['openDirectory', 'dontAddToRecent'],
      defaultPath
    })

    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true }
    }

    const folderPath = resolve(result.filePaths[0])
    updatePreferences({ wallpaperFolderPath: folderPath })
    watchWallpaperFolder(folderPath)

    const images = await scanWallpaperFolderAsync(folderPath)
    return {
      canceled: false,
      folderPath,
      images
    }
  } catch (err) {
    console.error('[WallpaperGallery] Error opening folder dialog:', err)
    return { canceled: false, error: String(err) }
  }
}

/**
 * Gets wallpaper images asynchronously from the saved folder or an explicit folder path,
 * preserving natural alphabetical ordering.
 */
export async function getSavedWallpaperImages(customFolder?: string): Promise<{
  success: boolean
  folderPath: string | null
  images: WallpaperItem[]
  error?: string
}> {
  try {
    const prefs = getPreferences()
    const targetFolder = customFolder || prefs.wallpaperFolderPath

    if (!targetFolder) {
      stopWallpaperFolderWatch()
      return { success: true, folderPath: null, images: [] }
    }

    const resolvedFolder = resolve(targetFolder)
    if (!existsSync(resolvedFolder)) {
      stopWallpaperFolderWatch()
      return {
        success: false,
        folderPath: resolvedFolder,
        images: [],
        error: 'The saved wallpaper folder no longer exists or is inaccessible.'
      }
    }

    watchWallpaperFolder(resolvedFolder)
    const images = await scanWallpaperFolderAsync(resolvedFolder)
    return { success: true, folderPath: resolvedFolder, images }
  } catch (err) {
    return { success: false, folderPath: null, images: [], error: String(err) }
  }
}

/**
 * Applies the selected wallpaper image as the Windows desktop wallpaper with a circular reveal transition.
 * Preserves the previous wallpaper as the background base layer so no gray frames or gaps appear.
 */
export async function applyWallpaperAsDesktop(
  filePath: string
): Promise<{ success: boolean; message?: string }> {
  if (!filePath || !existsSync(filePath)) {
    return { success: false, message: 'Wallpaper file does not exist.' }
  }

  const now = Date.now()
  if (transitionState !== 'idle') {
    // If the transition has been running longer than the watchdog limit, auto-recover from stale state
    if (now - transitionStartTime > TRANSITION_WATCHDOG_TIMEOUT_MS) {
      console.warn(
        `[WallpaperGallery] Recovering from stale transition state "${transitionState}" (${now - transitionStartTime}ms old)`
      )
      cleanUpActiveOverlay()
      transitionState = 'idle'
    } else {
      return { success: false, message: 'A wallpaper transition is already in progress.' }
    }
  }

  // Safely clean up any leftover overlay window from earlier calls
  cleanUpActiveOverlay()

  const sessionId = ++latestWallpaperSessionId
  transitionState = 'preparing'
  transitionStartTime = Date.now()
  pauseWallpaperMonitor()

  let transitionSucceeded = false
  let overlayWin: BrowserWindow | null = null

  try {
    const mainWindow = getMainWindow()
    const targetDisplay =
      mainWindow && !mainWindow.isDestroyed()
        ? screen.getDisplayMatching(mainWindow.getBounds())
        : screen.getPrimaryDisplay()

    const { x, y, width, height } = targetDisplay.bounds

    // 1. Resolve current wallpaper for base layer (preserves previous wallpaper during reveal)
    const currentWallpaperPath = getCurrentDesktopWallpaper() || getPreferences().selectedWallpaperPath
    let oldWallpaperUrl: string | null = null
    if (currentWallpaperPath && existsSync(currentWallpaperPath)) {
      try {
        oldWallpaperUrl = pathToFileURL(currentWallpaperPath).toString()
      } catch {}
    }
    const newWallpaperUrl = pathToFileURL(filePath).toString()

    // 2. Create non-interactive full-screen transition overlay window
    overlayWin = new BrowserWindow({
      x,
      y,
      width,
      height,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      skipTaskbar: true,
      focusable: false,
      show: false,
      type: 'toolbar',
      webPreferences: {
        webSecurity: false,
        sandbox: false,
        contextIsolation: false,
        backgroundThrottling: false // Prevents Chromium from throttling requestAnimationFrame
      }
    })

    activeTransitionWin = overlayWin

    // Natively applies WS_EX_TRANSPARENT, allowing mouse clicks and moves to pass straight through
    overlayWin.setIgnoreMouseEvents(true)

    const htmlPath = resolveRevealHtmlPath()
    if (!existsSync(htmlPath)) {
      throw new Error('Reveal transition template not found')
    }

    await overlayWin.loadFile(htmlPath)

    // 3. Preload and decode both wallpapers, and pre-render Frame 0 (100% old wallpaper)
    transitionState = 'preparing'
    const prepareScript = `
      if (window.prepareTransition) {
        window.prepareTransition(${JSON.stringify(newWallpaperUrl)}, ${JSON.stringify(oldWallpaperUrl)});
      } else if (window.setImage) {
        window.setImage(${JSON.stringify(newWallpaperUrl)});
      } else {
        Promise.resolve({ success: true });
      }
    `
    const prepRes = await executeWithTimeout(
      overlayWin.webContents.executeJavaScript(prepareScript),
      5000,
      'Wallpaper image preloading timed out'
    )
    if (prepRes && prepRes.success === false) {
      throw new Error(prepRes.error || 'Failed to preload wallpaper image')
    }

    // 4. Reveal overlay without stealing focus. Frame 0 (old wallpaper) is already drawn!
    overlayWin.showInactive()

    // Ensure island window remains top-level
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.moveTop()
    }

    // 5. Trigger expanding circular reveal animation (target: 800ms)
    // Runs at full GPU refresh rate (140+ FPS) via WebGL shader without CPU raster spikes
    transitionState = 'animating'
    await executeWithTimeout(
      overlayWin.webContents.executeJavaScript(
        'window.startAnimation ? window.startAnimation(800) : Promise.resolve(true)'
      ),
      4000,
      'Wallpaper reveal animation timed out'
    )

    // 6. The circular reveal has completely covered the display (100% opaque new wallpaper).
    // Now coordinate the native Windows desktop wallpaper update underneath.
    // Explorer/DWM updating underneath is completely seamless because the overlay covers 100% of the display.
    transitionState = 'applying'
    const wallpaperApplied = await executeSetWallpaperAsync(filePath)
    if (!wallpaperApplied) {
      throw new Error('Native Windows wallpaper API failed to apply image')
    }

    // 7. Success! Commit new wallpaper
    transitionState = 'completed'
    transitionSucceeded = true
    updatePreferences({ selectedWallpaperPath: filePath })

    return { success: true, message: 'Desktop wallpaper updated successfully.' }
  } catch (err) {
    console.warn('[WallpaperGallery] Visual transition failed or timed out, executing direct native fallback:', err)
    cleanUpActiveOverlay()
    try {
      const fallbackApplied = await executeSetWallpaperAsync(filePath)
      if (fallbackApplied) {
        transitionSucceeded = true
        transitionState = 'completed'
        updatePreferences({ selectedWallpaperPath: filePath })
        return { success: true, message: 'Wallpaper applied via direct native fallback.' }
      }
    } catch (fallbackErr) {
      console.error('[WallpaperGallery] Direct native wallpaper fallback also failed:', fallbackErr)
    }

    transitionState = 'failed'
    console.error('[WallpaperGallery] Failed to set desktop wallpaper with transition:', err)
    return {
      success: false,
      message: `Failed to set wallpaper: ${err instanceof Error ? err.message : String(err)}`
    }
  } finally {
    // 8. GUARANTEED TERMINAL CLEANUP in all paths (success, failure, timeout, or cancellation)
    cleanUpActiveOverlay()

    if (transitionSucceeded) {
      resumeWallpaperMonitor(filePath)
      // Defer palette extraction slightly so main thread and renderer stay completely idle during wrap-up
      if (deferredPaletteTimer) clearTimeout(deferredPaletteTimer)
      deferredPaletteTimer = setTimeout(() => {
        deferredPaletteTimer = null
        if (sessionId !== latestWallpaperSessionId) return
        const prefs = getPreferences()
        const win = getMainWindow()
        if (prefs.accentMode === 'wallpaper' && win && !win.isDestroyed()) {
          const palette = extractPaletteFromWallpaper(filePath)
          if (palette) {
            win.webContents.send('theme:accent-updated', palette)
          }
        }
      }, 50)
    } else {
      resumeWallpaperMonitor()
    }

    transitionState = 'idle'
  }
}

/**
 * Ensures any active transition overlay window is safely destroyed.
 */
function cleanUpActiveOverlay(): void {
  if (activeTransitionWin && !activeTransitionWin.isDestroyed()) {
    try {
      activeTransitionWin.destroy()
    } catch {}
  }
  activeTransitionWin = null
}

/**
 * Ensures any active transition overlay is cleaned up immediately and state reset to idle.
 */
export function cleanUpWallpaperTransition(): void {
  if (deferredPaletteTimer) {
    clearTimeout(deferredPaletteTimer)
    deferredPaletteTimer = null
  }
  cleanUpActiveOverlay()
  transitionState = 'idle'
  resumeWallpaperMonitor()
}

/**
 * Returns current transition lifecycle state.
 */
export function getWallpaperTransitionState(): TransitionLifecycleState {
  return transitionState
}

/**
 * Returns the currently active Windows desktop wallpaper path (authoritative OS source of truth).
 */
export function getCurrentDesktopWallpaper(): string | null {
  return getWindowsWallpaperPath()
}

/**
 * Resolves full authoritative metadata for the currently active Windows desktop wallpaper,
 * including resolution and aspect ratio even if outside the current gallery folder.
 */
export async function getDesktopWallpaperState(): Promise<DesktopWallpaperState> {
  const { filePath, source } = await resolveWindowsDesktopWallpaperAsync()
  if (!filePath || !existsSync(filePath)) {
    return { filePath: null, item: null, source }
  }

  try {
    const resolved = resolve(filePath)
    const st = await stat(resolved)
    const ext = extname(resolved).toLowerCase()
    const meta = await getWallpaperImageMetaAsync(resolved)
    const baseName = basename(resolved, ext) || 'Desktop Wallpaper'
    const item: WallpaperItem = {
      id: `${resolved}:${st.mtimeMs}`,
      name: baseName,
      fileName: basename(resolved) || 'Current Desktop Wallpaper',
      filePath: resolved,
      fileSize: st.size,
      modifiedTime: st.mtimeMs,
      width: meta.width,
      height: meta.height,
      aspectRatio: meta.aspectRatio
    }
    return { filePath: resolved, item, source }
  } catch {
    return { filePath, item: null, source }
  }
}
