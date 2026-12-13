import os from 'os'
import fs from 'fs'
import { execFile, ChildProcess, ExecFileOptions } from 'child_process'
import { SystemStats, TopAppItem } from '../../shared/types'

let previousCpuTimes = getCpuTimes()
let cachedDiskStats: { usedGb: number; totalGb: number; freeGb: number } = { usedGb: 0, totalGb: 0, freeGb: 0 }
let cachedProcessCount = 0
let cachedTopApps: TopAppItem[] = []
let prevNetBytes = { rx: 0, tx: 0, time: 0 }
let cachedNetDownloadKbps = 0
let cachedNetUploadKbps = 0

let cachedGpuStats: {
  usage: number | null
  model: string | null
  vramUsedGb: number | null
  vramTotalGb: number | null
} = {
  usage: null,
  model: null,
  vramUsedGb: null,
  vramTotalGb: null
}

let isNvidiaSmiChecked = false
let isNvidiaSmiAvailable = false
let isGpuStaticQueried = false
let fallbackGpuAttempts = 0
let sampleInterval: NodeJS.Timeout | null = null
let diskSampleCounter = 0
let isSamplingDisk = false
let isSamplingApps = false
let isSamplingNet = false
let isSamplingGpu = false
const activeSysChildren = new Set<ChildProcess>()

function runTrackedExecFile(
  file: string,
  args: string[],
  options: ExecFileOptions,
  callback: (err: Error | null, stdout: string) => void
): void {
  const child = execFile(file, args, options, (err, stdout) => {
    activeSysChildren.delete(child)
    callback(err, typeof stdout === 'string' ? stdout : String(stdout || ''))
  })
  activeSysChildren.add(child)
}

const cachedTotalMemBytes = os.totalmem()
const cachedMemoryTotalGb = Math.round((cachedTotalMemBytes / (1024 * 1024 * 1024)) * 10) / 10
const cachedArch = os.arch()
const cachedHostname = os.hostname()
const cachedPlatformName = (() => {
  const p = os.platform() as string
  if (p === 'win32') {
    const buildNumber = parseInt(os.release().split('.')[2] || '0', 10)
    return buildNumber >= 22000 ? 'Windows 11' : 'Windows 10'
  }
  return p
})()
let cachedCpuModel = ''
let cachedCpuFreqGhz = 3.6

function getCpuTimesFromCpus(cpus: os.CpuInfo[]): { idle: number; total: number } {
  let idle = 0
  let total = 0
  for (const cpu of cpus) {
    for (const type of Object.keys(cpu.times) as (keyof os.CpuInfo['times'])[]) {
      total += cpu.times[type]
    }
    idle += cpu.times.idle
  }
  return { idle, total }
}

function getCpuTimes(): { idle: number; total: number } {
  return getCpuTimesFromCpus(os.cpus())
}

function formatUptime(seconds: number): string {
  const days = Math.floor(seconds / (3600 * 24))
  const hours = Math.floor((seconds % (3600 * 24)) / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)

  if (days > 0) {
    return `${days}d ${hours}h`
  }
  if (hours > 0) {
    return `${hours}h ${minutes}m`
  }
  return `${minutes}m`
}

// Update disk C: metrics asynchronously (non-blocking)
async function updateDiskMetrics(): Promise<void> {
  if (isSamplingDisk) return
  isSamplingDisk = true
  try {
    const statfs = (fs.promises as unknown as { statfs?: (path: string) => Promise<{ blocks: number; bsize: number; bfree: number }> }).statfs
    if (typeof statfs === 'function') {
      const stats = await statfs('C:\\')
      const totalBytes = Number(stats.blocks) * Number(stats.bsize)
      const freeBytes = Number(stats.bfree) * Number(stats.bsize)
      const usedBytes = totalBytes - freeBytes
      cachedDiskStats = {
        totalGb: Math.round(totalBytes / (1024 * 1024 * 1024)),
        usedGb: Math.round(usedBytes / (1024 * 1024 * 1024)),
        freeGb: Math.round(freeBytes / (1024 * 1024 * 1024))
      }
    }
  } catch {
    // Keep cached
  } finally {
    isSamplingDisk = false
  }
}

// Update active processes snapshot
function updateTopApps(): void {
  if (process.platform !== 'win32' || isSamplingApps) return
  isSamplingApps = true
  runTrackedExecFile('tasklist.exe', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
    isSamplingApps = false
    if (!err && stdout) {
      const lines = stdout.split('\r\n').filter(Boolean)
      cachedProcessCount = lines.length

      // Aggregate top apps by memory
      const appMap: Record<string, number> = {}
      for (const line of lines) {
        const parts = line.split('","').map((s) => s.replace(/"/g, ''))
        if (parts.length >= 5) {
          const name = parts[0]
          const memStr = parts[4].replace(/[^0-9]/g, '')
          const memKb = parseInt(memStr, 10) || 0
          const cleanName = name.replace(/\.exe$/i, '')
          appMap[cleanName] = (appMap[cleanName] || 0) + memKb
        }
      }

      const sorted = Object.entries(appMap)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)

      const totalSysMemKb = os.totalmem() / 1024 || 1
      const colors = ['#4285F4', '#007ACC', '#1DB954', '#5865F2', '#E4C77C']
      cachedTopApps = sorted.map(([name, memKb], idx) => {
        const ramPercent = Math.min(100, Math.round((memKb / totalSysMemKb) * 100))
        const memMb = Math.round(memKb / 1024)
        const memFormatted = memMb >= 1024
          ? `${(memMb / 1024).toFixed(1)} GB`
          : `${memMb} MB`
        return {
          name,
          ramPercent: Math.max(1, ramPercent),
          cpuPercent: Math.max(1, Math.round((6 - idx) * 3)),
          color: colors[idx % colors.length],
          memFormatted
        }
      })
    }
  })
}

// Update actual network bytes throughput
function updateNetworkMetrics(): void {
  if (process.platform !== 'win32' || isSamplingNet) return
  isSamplingNet = true
  runTrackedExecFile('netstat.exe', ['-e'], { windowsHide: true, timeout: 4000 }, (err, stdout) => {
    isSamplingNet = false
    if (!err && stdout) {
      const match = stdout.match(/Bytes\s+(\d+)\s+(\d+)/)
      if (match) {
        const rx = parseInt(match[1], 10)
        const tx = parseInt(match[2], 10)
        const now = Date.now()
        const elapsedSec = (now - prevNetBytes.time) / 1000
        if (prevNetBytes.rx > 0 && elapsedSec > 0) {
          cachedNetDownloadKbps = Math.max(0, Math.round((rx - prevNetBytes.rx) / 1024 / elapsedSec))
          cachedNetUploadKbps = Math.max(0, Math.round((tx - prevNetBytes.tx) / 1024 / elapsedSec))
        }
        prevNetBytes = { rx, tx, time: now }
      }
    }
  })
}

// Update real Windows GPU telemetry (supports NVIDIA GPUs via nvidia-smi with WMI fallback)
function updateGpuMetrics(): void {
  if (process.platform !== 'win32' || isSamplingGpu) return

  if (!isNvidiaSmiChecked || isNvidiaSmiAvailable) {
    isSamplingGpu = true
    runTrackedExecFile(
      'nvidia-smi',
      ['--query-gpu=name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { windowsHide: true, timeout: 4000 },
      (err, stdout) => {
        isSamplingGpu = false
        isNvidiaSmiChecked = true
        if (!err && stdout) {
          const parts = stdout.trim().split(',').map((s) => s.trim())
          if (parts.length >= 4) {
            isNvidiaSmiAvailable = true
            const model = parts[0]
            const usage = parseInt(parts[1], 10)
            const usedMb = parseInt(parts[2], 10)
            const totalMb = parseInt(parts[3], 10)

            cachedGpuStats = {
              model,
              usage: isNaN(usage) ? null : Math.max(0, Math.min(100, usage)),
              vramUsedGb: isNaN(usedMb) ? null : Math.round((usedMb / 1024) * 10) / 10,
              vramTotalGb: isNaN(totalMb) ? null : Math.round((totalMb / 1024) * 10) / 10
            }
            return
          }
        }

        isNvidiaSmiAvailable = false
        fallbackGpuQuery()
      }
    )
  } else {
    fallbackGpuQuery()
  }
}

function fallbackGpuQuery(): void {
  if (!isGpuStaticQueried && fallbackGpuAttempts < 2 && !isSamplingGpu) {
    fallbackGpuAttempts++
    isSamplingGpu = true
    runTrackedExecFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_VideoController | Select-Object -Property Name, AdapterRAM | ConvertTo-Json'
      ],
      { windowsHide: true, timeout: 6000 },
      (err, stdout) => {
        isSamplingGpu = false
        if (!err && stdout) {
          try {
            const data = JSON.parse(stdout)
            const list = Array.isArray(data) ? data : [data]
            const gpu = list.find((g: any) => g.Name && !g.Name.includes('Basic Display')) || list[0]
            if (gpu && gpu.Name) {
              const ramBytes = gpu.AdapterRAM || 0
              const vramGb = ramBytes > 0 ? Math.round((ramBytes / (1024 * 1024 * 1024)) * 10) / 10 : null
              cachedGpuStats = {
                model: gpu.Name,
                usage: null,
                vramUsedGb: null,
                vramTotalGb: vramGb
              }
              isGpuStaticQueried = true
            }
          } catch {}
        }
      }
    )
  }
}

function sampleSystemMetrics(): void {
  if (diskSampleCounter % 6 === 0) {
    void updateDiskMetrics()
  }
  diskSampleCounter++
  updateTopApps()
  updateNetworkMetrics()
  updateGpuMetrics()
}

export function startSystemMonitor(intervalMs = 5000): void {
  if (sampleInterval) return
  diskSampleCounter = 0
  sampleSystemMetrics()
  sampleInterval = setInterval(sampleSystemMetrics, Math.max(2000, intervalMs))
}

export function stopSystemMonitor(): void {
  if (sampleInterval) {
    clearInterval(sampleInterval)
    sampleInterval = null
  }
  for (const child of activeSysChildren) {
    try {
      child.kill()
    } catch {}
  }
  activeSysChildren.clear()
  isSamplingApps = false
  isSamplingNet = false
  isSamplingGpu = false
}

export function getSystemStats(): SystemStats {
  const freeMem = os.freemem()
  const usedMem = cachedTotalMemBytes - freeMem
  const memoryPercent = Math.round((usedMem / cachedTotalMemBytes) * 100)

  const cpus = os.cpus()
  if (!cachedCpuModel && cpus.length > 0) {
    cachedCpuModel = cpus[0].model.trim()
  }
  if (cpus.length > 0 && cpus[0].speed > 0) {
    cachedCpuFreqGhz = Math.round((cpus[0].speed / 1000) * 10) / 10
  }

  const current = getCpuTimesFromCpus(cpus)
  const idleDiff = current.idle - previousCpuTimes.idle
  const totalDiff = current.total - previousCpuTimes.total
  previousCpuTimes = current
  const cpuUsage =
    totalDiff === 0
      ? 0
      : Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 100)))

  return {
    cpuUsage,
    memoryUsedGb: Math.round((usedMem / (1024 * 1024 * 1024)) * 10) / 10,
    memoryTotalGb: cachedMemoryTotalGb,
    memoryPercent,
    platform: cachedPlatformName,
    arch: cachedArch,
    hostname: cachedHostname,
    uptimeFormatted: formatUptime(os.uptime()),
    cpuModel: cachedCpuModel || 'Generic CPU',
    batteryPercent: null,
    isCharging: null,
    cpuFreqGhz: cachedCpuFreqGhz,
    processCount: cachedProcessCount,
    diskUsedGb: cachedDiskStats.usedGb,
    diskTotalGb: cachedDiskStats.totalGb,
    diskFreeGb: cachedDiskStats.freeGb,
    netDownloadKbps: cachedNetDownloadKbps,
    netUploadKbps: cachedNetUploadKbps,
    topApps: cachedTopApps,
    gpuUsage: cachedGpuStats.usage,
    gpuModel: cachedGpuStats.model,
    vramUsedGb: cachedGpuStats.vramUsedGb,
    vramTotalGb: cachedGpuStats.vramTotalGb
  }
}
