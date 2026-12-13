import { app } from 'electron'

export interface ResourceDiagnosticsSnapshot {
  timestamp: number
  uptimeSec: number
  mainProcess: {
    pid: number
    rssMb: number
    heapUsedMb: number
    externalMb: number
    cpuUserMs: number
    cpuSystemMs: number
  }
  electronProcesses: Array<{
    pid: number
    type: string
    cpuPercent: number
    workingSetMb: number
    privateMb: number
  }>
  totalWorkingSetMb: number
  totalCpuPercent: number
  ipcCounts: Record<string, number>
  activeMode: string
  activeTab: string
}

const diagEnabled =
  process.argv.includes('--diag') ||
  process.env.IS_DELULU_DIAG === '1' ||
  (app ? !app.isPackaged : false)

const periodicLogEnabled =
  process.argv.includes('--diag') || process.env.IS_DELULU_DIAG === '1'

const ipcCounters = new Map<string, number>()
let diagTimer: NodeJS.Timeout | null = null

export function isDiagnosticsEnabled(): boolean {
  return diagEnabled
}

export function recordDiagnosticIpc(channel: string): void {
  if (!diagEnabled) return
  ipcCounters.set(channel, (ipcCounters.get(channel) || 0) + 1)
}

export function getResourceDiagnosticsSnapshot(
  activeMode = 'unknown',
  activeTab = 'unknown'
): ResourceDiagnosticsSnapshot {
  const mem = process.memoryUsage()
  const cpu = process.cpuUsage()
  const metrics = app?.getAppMetrics ? app.getAppMetrics() : []

  let totalWorkingSetKb = 0
  let totalCpuPercent = 0
  const electronProcesses = metrics.map((m) => {
    const wsKb = m.memory?.workingSetSize || 0
    const privKb = m.memory?.privateBytes || 0
    const cpuPct = m.cpu?.percentCPUUsage || 0
    totalWorkingSetKb += wsKb
    totalCpuPercent += cpuPct
    return {
      pid: m.pid,
      type: m.type,
      cpuPercent: Math.round(cpuPct * 100) / 100,
      workingSetMb: Math.round((wsKb / 1024) * 10) / 10,
      privateMb: Math.round((privKb / 1024) * 10) / 10
    }
  })

  const ipcCounts: Record<string, number> = {}
  for (const [k, v] of ipcCounters.entries()) {
    ipcCounts[k] = v
  }

  return {
    timestamp: Date.now(),
    uptimeSec: Math.round(process.uptime()),
    mainProcess: {
      pid: process.pid,
      rssMb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
      heapUsedMb: Math.round((mem.heapUsed / (1024 * 1024)) * 10) / 10,
      externalMb: Math.round((mem.external / (1024 * 1024)) * 10) / 10,
      cpuUserMs: Math.round(cpu.user / 1000),
      cpuSystemMs: Math.round(cpu.system / 1000)
    },
    electronProcesses,
    totalWorkingSetMb: Math.round((totalWorkingSetKb / 1024) * 10) / 10,
    totalCpuPercent: Math.round(totalCpuPercent * 100) / 100,
    ipcCounts,
    activeMode,
    activeTab
  }
}

export function startDiagnosticsSampler(
  getContext: () => { mode: string; tab: string },
  intervalMs = 10000
): void {
  if (!periodicLogEnabled || diagTimer) return
  diagTimer = setInterval(() => {
    const ctx = getContext()
    const snap = getResourceDiagnosticsSnapshot(ctx.mode, ctx.tab)
    console.log(
      `[is-delulu:diag] mode=${snap.activeMode} tab=${snap.activeTab} electronProcs=${snap.electronProcesses.length} totalRAM=${snap.totalWorkingSetMb}MB totalCPU=${snap.totalCpuPercent}% mainHeap=${snap.mainProcess.heapUsedMb}MB ipc=${JSON.stringify(snap.ipcCounts)}`
    )
  }, Math.max(5000, intervalMs))
}

export function stopDiagnosticsSampler(): void {
  if (diagTimer) {
    clearInterval(diagTimer)
    diagTimer = null
  }
}
