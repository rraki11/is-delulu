import { execFile } from 'child_process'
import { app, shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import {
  PowerAction,
  QuickSettingTarget,
  ActionResult,
  ClosableAppWindow,
  CloseAllAppsResult
} from '../../shared/types'

export async function executePowerAction(action: PowerAction): Promise<ActionResult> {
  return new Promise((resolve) => {
    let file = ''
    let args: string[] = []

    switch (action) {
      case 'lock':
        file = 'rundll32.exe'
        args = ['user32.dll,LockWorkStation']
        break
      case 'sleep':
        file = 'rundll32.exe'
        args = ['powrprof.dll,SetSuspendState', '0,1,0']
        break
      case 'restart':
        file = 'shutdown.exe'
        args = ['/r', '/t', '0']
        break
      case 'shutdown':
        file = 'shutdown.exe'
        args = ['/s', '/t', '0']
        break
      default:
        return resolve({ success: false, message: `Unknown power action: ${action}` })
    }

    console.log(`[is-delulu:power] Executing verified power action '${action}': ${file} ${args.join(' ')}`)
    execFile(file, args, { windowsHide: true }, (err) => {
      if (err) {
        console.error(`[is-delulu:power] Error executing ${action}:`, err)
        resolve({ success: false, message: `Failed to execute ${action}: ${err.message}` })
      } else {
        resolve({ success: true, message: `Power action executed: ${action}` })
      }
    })
  })
}

export async function openQuickSetting(target: QuickSettingTarget): Promise<ActionResult> {
  try {
    let uri = ''
    switch (target) {
      case 'wifi':
        uri = 'ms-availablenetworks:'
        break
      case 'bluetooth':
        uri = 'ms-settings:bluetooth'
        break
      case 'audio':
        uri = 'ms-settings:sound'
        break
      case 'energysaver':
        uri = 'ms-settings:batterysaver'
        break
      case 'darkmode':
        uri = 'ms-settings:personalization-colors'
        break
      default:
        return { success: false, message: `Unknown quick setting: ${target}` }
    }

    console.log(`[is-delulu:power] Opening quick setting URI: ${uri}`)
    await shell.openExternal(uri)
    return { success: true, message: `Opened ${target} settings` }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return { success: false, message: `Error opening ${target}: ${msg}` }
  }
}

function resolveLifecycleScriptPath(): string | null {
  const candidates = [
    path.join(__dirname, 'services', 'app-lifecycle.ps1'),
    path.join(__dirname, 'app-lifecycle.ps1'),
    path.join(__dirname, '../services/app-lifecycle.ps1'),
    path.join(process.cwd(), 'src/main/services/app-lifecycle.ps1'),
    path.join(app?.getAppPath ? app.getAppPath() : process.cwd(), 'out/main/services/app-lifecycle.ps1')
  ]
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p
    } catch {}
  }
  return null
}

function getExcludedPidsCsv(): string {
  // Always protect Electron main process itself from ever being targeted
  const pids = new Set<number>()
  if (process.pid > 0) pids.add(process.pid)
  return Array.from(pids).join(',')
}

export function getClosableApps(): Promise<ClosableAppWindow[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  const scriptPath = resolveLifecycleScriptPath()
  if (!scriptPath) return Promise.resolve([])

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-ExecutionPolicy',
        'Bypass',
        '-File',
        scriptPath,
        '-Mode',
        'list',
        '-ExcludePidsCsv',
        getExcludedPidsCsv()
      ],
      { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve([])
          return
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as { windows?: ClosableAppWindow[] }
          resolve(Array.isArray(parsed.windows) ? parsed.windows : [])
        } catch {
          resolve([])
        }
      }
    )
  })
}

export function closeAllUserApps(targetPids?: number[]): Promise<CloseAllAppsResult> {
  if (process.platform !== 'win32') {
    return Promise.resolve({
      success: false,
      requestedCount: 0,
      closedCount: 0,
      remainingCount: 0,
      closed: [],
      remainedOpen: [],
      message: 'Only supported on Windows'
    })
  }

  const scriptPath = resolveLifecycleScriptPath()
  if (!scriptPath) {
    return Promise.resolve({
      success: false,
      requestedCount: 0,
      closedCount: 0,
      remainingCount: 0,
      closed: [],
      remainedOpen: [],
      message: 'App lifecycle helper script not found'
    })
  }

  const args = [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    scriptPath,
    '-Mode',
    'close',
    '-ExcludePidsCsv',
    getExcludedPidsCsv()
  ]

  if (Array.isArray(targetPids) && targetPids.length > 0) {
    const cleanPids = targetPids.filter((n) => Number.isInteger(n) && n > 0)
    if (cleanPids.length > 0) {
      args.push('-TargetPidsCsv', cleanPids.join(','))
    }
  }

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      args,
      { windowsHide: true, timeout: 12000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({
            success: false,
            requestedCount: 0,
            closedCount: 0,
            remainingCount: 0,
            closed: [],
            remainedOpen: [],
            message: err ? `Close All failed: ${err.message}` : 'No response from window manager'
          })
          return
        }

        try {
          const raw = JSON.parse(stdout.trim()) as {
            requestedCount?: number
            closedCount?: number
            remainingCount?: number
            closed?: { pid: number; processName: string; title: string }[]
            remainedOpen?: { pid: number; processName: string; title: string }[]
          }

          const requestedCount = raw.requestedCount || 0
          const closedCount = raw.closedCount || 0
          const remainingCount = raw.remainingCount || 0
          const closed = Array.isArray(raw.closed) ? raw.closed : []
          const remainedOpen = Array.isArray(raw.remainedOpen) ? raw.remainedOpen : []

          let message = ''
          if (requestedCount === 0) {
            message = 'No running user applications were found to close.'
          } else if (remainingCount === 0) {
            message = `Gracefully closed ${closedCount} application${closedCount === 1 ? '' : 's'}.`
          } else {
            const names = remainedOpen
              .slice(0, 3)
              .map((w) => w.processName || w.title)
              .join(', ')
            message = `Closed ${closedCount} app${closedCount === 1 ? '' : 's'}. ${remainingCount} remained open (may have unsaved work prompts): ${names}${remainingCount > 3 ? '…' : ''}`
          }

          resolve({
            success: true,
            requestedCount,
            closedCount,
            remainingCount,
            closed,
            remainedOpen,
            message
          })
        } catch {
          resolve({
            success: false,
            requestedCount: 0,
            closedCount: 0,
            remainingCount: 0,
            closed: [],
            remainedOpen: [],
            message: 'Failed to parse close summary'
          })
        }
      }
    )
  })
}
