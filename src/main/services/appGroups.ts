import { app } from 'electron'
import { execFile } from 'child_process'
import * as fs from 'fs'
import * as path from 'path'
import {
  AppGroupIconId,
  AppGroupLaunchItemResult,
  AppGroupLaunchProgress,
  AppGroupLaunchResult,
  AppGroupMember,
  AppGroupProfile,
  DiscoveredApp
} from '../../shared/types'
import { getInstalledApps, launchApp } from './launcher'

const VALID_ICONS = new Set<AppGroupIconId>([
  'layers',
  'book',
  'code',
  'gamepad',
  'briefcase',
  'rocket',
  'music',
  'sparkles'
])

let groupsFilePath: string | null = null
let initialized = false
let profiles: AppGroupProfile[] = []

function resolveGroupsFile(customPath?: string): string {
  if (customPath) return customPath
  if (groupsFilePath) return groupsFilePath
  const dir = app?.getPath ? app.getPath('userData') : process.cwd()
  groupsFilePath = path.join(dir, 'app-groups.json')
  return groupsFilePath
}

function persistProfiles(): void {
  try {
    const file = resolveGroupsFile()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    // Strip transient live-only fields before writing cleanly to disk
    const serialized = profiles.map((p) => ({
      ...p,
      apps: p.apps.map((m) => {
        const cleanMember = { ...m }
        delete cleanMember.installed
        return cleanMember
      })
    }))
    fs.writeFileSync(tmp, JSON.stringify(serialized, null, 2), 'utf-8')
    fs.renameSync(tmp, file)
  } catch (err) {
    console.warn('[AppGroups] Failed to save profiles:', err)
  }
}

export function initAppGroupsStorage(customFilePath?: string): void {
  if (initialized && !customFilePath) return
  if (customFilePath) groupsFilePath = customFilePath
  const file = resolveGroupsFile(customFilePath)
  profiles = []

  try {
    if (fs.existsSync(file)) {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
      if (Array.isArray(parsed)) {
        for (const raw of parsed) {
          if (!raw || typeof raw !== 'object' || typeof raw.id !== 'string' || typeof raw.name !== 'string') {
            continue
          }
          profiles.push({
            id: raw.id,
            name: raw.name.trim(),
            icon: VALID_ICONS.has(raw.icon) ? raw.icon : 'layers',
            apps: Array.isArray(raw.apps) ? raw.apps : [],
            allowDuplicates: Boolean(raw.allowDuplicates),
            createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
            updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
            lastLaunchedAt: typeof raw.lastLaunchedAt === 'number' ? raw.lastLaunchedAt : undefined
          })
        }
      }
    }
  } catch (err) {
    console.warn('[AppGroups] Failed to load persisted profiles:', err)
    profiles = []
  }

  initialized = true
}

function resolveMemberAgainstInstalled(
  member: AppGroupMember,
  installedApps: DiscoveredApp[]
): DiscoveredApp | undefined {
  const byId = installedApps.find((a) => a.id === member.appId)
  if (byId) return byId
  if (member.appIdAumid) {
    const byAumid = installedApps.find(
      (a) => a.appId && a.appId.toLowerCase() === member.appIdAumid!.toLowerCase()
    )
    if (byAumid) return byAumid
  }
  if (member.exePath) {
    const exeNorm = member.exePath.toLowerCase()
    const byExe = installedApps.find(
      (a) => a.exePath && a.exePath.toLowerCase() === exeNorm
    )
    if (byExe) return byExe
  }
  const byName = installedApps.find((a) => a.name.toLowerCase() === member.name.toLowerCase())
  return byName
}

function checkMemberExistsOnDisk(member: AppGroupMember, matched?: DiscoveredApp): boolean {
  if (!matched) {
    if (member.launchType === 'exe' || member.launchType === 'shortcut') {
      try {
        return Boolean(member.target && fs.existsSync(member.target))
      } catch {
        return false
      }
    }
    return false
  }
  if (matched.launchType === 'exe' || matched.launchType === 'shortcut') {
    try {
      return fs.existsSync(matched.target) && (!matched.exePath || fs.existsSync(matched.exePath))
    } catch {
      return false
    }
  }
  if (matched.exePath) {
    try {
      return fs.existsSync(matched.exePath)
    } catch {
      return false
    }
  }
  return true
}

export async function getAppGroups(): Promise<AppGroupProfile[]> {
  if (!initialized) initAppGroupsStorage()
  let installedApps: DiscoveredApp[] = []
  try {
    const snapshot = await getInstalledApps(false)
    installedApps = snapshot.apps || []
  } catch {
    installedApps = []
  }

  return profiles.map((p) => ({
    ...p,
    apps: p.apps.map((member) => {
      const matched = resolveMemberAgainstInstalled(member, installedApps)
      const installed = checkMemberExistsOnDisk(member, matched)
      return {
        ...member,
        iconDataUrl: matched?.iconDataUrl || member.iconDataUrl,
        installed
      }
    })
  }))
}

export async function saveAppGroup(
  input: Omit<AppGroupProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<AppGroupProfile[]> {
  if (!initialized) initAppGroupsStorage()
  const cleanName = (input.name || '').trim() || 'Untitled Profile'
  const icon: AppGroupIconId = VALID_ICONS.has(input.icon) ? input.icon : 'layers'

  // Deduplicate selected applications by appId
  const seenIds = new Set<string>()
  const uniqueMembers: AppGroupMember[] = []
  for (const m of input.apps || []) {
    if (!m || !m.appId || seenIds.has(m.appId)) continue
    seenIds.add(m.appId)
    uniqueMembers.push({
      appId: m.appId,
      name: m.name,
      launchType: m.launchType,
      target: m.target,
      exePath: m.exePath,
      exeName: m.exeName,
      appIdAumid: m.appIdAumid,
      iconDataUrl: m.iconDataUrl
    })
  }

  const now = Date.now()
  const existingIdx = input.id ? profiles.findIndex((p) => p.id === input.id) : -1
  if (existingIdx >= 0) {
    const prev = profiles[existingIdx]
    profiles[existingIdx] = {
      ...prev,
      name: cleanName,
      icon,
      apps: uniqueMembers,
      allowDuplicates: Boolean(input.allowDuplicates),
      updatedAt: now
    }
  } else {
    profiles.unshift({
      id: input.id || `group-${now}-${Math.random().toString(36).slice(2, 7)}`,
      name: cleanName,
      icon,
      apps: uniqueMembers,
      allowDuplicates: Boolean(input.allowDuplicates),
      createdAt: now,
      updatedAt: now
    })
  }

  persistProfiles()
  return getAppGroups()
}

export async function deleteAppGroup(profileId: string): Promise<AppGroupProfile[]> {
  if (!initialized) initAppGroupsStorage()
  profiles = profiles.filter((p) => p.id !== profileId)
  persistProfiles()
  return getAppGroups()
}

export function getRunningWindowsProcessesAsync(): Promise<{
  exePaths: Set<string>
  processNames: Set<string>
}> {
  if (process.platform !== 'win32') {
    return Promise.resolve({ exePaths: new Set(), processNames: new Set() })
  }

  const ps = `
$sess = [System.Diagnostics.Process]::GetCurrentProcess().SessionId
$items = Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.SessionId -eq $sess } | ForEach-Object {
    $p = ''
    try { $p = $_.Path } catch {}
    @{ n = $_.ProcessName; p = $p }
}
ConvertTo-Json -InputObject @($items) -Compress
`
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 4000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        const exePaths = new Set<string>()
        const processNames = new Set<string>()
        if (!err && stdout) {
          try {
            const arr = JSON.parse(stdout.trim())
            const list = Array.isArray(arr) ? arr : [arr]
            for (const row of list) {
              if (row?.n) processNames.add(String(row.n).toLowerCase())
              if (row?.p) exePaths.add(path.resolve(String(row.p)).toLowerCase())
            }
          } catch {}
        }
        resolve({ exePaths, processNames })
      }
    )
  })
}

function isMemberAlreadyRunning(
  member: AppGroupMember,
  matched: DiscoveredApp | undefined,
  running: { exePaths: Set<string>; processNames: Set<string> }
): boolean {
  const exePath = matched?.exePath || member.exePath
  if (exePath) {
    const resolved = path.resolve(exePath).toLowerCase()
    if (running.exePaths.has(resolved)) return true
    const stem = path.basename(resolved, '.exe')
    if (stem && running.processNames.has(stem)) return true
  }

  const exeName = matched?.exeName || member.exeName
  if (exeName) {
    const stem = path.basename(exeName, '.exe').toLowerCase()
    if (stem && running.processNames.has(stem)) return true
  }

  // Known Store/AUMID package executable names
  const aumid = (matched?.appId || member.appIdAumid || '').toLowerCase()
  if (aumid.includes('windowscalculator') && running.processNames.has('calculatorapp')) return true
  if (aumid.includes('windowsterminal') && running.processNames.has('windowsterminal')) return true
  if (aumid.includes('windowsnotepad') && running.processNames.has('notepad')) return true

  return false
}

export async function launchAppGroup(
  profileId: string,
  onProgress?: (progress: AppGroupLaunchProgress) => void
): Promise<AppGroupLaunchResult> {
  if (!initialized) initAppGroupsStorage()
  const profile = profiles.find((p) => p.id === profileId)
  if (!profile) {
    return {
      success: false,
      profileId,
      profileName: 'Unknown',
      results: [],
      launchedCount: 0,
      alreadyRunningCount: 0,
      missingCount: 0,
      failedCount: 0,
      message: 'App Group profile not found'
    }
  }

  const [snapshot, running] = await Promise.all([
    getInstalledApps(false),
    profile.allowDuplicates ? Promise.resolve({ exePaths: new Set<string>(), processNames: new Set<string>() }) : getRunningWindowsProcessesAsync()
  ])
  const installedApps = snapshot.apps || []
  const total = profile.apps.length
  const results: AppGroupLaunchItemResult[] = []

  for (let i = 0; i < total; i++) {
    const member = profile.apps[i]
    onProgress?.({
      profileId: profile.id,
      profileName: profile.name,
      current: i + 1,
      total,
      appName: member.name
    })

    const matched = resolveMemberAgainstInstalled(member, installedApps)
    const exists = checkMemberExistsOnDisk(member, matched)

    if (!exists || !matched) {
      results.push({
        appId: member.appId,
        name: member.name,
        status: 'missing',
        message: 'Application not found on this PC'
      })
      continue
    }

    if (!profile.allowDuplicates && isMemberAlreadyRunning(member, matched, running)) {
      results.push({
        appId: member.appId,
        name: member.name,
        status: 'already-running',
        message: 'Already running'
      })
      continue
    }

    const res = await launchApp(matched.id)
    if (res.success) {
      results.push({
        appId: member.appId,
        name: member.name,
        status: 'launched',
        message: res.message
      })
    } else {
      results.push({
        appId: member.appId,
        name: member.name,
        status: 'failed',
        message: res.message
      })
    }

    // Brief stagger so multi-app group launch never blocks the event loop
    if (i + 1 < total) {
      await new Promise<void>((r) => setTimeout(r, 120))
    }
  }

  profile.lastLaunchedAt = Date.now()
  persistProfiles()

  const launchedCount = results.filter((r) => r.status === 'launched').length
  const alreadyRunningCount = results.filter((r) => r.status === 'already-running').length
  const missingCount = results.filter((r) => r.status === 'missing').length
  const failedCount = results.filter((r) => r.status === 'failed').length

  const parts: string[] = []
  if (launchedCount > 0) parts.push(`Launched ${launchedCount}`)
  if (alreadyRunningCount > 0) parts.push(`${alreadyRunningCount} already running`)
  if (missingCount > 0) parts.push(`${missingCount} uninstalled`)
  if (failedCount > 0) parts.push(`${failedCount} failed`)

  return {
    success: failedCount === 0 && missingCount === 0,
    profileId: profile.id,
    profileName: profile.name,
    results,
    launchedCount,
    alreadyRunningCount,
    missingCount,
    failedCount,
    message: parts.length > 0 ? `${profile.name}: ${parts.join(', ')}` : `${profile.name}: No apps selected`
  }
}
