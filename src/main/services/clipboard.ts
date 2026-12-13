import { app, clipboard, nativeImage } from 'electron'
import { ChildProcessWithoutNullStreams, execFile, spawn } from 'child_process'
import { createHash } from 'crypto'
import * as fs from 'fs'
import * as path from 'path'
import { ClipboardItem } from '../../shared/types'
import { getPreferences } from './preferences'

const MAX_HISTORY = 50
const THUMB_MAX_DIM = 160

let storageDir: string | null = null
let historyFilePath: string | null = null
let initialized = false

let clipboardHistory: ClipboardItem[] = []
let daemonProc: ChildProcessWithoutNullStreams | null = null
let monitorActive = false
let daemonRestartCount = 0
let restartTimer: NodeJS.Timeout | null = null
let stdoutBuffer = ''

let ignoreNextSha = ''
let ignoreUntil = 0
let changeListeners: ((items: ClipboardItem[]) => void)[] = []

function resolveStoragePaths(customDir?: string): { dir: string; historyFile: string; imagesDir: string; thumbsDir: string } {
  const dir =
    customDir ||
    storageDir ||
    path.join(app?.getPath ? app.getPath('userData') : process.cwd(), 'clipboard-history')
  return {
    dir,
    historyFile: path.join(dir, 'history.json'),
    imagesDir: path.join(dir, 'images'),
    thumbsDir: path.join(dir, 'thumbs')
  }
}

function ensureStorageDirs(): { dir: string; historyFile: string; imagesDir: string; thumbsDir: string } {
  const paths = resolveStoragePaths()
  storageDir = paths.dir
  historyFilePath = paths.historyFile
  fs.mkdirSync(paths.dir, { recursive: true })
  fs.mkdirSync(paths.imagesDir, { recursive: true })
  fs.mkdirSync(paths.thumbsDir, { recursive: true })
  return paths
}

let persistHistoryTimer: NodeJS.Timeout | null = null
let pendingHistoryWrite: Promise<void> = Promise.resolve()

async function writeHistoryNow(): Promise<void> {
  try {
    const { historyFile } = ensureStorageDirs()
    const tempFile = `${historyFile}.tmp`
    // Never serialize full-res base64 imageDataUrl into history.json; keep imagePath + compact thumbnailDataUrl
    const sanitized = clipboardHistory.map((item) => {
      if (item.type === 'image' && item.imagePath) {
        const copy = { ...item }
        delete copy.imageDataUrl
        return copy
      }
      return item
    })
    await fs.promises.writeFile(tempFile, JSON.stringify(sanitized, null, 2), 'utf-8')
    await fs.promises.rename(tempFile, historyFile)
  } catch (err) {
    console.warn('[Clipboard] Failed to persist clipboard history:', err)
  }
}

function persistHistory(immediate = false): void {
  if (persistHistoryTimer) {
    clearTimeout(persistHistoryTimer)
    persistHistoryTimer = null
  }
  if (immediate) {
    pendingHistoryWrite = pendingHistoryWrite.then(writeHistoryNow)
    return
  }
  persistHistoryTimer = setTimeout(() => {
    persistHistoryTimer = null
    pendingHistoryWrite = pendingHistoryWrite.then(writeHistoryNow)
  }, 200)
}

export function flushClipboardPersistence(): void {
  if (persistHistoryTimer) {
    clearTimeout(persistHistoryTimer)
    persistHistoryTimer = null
    try {
      const { historyFile } = ensureStorageDirs()
      const tempFile = `${historyFile}.tmp`
      const sanitized = clipboardHistory.map((item) => {
        if (item.type === 'image' && item.imagePath) {
          const copy = { ...item }
          delete copy.imageDataUrl
          return copy
        }
        return item
      })
      fs.writeFileSync(tempFile, JSON.stringify(sanitized, null, 2), 'utf-8')
      fs.renameSync(tempFile, historyFile)
    } catch {}
  }
}

function deleteItemAssets(item: ClipboardItem): void {
  const { thumbsDir } = resolveStoragePaths()
  if (item.imagePath) {
    try {
      if (fs.existsSync(item.imagePath)) {
        fs.unlinkSync(item.imagePath)
      }
    } catch {
      // ignore cleanup failure
    }
  }
  if (item.id) {
    const thumbFile = path.join(thumbsDir, `${item.id}.png`)
    try {
      if (fs.existsSync(thumbFile)) {
        fs.unlinkSync(thumbFile)
      }
    } catch {
      // ignore cleanup failure
    }
  }
}

export function initClipboardStorage(customDir?: string): void {
  if (initialized && !customDir) return
  if (customDir) {
    storageDir = customDir
  }
  const { historyFile, thumbsDir } = ensureStorageDirs()
  historyFilePath = historyFile
  clipboardHistory = []

  try {
    if (fs.existsSync(historyFile)) {
      const raw = fs.readFileSync(historyFile, 'utf-8')
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') continue
          if (entry.type === 'image') {
            if (entry.imagePath && !fs.existsSync(entry.imagePath)) {
              // Original image file missing on disk; drop orphan entry cleanly
              continue
            }
            if (!entry.thumbnailDataUrl) {
              const thumbFile = path.join(thumbsDir, `${entry.id}.png`)
              if (fs.existsSync(thumbFile)) {
                const buf = fs.readFileSync(thumbFile)
                entry.thumbnailDataUrl = `data:image/png;base64,${buf.toString('base64')}`
              }
            }
          }
          clipboardHistory.push(entry as ClipboardItem)
        }
      }
    }
  } catch (err) {
    console.warn('[Clipboard] Failed to load persisted history:', err)
    clipboardHistory = []
  }

  initialized = true
}

export function isSensitiveContent(text: string): boolean {
  if (!text || typeof text !== 'string') return false
  const trimmed = text.trim()
  if (trimmed.length < 8) return false

  // Private keys or certificates
  if (/-----BEGIN [A-Z ]+KEY-----/i.test(trimmed)) {
    return true
  }

  // API keys and bearer tokens
  if (
    /(?:ghp_[a-zA-Z0-9]{20,}|sk_live_[0-9a-zA-Z]{20,}|sk_test_[0-9a-zA-Z]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9a-zA-Z]{10,})/i.test(
      trimmed
    )
  ) {
    return true
  }

  // Bearer authentication tokens or JWTs
  if (
    /Bearer\s+[a-zA-Z0-9_\-\.]{20,}/i.test(trimmed) ||
    /eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]+/i.test(trimmed)
  ) {
    return true
  }

  // Key-value credential definitions: e.g. "password: MyPass123" or "api_key=xyz"
  if (/(?:password|passwd|secret|api[_-]?key|access_token)\s*[:=]\s*\S+/i.test(trimmed)) {
    return true
  }

  // Credit card numbers (standard Luhn-valid format structures)
  if (
    /\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3(?:0[0-5]|[68][0-9])[0-9]{11}|6(?:011|5[0-9]{2})[0-9]{12})\b/.test(
      trimmed.replace(/[\s-]/g, '')
    )
  ) {
    return true
  }

  return false
}

function sha256Text(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex')
}

function sha256Buffer(input: Buffer): string {
  return createHash('sha256').update(input).digest('hex')
}

function detectType(text: string): 'url' | 'code' | 'text' {
  const trimmed = text.trim()
  if (/^https?:\/\/[^\s$.?#].[^\s]*$/i.test(trimmed)) {
    return 'url'
  }
  if (
    /(?:function|const|let|var|class|import|export|def |return |=>|[{}\[\];]|<\/?[a-z][\s\S]*>)/.test(
      trimmed
    ) &&
    (trimmed.includes('\n') || trimmed.includes('{') || trimmed.includes(';'))
  ) {
    return 'code'
  }
  return 'text'
}

function createTextClipboardItem(text: string, sha256?: string): ClipboardItem {
  const trimmed = text.trim()
  const preview = trimmed.length > 120 ? trimmed.slice(0, 117) + '...' : trimmed

  return {
    id: `clip-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    text,
    preview,
    timestamp: Date.now(),
    type: detectType(trimmed),
    charCount: text.length,
    sha256: sha256 || sha256Text(`text:${text}`)
  }
}

function createFilesClipboardItem(
  files: string[],
  fileCount: number,
  totalBytes: number,
  sha256?: string
): ClipboardItem {
  const firstName = files[0] ? path.basename(files[0]) : 'Copied files'
  const preview =
    fileCount > 1 ? `${firstName} (+${fileCount - 1} more)` : firstName
  const text = files.join('\n')

  return {
    id: `clip-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
    text,
    preview,
    timestamp: Date.now(),
    type: 'files',
    charCount: text.length,
    files,
    fileCount,
    totalBytes,
    sha256: sha256 || sha256Text(`files:${files.join('|')}`)
  }
}

function formatImageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 102.4) / 10} KB`
  return `${Math.round(bytes / (1024 * 102.4)) / 10} MB`
}

function createImageClipboardItem(params: {
  id?: string
  imagePath?: string
  thumbnailDataUrl?: string
  imageDataUrl?: string
  width: number
  height: number
  bytes: number
  sourceFormat?: string
  sha256: string
}): ClipboardItem {
  const id = params.id || `img-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`
  const preview = `Image ${params.width}x${params.height} (${formatImageBytes(params.bytes)})`

  return {
    id,
    text: preview,
    preview,
    timestamp: Date.now(),
    type: 'image',
    charCount: 0,
    imagePath: params.imagePath,
    thumbnailDataUrl: params.thumbnailDataUrl,
    imageDataUrl: params.imageDataUrl,
    imageWidth: params.width,
    imageHeight: params.height,
    imageBytes: params.bytes,
    sourceFormat: params.sourceFormat,
    sha256: params.sha256
  }
}

function enforceHistoryLimit(): void {
  while (clipboardHistory.length > MAX_HISTORY) {
    // Prefer evicting the oldest unpinned item
    let evictIdx = -1
    for (let i = clipboardHistory.length - 1; i >= 0; i--) {
      if (!clipboardHistory[i].pinned) {
        evictIdx = i
        break
      }
    }
    if (evictIdx === -1) {
      // All items are pinned; keep them safely
      break
    }
    const [removed] = clipboardHistory.splice(evictIdx, 1)
    if (removed) deleteItemAssets(removed)
  }
}

function isSelfCopyMatch(sha: string): boolean {
  if (!sha || !ignoreNextSha) return false
  if (Date.now() > ignoreUntil) {
    ignoreNextSha = ''
    return false
  }
  if (sha === ignoreNextSha) {
    ignoreNextSha = ''
    return true
  }
  return false
}

function insertOrBumpItem(item: ClipboardItem, isSeedEvent: boolean): boolean {
  const sha = item.sha256 || ''
  if (isSelfCopyMatch(sha)) {
    // Remove newly created temp asset if duplicate of an existing item
    if (item.type === 'image' && item.imagePath) {
      const hasExisting = clipboardHistory.some((existing) => existing.sha256 === sha)
      if (hasExisting) deleteItemAssets(item)
    }
    return false
  }

  const existingIdx = sha
    ? clipboardHistory.findIndex((existing) => existing.sha256 === sha)
    : clipboardHistory.findIndex(
        (existing) => existing.type === item.type && existing.text === item.text
      )

  if (existingIdx === 0) {
    // Already at top of history (common on initial seed or repeated OS notifications)
    if (item.type === 'image' && item.imagePath && clipboardHistory[0].imagePath !== item.imagePath) {
      deleteItemAssets(item)
    }
    return false
  }

  if (existingIdx > 0) {
    // Existing item moved to top — preserve pinned state and original saved image asset
    if (isSeedEvent) {
      // On startup seed, if this item is already recorded anywhere in history, don't reorder old history
      if (item.type === 'image' && item.imagePath && clipboardHistory[existingIdx].imagePath !== item.imagePath) {
        deleteItemAssets(item)
      }
      return false
    }
    const existing = clipboardHistory.splice(existingIdx, 1)[0]
    if (item.type === 'image' && item.imagePath && existing.imagePath && existing.imagePath !== item.imagePath) {
      deleteItemAssets(item)
    }
    existing.timestamp = Date.now()
    clipboardHistory.unshift(existing)
    persistHistory()
    return true
  }

  clipboardHistory.unshift(item)
  enforceHistoryLimit()
  persistHistory()
  return true
}

interface DaemonClipboardEvent {
  event: 'status' | 'clipboard'
  status?: string
  detail?: string
  kind?: 'text' | 'image' | 'files'
  id?: string
  seq?: number
  seed?: boolean
  text?: string
  imagePath?: string
  thumbnailDataUrl?: string
  width?: number
  height?: number
  bytes?: number
  sourceFormat?: string
  files?: string[]
  fileCount?: number
  totalBytes?: number
  sha256?: string
}

function handleDaemonEvent(ev: DaemonClipboardEvent): void {
  if (!ev || typeof ev !== 'object') return

  if (ev.event === 'status') {
    if (ev.status === 'listener_failed' || ev.status === 'capture_error' || ev.status === 'image_decode_error') {
      console.warn(`[Clipboard:daemon] ${ev.status}: ${ev.detail || ''}`)
    } else if (ev.status === 'ready') {
      console.info(`[Clipboard:daemon] Ready (${ev.detail || 'WM_CLIPBOARDUPDATE active'}, seq=${ev.seq ?? 0})`)
    }
    return
  }

  if (ev.event !== 'clipboard') return
  const prefs = getPreferences()
  if (prefs.integrations?.clipboard === false) return

  const isSeed = Boolean(ev.seed)

  if (ev.kind === 'text' && typeof ev.text === 'string' && ev.text.trim().length > 0) {
    if (prefs.clipboardPrivacy?.excludeSensitive !== false && isSensitiveContent(ev.text)) {
      console.info('[Clipboard] Skipped capturing sensitive text content')
      return
    }
    const item = createTextClipboardItem(ev.text, ev.sha256)
    if (insertOrBumpItem(item, isSeed)) {
      notifyListeners()
    }
    return
  }

  if (ev.kind === 'image' && ev.width && ev.height && ev.sha256) {
    const item = createImageClipboardItem({
      id: ev.id,
      imagePath: ev.imagePath,
      thumbnailDataUrl: ev.thumbnailDataUrl,
      width: ev.width,
      height: ev.height,
      bytes: ev.bytes || 0,
      sourceFormat: ev.sourceFormat,
      sha256: ev.sha256
    })
    console.info(
      `[Clipboard] Captured image ${item.imageWidth}x${item.imageHeight} (${formatImageBytes(item.imageBytes || 0)}, fmt=${item.sourceFormat || 'unknown'}, seq=${ev.seq ?? '?'})`
    )
    if (insertOrBumpItem(item, isSeed)) {
      notifyListeners()
    }
    return
  }

  if (ev.kind === 'files' && Array.isArray(ev.files) && ev.files.length > 0) {
    const item = createFilesClipboardItem(
      ev.files,
      ev.fileCount || ev.files.length,
      ev.totalBytes || 0,
      ev.sha256
    )
    console.info(`[Clipboard] Captured ${item.fileCount} file(s) from CF_HDROP (seq=${ev.seq ?? '?'})`)
    if (insertOrBumpItem(item, isSeed)) {
      notifyListeners()
    }
  }
}

function resolveDaemonScriptPath(): string | null {
  const candidates = [
    path.join(__dirname, 'services', 'clipboard-daemon.ps1'),
    path.join(__dirname, 'clipboard-daemon.ps1'),
    path.join(__dirname, '../services/clipboard-daemon.ps1'),
    path.join(process.cwd(), 'src/main/services/clipboard-daemon.ps1'),
    path.join(process.cwd(), 'out/main/services/clipboard-daemon.ps1')
  ]
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate
    } catch {
      // ignore
    }
  }
  return null
}

function sendDaemonCommand(cmd: string): void {
  try {
    if (daemonProc && !daemonProc.killed && daemonProc.stdin.writable) {
      daemonProc.stdin.write(`${cmd}\n`)
    }
  } catch {
    // ignore
  }
}

function spawnDaemon(): void {
  if (daemonProc && !daemonProc.killed) return
  if (process.platform !== 'win32') return

  const scriptPath = resolveDaemonScriptPath()
  if (!scriptPath) {
    console.error('[Clipboard] clipboard-daemon.ps1 not found; native monitoring unavailable')
    return
  }

  const { dir } = ensureStorageDirs()
  stdoutBuffer = ''

  const proc = spawn(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', scriptPath, '-StorageDir', dir],
    {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    }
  )

  daemonProc = proc

  proc.stdout.setEncoding('utf8')
  proc.stdout.on('data', (chunk: string) => {
    stdoutBuffer += chunk
    let nlIdx: number
    while ((nlIdx = stdoutBuffer.indexOf('\n')) !== -1) {
      const line = stdoutBuffer.slice(0, nlIdx).trim()
      stdoutBuffer = stdoutBuffer.slice(nlIdx + 1)
      if (!line) continue
      try {
        const parsed = JSON.parse(line) as DaemonClipboardEvent
        handleDaemonEvent(parsed)
      } catch {
        // Ignore stray non-JSON diagnostic lines
      }
    }
  })

  proc.stderr.setEncoding('utf8')
  proc.stderr.on('data', (errText: string) => {
    const trimmed = errText.trim()
    if (trimmed) {
      console.warn('[Clipboard:daemon stderr]', trimmed)
    }
  })

  proc.on('exit', (code) => {
    if (daemonProc === proc) {
      daemonProc = null
    }
    if (monitorActive && code !== 0 && daemonRestartCount < 3) {
      daemonRestartCount += 1
      console.warn(`[Clipboard] Daemon exited (code=${code}); restarting (${daemonRestartCount}/3)`)
      restartTimer = setTimeout(() => {
        restartTimer = null
        if (monitorActive) spawnDaemon()
      }, 1500)
    }
  })
}

export function setClipboardPollInterval(_ms: number): void {
  // Native AddClipboardFormatListener delivers instantaneous WM_CLIPBOARDUPDATE events;
  // trigger an immediate read check when active and expanding quickly (< 900ms).
  if (monitorActive && _ms <= 800) {
    sendDaemonCommand('READ_NOW')
  }
}

export function startClipboardMonitor(): void {
  if (!initialized) initClipboardStorage()

  if (monitorActive) {
    sendDaemonCommand('RESUME')
    return
  }

  monitorActive = true
  daemonRestartCount = 0
  if (restartTimer) {
    clearTimeout(restartTimer)
    restartTimer = null
  }
  spawnDaemon()
  console.info('[Clipboard] Native Windows clipboard monitor started')
}

export function stopClipboardMonitor(): void {
  monitorActive = false
  if (restartTimer) {
    clearTimeout(restartTimer)
    restartTimer = null
  }
  if (daemonProc) {
    const proc = daemonProc
    daemonProc = null
    try {
      if (proc.stdin.writable) proc.stdin.write('EXIT\n')
    } catch {
      // ignore
    }
    setTimeout(() => {
      try {
        if (!proc.killed) proc.kill()
      } catch {
        // ignore
      }
    }, 300)
  }
  console.info('[Clipboard] Native Windows clipboard monitor stopped')
}

export function getClipboardHistory(): ClipboardItem[] {
  if (!initialized) initClipboardStorage()
  return clipboardHistory
}

export function copyText(text: string): boolean {
  try {
    if (!initialized) initClipboardStorage()
    ignoreNextSha = sha256Text(`text:${text}`)
    ignoreUntil = Date.now() + 2500
    clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

export function copyImage(dataUrl: string): boolean {
  try {
    if (!initialized) initClipboardStorage()
    const img = nativeImage.createFromDataURL(dataUrl)
    if (img.isEmpty()) return false
    const png = img.toPNG()
    ignoreNextSha = sha256Buffer(png)
    ignoreUntil = Date.now() + 2500
    clipboard.writeImage(img)
    return true
  } catch {
    return false
  }
}

function writeFilesToWindowsClipboard(files: string[]): Promise<boolean> {
  const existingFiles = files.filter((f) => {
    try {
      return fs.existsSync(f)
    } catch {
      return false
    }
  })
  if (existingFiles.length === 0) return Promise.resolve(false)

  const encoded = Buffer.from(JSON.stringify(existingFiles), 'utf8').toString('base64')
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$raw = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))
$arr = ConvertFrom-Json $raw
$sc = New-Object System.Collections.Specialized.StringCollection
foreach ($p in $arr) { [void]$sc.Add([string]$p) }
[System.Windows.Forms.Clipboard]::SetFileDropList($sc)
`
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-Command', script],
      { windowsHide: true, timeout: 4000 },
      (err) => {
        if (err) {
          console.warn('[Clipboard] Failed to write files to clipboard:', err.message)
          resolve(false)
        } else {
          resolve(true)
        }
      }
    )
  })
}

export async function copyClipboardItem(id: string): Promise<boolean> {
  if (!initialized) initClipboardStorage()
  const item = clipboardHistory.find((entry) => entry.id === id)
  if (!item) return false

  if (item.type === 'image') {
    if (item.imagePath && fs.existsSync(item.imagePath)) {
      const img = nativeImage.createFromPath(item.imagePath)
      if (!img.isEmpty()) {
        ignoreNextSha = item.sha256 || sha256Buffer(fs.readFileSync(item.imagePath))
        ignoreUntil = Date.now() + 2500
        clipboard.writeImage(img)
        return true
      }
    }
    const fallbackUrl = item.imageDataUrl || item.thumbnailDataUrl
    if (fallbackUrl) {
      return copyImage(fallbackUrl)
    }
    return false
  }

  if (item.type === 'files' && item.files && item.files.length > 0) {
    ignoreNextSha = item.sha256 || sha256Text(`files:${item.files.join('|')}`)
    ignoreUntil = Date.now() + 2500
    return writeFilesToWindowsClipboard(item.files)
  }

  return copyText(item.text)
}

export function getClipboardImagePreview(id: string): string | null {
  if (!initialized) initClipboardStorage()
  const item = clipboardHistory.find((entry) => entry.id === id)
  if (!item) return null

  if (item.imagePath) {
    try {
      if (fs.existsSync(item.imagePath)) {
        const buf = fs.readFileSync(item.imagePath)
        return `data:image/png;base64,${buf.toString('base64')}`
      }
    } catch {
      // fall through
    }
  }
  return item.imageDataUrl || item.thumbnailDataUrl || null
}

export function togglePinClipboardItem(id: string): ClipboardItem[] {
  if (!initialized) initClipboardStorage()
  const item = clipboardHistory.find((entry) => entry.id === id)
  if (item) {
    item.pinned = !item.pinned
    persistHistory()
    notifyListeners()
  }
  return clipboardHistory
}

export function removeClipboardItem(id: string): ClipboardItem[] {
  if (!initialized) initClipboardStorage()
  const target = clipboardHistory.find((item) => item.id === id)
  clipboardHistory = clipboardHistory.filter((item) => item.id !== id)
  if (target) deleteItemAssets(target)
  persistHistory()
  notifyListeners()
  return clipboardHistory
}

export function clearClipboard(): boolean {
  if (!initialized) initClipboardStorage()
  for (const item of clipboardHistory) {
    deleteItemAssets(item)
  }
  clipboardHistory = []
  ignoreNextSha = ''
  persistHistory(true)
  notifyListeners()
  return true
}

export function onClipboardChange(cb: (items: ClipboardItem[]) => void): () => void {
  changeListeners.push(cb)
  return () => {
    changeListeners = changeListeners.filter((l) => l !== cb)
  }
}

function notifyListeners(): void {
  for (const listener of changeListeners) {
    try {
      listener(clipboardHistory)
    } catch {
      // ignore
    }
  }
}

export { THUMB_MAX_DIM }
