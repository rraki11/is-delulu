import { app, shell } from 'electron'
import { execFile, spawn } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import {
  ActionResult,
  AppSearchMatch,
  AppsIndexResponse,
  DiscoveredApp
} from '../../shared/types'
import { searchApps } from '../../shared/appSearch'

export { searchApps }

const ALLOWED_SYSTEM_EXECUTABLES: Record<string, string> = {
  'explorer.exe': 'explorer.exe',
  'calc.exe': 'calc.exe',
  'notepad.exe': 'notepad.exe',
  'taskmgr.exe': 'taskmgr.exe',
  'powershell.exe': 'powershell.exe',
  'wt.exe': 'wt.exe'
}

const INDEX_TTL_MS = 10 * 60 * 1000 // 10 minutes before background refresh

interface UsagePersistence {
  starredIds: string[]
  localUsage: Record<string, { count: number; lastLaunchedAt: number }>
}

interface CachedDiscoveryFile {
  apps: DiscoveredApp[]
  sourcesSummary?: AppsIndexResponse['sourcesSummary']
  generatedAt: number
}

let cacheDir: string | null = null
let initialized = false
let rawDiscoveredApps: DiscoveredApp[] = []
let lastSourcesSummary: AppsIndexResponse['sourcesSummary'] | undefined
let lastRefreshedAt = 0
let refreshInFlight: Promise<AppsIndexResponse> | null = null
let usageData: UsagePersistence = { starredIds: [], localUsage: {} }
let updateListeners: ((data: AppsIndexResponse) => void)[] = []

function resolveCacheDir(customDir?: string): string {
  if (customDir) return customDir
  if (cacheDir) return cacheDir
  const base = app?.getPath ? app.getPath('userData') : process.cwd()
  cacheDir = path.join(base, 'app-launcher-cache')
  return cacheDir
}

function getCacheFiles(customDir?: string): { dir: string; indexFile: string; usageFile: string } {
  const dir = resolveCacheDir(customDir)
  return {
    dir,
    indexFile: path.join(dir, 'index.json'),
    usageFile: path.join(dir, 'usage.json')
  }
}

let persistUsageTimer: NodeJS.Timeout | null = null
let pendingUsageWrite: Promise<void> = Promise.resolve()
let pendingIndexWrite: Promise<void> = Promise.resolve()

async function writeUsageNow(): Promise<void> {
  try {
    const { dir, usageFile } = getCacheFiles()
    await fs.promises.mkdir(dir, { recursive: true })
    const tmp = `${usageFile}.tmp`
    await fs.promises.writeFile(tmp, JSON.stringify(usageData, null, 2), 'utf-8')
    await fs.promises.rename(tmp, usageFile)
  } catch (err) {
    console.warn('[Launcher] Failed to persist app usage:', err)
  }
}

function persistUsage(): void {
  if (persistUsageTimer) {
    clearTimeout(persistUsageTimer)
  }
  persistUsageTimer = setTimeout(() => {
    persistUsageTimer = null
    pendingUsageWrite = pendingUsageWrite.then(writeUsageNow)
  }, 200)
}

export function flushLauncherPersistence(): void {
  if (persistUsageTimer) {
    clearTimeout(persistUsageTimer)
    persistUsageTimer = null
    try {
      const { dir, usageFile } = getCacheFiles()
      fs.mkdirSync(dir, { recursive: true })
      const tmp = `${usageFile}.tmp`
      fs.writeFileSync(tmp, JSON.stringify(usageData, null, 2), 'utf-8')
      fs.renameSync(tmp, usageFile)
    } catch {}
  }
}

function persistIndex(data: CachedDiscoveryFile): void {
  pendingIndexWrite = pendingIndexWrite.then(async () => {
    try {
      const { dir, indexFile } = getCacheFiles()
      await fs.promises.mkdir(dir, { recursive: true })
      const tmp = `${indexFile}.tmp`
      await fs.promises.writeFile(tmp, JSON.stringify(data), 'utf-8')
      await fs.promises.rename(tmp, indexFile)
    } catch (err) {
      console.warn('[Launcher] Failed to persist app index cache:', err)
    }
  })
}

function validateDiscoveredApp(entry: DiscoveredApp): boolean {
  if (!entry || !entry.id || !entry.name || !entry.target) return false
  if (entry.launchType === 'shortcut' || entry.launchType === 'exe') {
    try {
      if (!fs.existsSync(entry.target)) return false
      if (entry.exePath && !fs.existsSync(entry.exePath)) return false
    } catch {
      return false
    }
  } else if (entry.exePath) {
    try {
      if (!fs.existsSync(entry.exePath)) return false
    } catch {
      return false
    }
  }
  return true
}

function enrichAndSortApps(baseApps: DiscoveredApp[]): DiscoveredApp[] {
  const starredSet = new Set(usageData.starredIds)
  return baseApps.map((entry) => {
    const local = usageData.localUsage[entry.id]
    const localCount = local?.count || 0
    const mergedCount = (entry.launchCount || 0) + localCount
    const lastUsedAt = Math.max(entry.lastUsedAt || 0, local?.lastLaunchedAt || 0) || undefined
    return {
      ...entry,
      starred: starredSet.has(entry.id),
      localLaunchCount: localCount,
      launchCount: mergedCount,
      lastUsedAt
    }
  })
}

function computeQuickLaunchIds(apps: DiscoveredApp[]): string[] {
  if (apps.length === 0) return []
  const picked: string[] = []
  const usedNames = new Set<string>()

  // 1. User-starred or most genuinely frequently used installed apps first
  const byUsage = [...apps]
    .filter((a) => !a.isStandaloneExe)
    .sort((a, b) => {
      const starDiff = (b.starred ? 1 : 0) - (a.starred ? 1 : 0)
      if (starDiff !== 0) return starDiff
      const countDiff = (b.launchCount || 0) - (a.launchCount || 0)
      if (countDiff !== 0) return countDiff
      return (b.lastUsedAt || 0) - (a.lastUsedAt || 0)
    })

  for (const item of byUsage) {
    if (picked.length >= 4) break
    const key = item.name.toLowerCase()
    if (!item.starred && (!item.launchCount || item.launchCount === 0)) continue
    if (usedNames.has(key)) continue
    picked.push(item.id)
    usedNames.add(key)
  }

  // 2. Fallback to well-known installed utilities ONLY if genuinely present in the index
  const preferredFallbacks = ['terminal', 'file explorer', 'notepad', 'calculator', 'brave', 'visual studio code']
  for (const prefName of preferredFallbacks) {
    if (picked.length >= 4) break
    const match = apps.find(
      (a) =>
        a.name.toLowerCase() === prefName ||
        (a.aliases || []).some((al) => al.toLowerCase() === prefName)
    )
    if (match && !usedNames.has(match.name.toLowerCase())) {
      picked.push(match.id)
      usedNames.add(match.name.toLowerCase())
    }
  }

  // 3. Final fill from remaining formally installed apps
  for (const item of apps) {
    if (picked.length >= 4) break
    if (item.isStandaloneExe) continue
    if (!usedNames.has(item.name.toLowerCase())) {
      picked.push(item.id)
      usedNames.add(item.name.toLowerCase())
    }
  }

  return picked
}

function buildSnapshot(): AppsIndexResponse {
  const apps = enrichAndSortApps(rawDiscoveredApps)
  return {
    apps,
    quickLaunchIds: computeQuickLaunchIds(apps),
    indexing: refreshInFlight !== null,
    lastRefreshedAt,
    sourcesSummary: lastSourcesSummary
  }
}

function notifyListeners(precomputedSnapshot?: AppsIndexResponse): AppsIndexResponse {
  const snapshot = precomputedSnapshot ?? buildSnapshot()
  for (const cb of updateListeners) {
    try {
      cb(snapshot)
    } catch {
      // ignore listener errors
    }
  }
  return snapshot
}

export function initLauncherStorage(customDir?: string): void {
  if (initialized && !customDir) return
  if (customDir) cacheDir = customDir
  const { indexFile, usageFile } = getCacheFiles(customDir)

  try {
    if (fs.existsSync(usageFile)) {
      const raw = JSON.parse(fs.readFileSync(usageFile, 'utf-8')) as Partial<UsagePersistence>
      usageData = {
        starredIds: Array.isArray(raw.starredIds) ? raw.starredIds : [],
        localUsage: raw.localUsage && typeof raw.localUsage === 'object' ? raw.localUsage : {}
      }
    }
  } catch (err) {
    console.warn('[Launcher] Failed to load app usage cache:', err)
  }

  try {
    if (fs.existsSync(indexFile)) {
      const raw = JSON.parse(fs.readFileSync(indexFile, 'utf-8')) as CachedDiscoveryFile
      if (Array.isArray(raw.apps)) {
        rawDiscoveredApps = raw.apps.filter(validateDiscoveredApp)
        lastSourcesSummary = raw.sourcesSummary
        lastRefreshedAt = typeof raw.generatedAt === 'number' ? raw.generatedAt : 0
      }
    }
  } catch (err) {
    console.warn('[Launcher] Failed to load app index cache:', err)
  }

  initialized = true
}

function resolveDiscoveryScriptPath(): string | null {
  const candidates = [
    path.join(__dirname, 'services', 'app-discovery.ps1'),
    path.join(__dirname, 'app-discovery.ps1'),
    path.join(__dirname, '../services/app-discovery.ps1'),
    path.join(process.cwd(), 'src/main/services/app-discovery.ps1'),
    path.join(process.cwd(), 'out/main/services/app-discovery.ps1')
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

export function refreshAppsIndex(): Promise<AppsIndexResponse> {
  if (!initialized) initLauncherStorage()
  if (refreshInFlight) return refreshInFlight
  if (process.platform !== 'win32') {
    return Promise.resolve(buildSnapshot())
  }

  const scriptPath = resolveDiscoveryScriptPath()
  if (!scriptPath) {
    console.error('[Launcher] app-discovery.ps1 not found')
    return Promise.resolve(buildSnapshot())
  }

  const { dir } = getCacheFiles()
  fs.mkdirSync(dir, { recursive: true })

  refreshInFlight = new Promise<AppsIndexResponse>((resolve) => {
    const startMs = Date.now()
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', scriptPath, '-CacheDir', dir],
      { windowsHide: true, timeout: 35000, maxBuffer: 25 * 1024 * 1024 },
      (err, stdout, stderr) => {
        try {
          if (err) {
            console.warn('[Launcher] App discovery scan failed:', err.message, stderr)
            resolve(buildSnapshot())
            return
          }
          const trimmed = (stdout || '').trim()
          if (!trimmed) {
            resolve(buildSnapshot())
            return
          }
          const parsed = JSON.parse(trimmed) as CachedDiscoveryFile
          if (Array.isArray(parsed.apps)) {
            rawDiscoveredApps = parsed.apps.filter(validateDiscoveredApp)
            lastSourcesSummary = parsed.sourcesSummary
            lastRefreshedAt = Date.now()
            persistIndex({
              apps: rawDiscoveredApps,
              sourcesSummary: lastSourcesSummary,
              generatedAt: lastRefreshedAt
            })
            console.info(
              `[Launcher] Indexed ${rawDiscoveredApps.length} real Windows apps in ${Date.now() - startMs}ms`
            )
          }
        } catch (parseErr) {
          console.warn('[Launcher] Failed to parse discovery output:', parseErr)
        } finally {
          refreshInFlight = null
          notifyListeners()
          resolve(buildSnapshot())
        }
      }
    )
  })

  return refreshInFlight
}

export function startAppsIndexer(): void {
  if (!initialized) initLauncherStorage()
  const stale = Date.now() - lastRefreshedAt > INDEX_TTL_MS || rawDiscoveredApps.length === 0
  if (stale) {
    void refreshAppsIndex()
  }
}

export async function getInstalledApps(forceRefresh = false): Promise<AppsIndexResponse> {
  if (!initialized) initLauncherStorage()
  const stale = Date.now() - lastRefreshedAt > INDEX_TTL_MS || rawDiscoveredApps.length === 0

  if (forceRefresh) {
    return refreshAppsIndex()
  }

  if (rawDiscoveredApps.length === 0) {
    // First-ever launch without cache: await fresh index
    return refreshAppsIndex()
  }

  if (stale && !refreshInFlight) {
    // Instant cache response + silent background refresh
    void refreshAppsIndex()
  }

  return buildSnapshot()
}

// Fuzzy & Windows-style search lives in src/shared/appSearch.ts

export async function searchInstalledApps(query: string): Promise<AppSearchMatch[]> {
  if (!initialized) initLauncherStorage()
  if (rawDiscoveredApps.length === 0) {
    await refreshAppsIndex()
  }
  const apps = enrichAndSortApps(rawDiscoveredApps)
  return searchApps(apps, query)
}

export function toggleStarApp(appId: string): AppsIndexResponse {
  if (!initialized) initLauncherStorage()
  const idx = usageData.starredIds.indexOf(appId)
  if (idx === -1) {
    usageData.starredIds.push(appId)
  } else {
    usageData.starredIds.splice(idx, 1)
  }
  persistUsage()
  return notifyListeners()
}

function recordLaunchUsage(appId: string): void {
  const prev = usageData.localUsage[appId] || { count: 0, lastLaunchedAt: 0 }
  usageData.localUsage[appId] = {
    count: prev.count + 1,
    lastLaunchedAt: Date.now()
  }
  persistUsage()
  notifyListeners()
}

function splitCommandArgs(argStr?: string): string[] {
  if (!argStr || !argStr.trim()) return []
  const args: string[] = []
  const re = /"([^"]*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(argStr)) !== null) {
    args.push(m[1] !== undefined ? m[1] : m[2])
  }
  return args
}

function spawnDetachedChecked(
  cmd: string,
  args: string[],
  cwd?: string
): Promise<{ ok: boolean; error?: string }> {
  return new Promise((resolve) => {
    let settled = false
    try {
      const child = spawn(cmd, args, {
        cwd: cwd && fs.existsSync(cwd) ? cwd : undefined,
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      })
      child.once('error', (err) => {
        if (!settled) {
          settled = true
          resolve({ ok: false, error: err.message })
        }
      })
      child.once('spawn', () => {
        child.unref()
        if (!settled) {
          settled = true
          resolve({ ok: true })
        }
      })
      setTimeout(() => {
        if (!settled) {
          settled = true
          resolve({ ok: true })
        }
      }, 250)
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : String(err) })
    }
  })
}

export async function launchApp(appId: string): Promise<ActionResult> {
  if (!initialized) initLauncherStorage()
  const item = rawDiscoveredApps.find((a) => a.id === appId)
  if (!item) {
    return { success: false, message: 'Application not found in installed index' }
  }

  try {
    if (item.launchType === 'aumid' && item.appId) {
      if (item.exePath && !fs.existsSync(item.exePath)) {
        void refreshAppsIndex()
        return { success: false, message: `${item.name} executable no longer exists on disk` }
      }
      const res = await spawnDetachedChecked('explorer.exe', [`shell:AppsFolder\\${item.appId}`])
      if (!res.ok) {
        return { success: false, message: `Failed to launch ${item.name}: ${res.error}` }
      }
      recordLaunchUsage(item.id)
      return { success: true, message: `Opened ${item.name}` }
    }

    if (item.launchType === 'shortcut') {
      if (!fs.existsSync(item.target)) {
        void refreshAppsIndex()
        return { success: false, message: `Shortcut missing for ${item.name}` }
      }
      if (item.exePath && !fs.existsSync(item.exePath)) {
        void refreshAppsIndex()
        return { success: false, message: `${item.name} target executable no longer exists` }
      }
      // Launching via shell.openPath preserves exact Start Menu .lnk arguments, elevation, and working dir
      const openErr = await shell.openPath(item.target)
      if (openErr) {
        if (item.exePath && fs.existsSync(item.exePath)) {
          const fallback = await spawnDetachedChecked(
            item.exePath,
            splitCommandArgs(item.arguments),
            item.workingDirectory
          )
          if (fallback.ok) {
            recordLaunchUsage(item.id)
            return { success: true, message: `Opened ${item.name}` }
          }
        }
        return { success: false, message: `Failed to launch ${item.name}: ${openErr}` }
      }
      recordLaunchUsage(item.id)
      return { success: true, message: `Opened ${item.name}` }
    }

    if (item.launchType === 'exe') {
      if (!fs.existsSync(item.target)) {
        void refreshAppsIndex()
        return { success: false, message: `Executable not found: ${item.target}` }
      }
      const res = await spawnDetachedChecked(
        item.target,
        splitCommandArgs(item.arguments),
        item.workingDirectory
      )
      if (!res.ok) {
        return { success: false, message: `Failed to launch ${item.name}: ${res.error}` }
      }
      recordLaunchUsage(item.id)
      return { success: true, message: `Opened ${item.name}` }
    }

    return { success: false, message: `Unsupported launch type for ${item.name}` }
  } catch (err) {
    return {
      success: false,
      message: `Failed to launch ${item.name}: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}

export function onAppsIndexChange(cb: (data: AppsIndexResponse) => void): () => void {
  updateListeners.push(cb)
  return () => {
    updateListeners = updateListeners.filter((l) => l !== cb)
  }
}

export async function launchTarget(target: string): Promise<ActionResult> {
  try {
    if (!initialized) initLauncherStorage()

    // Check if target corresponds to a discovered app ID
    const byId = rawDiscoveredApps.find((a) => a.id === target)
    if (byId) {
      return launchApp(byId.id)
    }

    // Check for special known folders
    if (target === 'downloads') {
      const downloadsPath = app.getPath('downloads')
      const err = await shell.openPath(downloadsPath)
      if (err) return { success: false, message: `Failed to open Downloads: ${err}` }
      return { success: true, message: 'Opened Downloads folder' }
    }

    if (target === 'documents') {
      const docPath = app.getPath('documents')
      const err = await shell.openPath(docPath)
      if (err) return { success: false, message: `Failed to open Documents: ${err}` }
      return { success: true, message: 'Opened Documents folder' }
    }

    // Check for safe web URLs
    if (target.startsWith('https://') || target.startsWith('http://')) {
      await shell.openExternal(target)
      return { success: true, message: `Opened URL: ${target}` }
    }

    // Check for whitelisted system executables
    if (ALLOWED_SYSTEM_EXECUTABLES[target]) {
      const exe = ALLOWED_SYSTEM_EXECUTABLES[target]
      const res = await spawnDetachedChecked(exe, [])
      if (!res.ok) return { success: false, message: `Failed to launch ${exe}: ${res.error}` }
      return { success: true, message: `Launched ${target}` }
    }

    return { success: false, message: `Unrecognized or unavailable target: ${target}` }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error)
    return { success: false, message: `Error: ${msg}` }
  }
}
