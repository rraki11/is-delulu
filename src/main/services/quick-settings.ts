import { ChildProcess, spawn } from 'child_process'
import { randomUUID } from 'crypto'
import { unlinkSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  QuickSettingsState,
  WifiNetworkItem,
  BluetoothDeviceItem,
  AudioOutputDeviceItem
} from '../../shared/types'
import { getMediaState } from './media'

let cachedState: QuickSettingsState = {
  wifi: {
    enabled: false,
    connected: false,
    ssid: null,
    signal: 0,
    status: 'Off',
    hasAdapter: true
  },
  bluetooth: {
    enabled: false,
    hasHardware: true,
    status: 'Off',
    connectedDevice: null
  },
  audio: {
    defaultOutputName: 'Speakers',
    masterVolume: 75,
    isMuted: false
  },
  darkMode: {
    enabled: true,
    appsUseLightTheme: 0,
    systemUsesLightTheme: 0
  },
  energySaver: {
    enabled: false,
    supported: true,
    batteryPercent: 100,
    isPluggedIn: true
  },
  timestamp: 0
}

let updateListeners: ((state: QuickSettingsState) => void)[] = []
let pollTimer: NodeJS.Timeout | null = null
let isPolling = false
let isInitialPopulated = false
const activeChildProcesses = new Set<ChildProcess>()
const pendingTimers = new Set<NodeJS.Timeout>()

function scheduleTrackedTimeout(fn: () => void, ms: number): void {
  const timer = setTimeout(() => {
    pendingTimers.delete(timer)
    fn()
  }, ms)
  pendingTimers.add(timer)
}

function escapeXmlAndShellSafeBase64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64')
}

export function getCachedQuickSettingsState(): QuickSettingsState {
  return cachedState
}

export function isQuickSettingsPopulated(): boolean {
  return isInitialPopulated
}

export function onQuickSettingsChange(listener: (state: QuickSettingsState) => void): () => void {
  updateListeners.push(listener)
  return () => {
    updateListeners = updateListeners.filter((l) => l !== listener)
  }
}

function broadcastState(state: QuickSettingsState): void {
  cachedState = { ...state }
  for (const listener of updateListeners) {
    try {
      listener(cachedState)
    } catch (err) {
      console.error('[QuickSettingsService] Listener notification error:', err)
    }
  }
}

// In-flight operation generation counters to prevent background polling stomps
let btOpGen = 0
let wifiOpGen = 0
let esOpGen = 0

/**
 * Execute PowerShell script asynchronously with safe UTF-16LE Base64 encoding.
 * Eliminates command-line length limits, quoting issues, and CLIXML progress stream noise.
 */
function runPowerShellScript(script: string, timeoutMs = 8000): Promise<string> {
  return new Promise((resolve, reject) => {
    const fullScript = `$ProgressPreference = 'SilentlyContinue'\n${script}\n`
    const scriptPath = join(tmpdir(), `is-delulu-qs-${randomUUID()}.ps1`)

    try {
      writeFileSync(scriptPath, fullScript, 'utf8')
    } catch (writeErr) {
      reject(writeErr)
      return
    }

    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    )
    activeChildProcesses.add(child)

    let stdout = ''
    let stderr = ''
    let settled = false

    const cleanup = (): void => {
      clearTimeout(timeoutId)
      activeChildProcesses.delete(child)
      try {
        unlinkSync(scriptPath)
      } catch {}
    }

    const timeoutId = setTimeout(() => {
      if (settled) return
      settled = true
      cleanup()
      try {
        if (!child.killed) child.kill()
      } catch {}
      reject(new Error(`PowerShell command timed out after ${timeoutMs}ms`))
    }, timeoutMs)

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8')
    })
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8')
    })

    child.on('close', (code) => {
      if (settled) return
      settled = true
      cleanup()
      const trimmedOut = stdout.trim()
      const jsonStart = trimmedOut.indexOf('{')
      const arrayStart = trimmedOut.indexOf('[')
      let startIdx = -1
      if (jsonStart !== -1 && arrayStart !== -1) {
        startIdx = Math.min(jsonStart, arrayStart)
      } else if (jsonStart !== -1) {
        startIdx = jsonStart
      } else if (arrayStart !== -1) {
        startIdx = arrayStart
      }

      if (startIdx !== -1) {
        resolve(trimmedOut.slice(startIdx))
      } else if (code === 0) {
        resolve(trimmedOut)
      } else {
        reject(new Error(stderr.trim() || `PowerShell exited with code ${code}`))
      }
    })

    child.on('error', (err) => {
      if (settled) return
      settled = true
      cleanup()
      reject(err)
    })
  })
}

// Persistent PowerShell worker so Add-Type / WinRT assemblies are loaded once per session
let queryWorker: ChildProcess | null = null
let workerScriptPath: string | null = null
let queryWorkerBuffer = ''
let queryWorkerQueue: Promise<string> = Promise.resolve('')
let pendingWorkerResolve: ((line: string) => void) | null = null
let pendingWorkerReject: ((err: Error) => void) | null = null
let pendingWorkerTimer: NodeJS.Timeout | null = null
let isWorkerStopped = false

const PERSISTENT_QUERY_DAEMON_SCRIPT = `
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
    [Windows.Devices.Radios.Radio, Windows.System, ContentType = WindowsRuntime] | Out-Null
    [Windows.System.Power.PowerManager, Windows.System.Power, ContentType = WindowsRuntime] | Out-Null
} catch {}

try {
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDevice_Q {
    int Activate(ref Guid id, int clsCtx, int activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object aev);
    int OpenPropertyStore(int stgmAccess, out IPropertyStore_Q ppProperties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    int GetState(out int pdwState);
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPropertyStore_Q {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out IntPtr pkey);
    int GetValue(ref PROPERTYKEY_Q key, out PROPVARIANT_Q pv);
}

[StructLayout(LayoutKind.Sequential, Pack = 4)]
public struct PROPERTYKEY_Q {
    public Guid fmtid;
    public uint pid;
}

[StructLayout(LayoutKind.Explicit)]
public struct PROPVARIANT_Q {
    [FieldOffset(0)] public short vt;
    [FieldOffset(8)] public IntPtr pwszVal;
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDeviceEnumerator_Q {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice_Q endpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
public class MMDeviceEnumeratorComObject_Q {}

public class AudioQueryHelper_Q {
    private static void ReleaseCom(object obj) {
        if (obj != null) {
            try {
                if (Marshal.IsComObject(obj)) {
                    Marshal.FinalReleaseComObject(obj);
                }
            } catch {}
        }
    }

    public static string GetDefaultName() {
        IMMDeviceEnumerator_Q enumerator = null;
        IMMDevice_Q dev = null;
        IPropertyStore_Q store = null;
        PROPVARIANT_Q pv = new PROPVARIANT_Q();
        try {
            enumerator = (IMMDeviceEnumerator_Q)new MMDeviceEnumeratorComObject_Q();
            enumerator.GetDefaultAudioEndpoint(0, 0, out dev);
            if (dev == null) return "Speakers";

            dev.OpenPropertyStore(0, out store);
            if (store == null) return "Speakers";

            var key = new PROPERTYKEY_Q {
                fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"),
                pid = 14
            };
            store.GetValue(ref key, out pv);
            string name = pv.pwszVal != IntPtr.Zero ? Marshal.PtrToStringUni(pv.pwszVal) : null;
            return string.IsNullOrEmpty(name) ? "Speakers" : name;
        } catch {
            return "Speakers";
        } finally {
            if (pv.pwszVal != IntPtr.Zero) {
                try { Marshal.FreeCoTaskMem(pv.pwszVal); } catch {}
            }
            ReleaseCom(store);
            ReleaseCom(dev);
            ReleaseCom(enumerator);
        }
    }
}

public struct SYSTEM_POWER_STATUS_Q {
    public byte ACLineStatus;
    public byte BatteryFlag;
    public byte BatteryLifePercent;
    public byte SystemStatusFlag;
    public int BatteryLifeTime;
    public int BatteryFullLifeTime;
}

public class PowerStatusNative_Q {
    [DllImport("kernel32.dll")]
    public static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS_Q status);

    [DllImport("ntdll.dll")]
    public static extern int NtQueryWnfStateData(ref ulong StateName, IntPtr TypeId, IntPtr ExplicitScope, out uint ChangeStamp, byte[] Buffer, ref uint BufferSize);

    public static int GetEnergySaverWnfMode() {
        try {
            ulong wnf = 0x41c6013da3bc2875UL;
            uint chg = 0;
            byte[] buf = new byte[64];
            uint sz = (uint)buf.Length;
            int status = NtQueryWnfStateData(ref wnf, IntPtr.Zero, IntPtr.Zero, out chg, buf, ref sz);
            if (status == 0 && sz >= 4) {
                return BitConverter.ToInt32(buf, 0);
            }
        } catch {}
        return -1;
    }
}
'@ -Language CSharp -ErrorAction SilentlyContinue
} catch {}

$script:btDevCache = $null
$script:btDevCacheExpiresAt = 0L
$script:lastBtEnabled = $null

function Get-QuickSettingsSnapshot {
    param([bool]$IncludeSystemMeta = $true)
    # 1. Multi-Source Wi-Fi and Bluetooth Detection
    $wifi = @{
        enabled = $false
        connected = $false
        ssid = $null
        signal = 0
        status = 'Off'
        hasAdapter = $false
        internet = $false
        diagnosticSource = 'None'
        interfaceName = $null
    }
    $bt = @{
        enabled = $false
        hasHardware = $false
        status = 'Unavailable'
        connectedDevice = $null
    }

    # Source A: netsh wlan show interfaces (authoritative active WLAN adapter and live association)
    $netshOut = netsh wlan show interfaces 2>$null

    if ($netshOut) {
        $hasHeader = $false
        $isRadioSoftwareOff = $false
        $isRadioHardwareOff = $false
        $wlanState = $null
        $wlanSSID = $null
        $wlanSignal = 0
        $wlanInterface = $null

        foreach ($rawLine in $netshOut) {
            $trimmed = $rawLine.Trim()
            if ($trimmed.Length -eq 0) { continue }

            if ($trimmed -match 'There is \\d+ interface' -or $trimmed -match 'There are \\d+ interface') {
                $hasHeader = $true
                $wifi.hasAdapter = $true
            }

            $colonIdx = $trimmed.IndexOf(':')
            if ($colonIdx -gt 0) {
                $key = $trimmed.Substring(0, $colonIdx).Trim()
                $val = $trimmed.Substring($colonIdx + 1).Trim()

                if ($key -eq 'Name') {
                    if (-not $wlanInterface) { $wlanInterface = $val; $wifi.interfaceName = $val; $wifi.hasAdapter = $true }
                } elseif ($key -eq 'State') {
                    $wlanState = $val.ToLower()
                } elseif ($key -eq 'SSID' -and -not $trimmed.StartsWith('BSSID') -and -not $trimmed.StartsWith('AP BSSID')) {
                    if ($val.Length -gt 0) { $wlanSSID = $val }
                } elseif ($key -eq 'Signal') {
                    $digits = ($val -replace '[^0-9]', '')
                    if ($digits.Length -gt 0) {
                        $sigNum = [int]$digits
                        if ($sigNum -gt $wlanSignal) { $wlanSignal = $sigNum }
                    }
                } elseif ($key -eq 'Radio status') {
                    if ($val -match 'Software Off') { $isRadioSoftwareOff = $true }
                    if ($val -match 'Hardware Off') { $isRadioHardwareOff = $true }
                }
            } else {
                if ($trimmed -match 'Software Off') { $isRadioSoftwareOff = $true }
                if ($trimmed -match 'Hardware Off') { $isRadioHardwareOff = $true }
            }
        }

        if ($wlanInterface -or $hasHeader) {
            $wifi.hasAdapter = $true
            if ($isRadioSoftwareOff -or $isRadioHardwareOff) {
                $wifi.enabled = $false
                $wifi.connected = $false
                $wifi.status = 'Off'
                $wifi.diagnosticSource = 'netsh(RadioOff)'
            } elseif ($wlanState -eq 'connected') {
                $wifi.enabled = $true
                $wifi.connected = $true
                $wifi.status = 'Connected'
                $wifi.ssid = $wlanSSID
                $wifi.signal = $wlanSignal
                $wifi.diagnosticSource = 'netsh(Connected)'
            } elseif ($wlanState -match 'associat|authenticat|connecting') {
                $wifi.enabled = $true
                $wifi.connected = $false
                $wifi.status = 'Connecting'
                $wifi.ssid = $wlanSSID
                $wifi.signal = $wlanSignal
                $wifi.diagnosticSource = 'netsh(Connecting)'
            } elseif ($wlanState -eq 'disconnected') {
                $wifi.enabled = $true
                $wifi.connected = $false
                $wifi.status = 'Not connected'
                $wifi.diagnosticSource = 'netsh(Disconnected)'
            }
        }
    }

    # Source B: WinRT Radio API (authoritative radio hardware state for Wi-Fi and Bluetooth)
    try {
        $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition
        } | Select-Object -First 1

        if ($asTask) {
            $asyncOp = [Windows.Devices.Radios.Radio]::GetRadiosAsync()
            $radioListType = [System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]
            $method = $asTask.MakeGenericMethod($radioListType)
            $task = $method.Invoke($null, @($asyncOp))
            $task.Wait()
            $radios = $task.Result

            $wifiRadio = $radios | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1
            if ($wifiRadio) {
                $wifi.hasAdapter = $true
                $wifi.enabled = ($wifiRadio.State.ToString() -eq 'On')
                $wifi.status = if ($wifi.enabled) { 'Disconnected' } else { 'Off' }
                $isRadioOn = $wifi.enabled

                if (-not $isRadioOn -and -not $wifi.connected) {
                    $wifi.enabled = $false
                    $wifi.status = 'Off'
                    $wifi.diagnosticSource = "$($wifi.diagnosticSource)+WinRT(Off)"
                } elseif ($isRadioOn) {
                    $wifi.enabled = $true
                    if ($wifi.status -eq 'Off' -or $wifi.status -eq 'Disconnected') {
                        $wifi.status = if ($wifi.connected) { 'Connected' } elseif ($wlanState -match 'associat|authenticat|connecting') { 'Connecting' } else { 'Not connected' }
                    }
                    $wifi.diagnosticSource = "$($wifi.diagnosticSource)+WinRT(On)"
                }
            }

            $btRadio = $radios | Where-Object { $_.Kind -eq 'Bluetooth' } | Select-Object -First 1
            if ($btRadio) {
                $bt.hasHardware = $true
                $bt.enabled = ($btRadio.State.ToString() -eq 'On')
                $bt.status = if ($bt.enabled) { 'On' } else { 'Off' }
            }
        }
    } catch {}

    # Source C: Network List Manager (NLM) Profile corroboration for SSID and Internet connectivity
    if ($wifi.enabled) {
        $profile = $null
        if ($wifi.interfaceName) {
            $profile = Get-NetConnectionProfile -InterfaceAlias $wifi.interfaceName -ErrorAction SilentlyContinue | Select-Object -First 1
        }
        if (-not $profile) {
            $profile = Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object {
                $_.InterfaceAlias -match 'Wi-Fi|Wireless|802\\.11'
            } | Select-Object -First 1
        }

        if ($profile -and $profile.Name) {
            $wifi.connected = $true
            $wifi.status = 'Connected'
            if (-not $wifi.ssid) { $wifi.ssid = $profile.Name }
            $wifi.diagnosticSource = "$($wifi.diagnosticSource)+NLM"
            if ($profile.IPv4Connectivity -eq 'Internet' -or $profile.IPv4Connectivity -eq 4) {
                $wifi.internet = $true
            }
        }
    }

    # Fallback physical adapter detection if no radio or netsh interface was detected
    if (-not $wifi.hasAdapter) {
        $phys = Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object {
            ($_.PhysicalMediaType -match '802\\.11' -or $_.MediaType -match '802\\.11' -or $_.InterfaceDescription -match 'Wireless|Wi-Fi|802\\.11') -and
            $_.Status -ne 'Not Present'
        } | Select-Object -First 1
        if ($phys) {
            $wifi.hasAdapter = $true
            $wifi.enabled = ($phys.Status -eq 'Up')
            $wifi.status = if ($wifi.enabled) { 'Not connected' } else { 'Off' }
        }
    }

    if (-not $wifi.enabled) {
        $wifi.connected = $false
        $wifi.ssid = $null
        $wifi.signal = 0
        if ($wifi.hasAdapter) {
            $wifi.status = 'Off'
        }
    }

    # Corroborate Bluetooth connected device (cached 15s to avoid heavy PnP/WMI enumeration every poll)
    if ($bt.enabled) {
        $nowMs = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
        if ($script:lastBtEnabled -ne $true -or $nowMs -ge $script:btDevCacheExpiresAt) {
            $connectedDev = Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue | Where-Object {
                $_.Present -eq $true -and $_.Status -eq 'OK' -and $_.FriendlyName -notmatch 'Enumerator|Adapter|Radio|Protocol|Intel|Realtek'
            } | Select-Object -First 1
            $script:btDevCache = if ($connectedDev) { $connectedDev.FriendlyName } else { $null }
            $script:btDevCacheExpiresAt = $nowMs + 15000
        }
        $bt.connectedDevice = $script:btDevCache
    } else {
        $script:btDevCache = $null
        $script:btDevCacheExpiresAt = 0L
    }
    $script:lastBtEnabled = $bt.enabled

    # 3. Audio Device via CoreAudio IMMDeviceEnumerator
    $audioDevice = 'Speakers'
    try {
        $audioDevice = [AudioQueryHelper_Q]::GetDefaultName()
    } catch {}

    # 4 & 5. Dark Mode + Energy Saver (polled only on bootstrap / explicit FULL query; live updates come from nativeTheme & battery-daemon)
    $darkMode = $null
    $energySaver = $null
    if ($IncludeSystemMeta) {
        $darkMode = @{
            enabled = $true
            appsUseLightTheme = 0
            systemUsesLightTheme = 0
        }
        try {
            $themeKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
            $apps = (Get-ItemPropertyValue -Path $themeKey -Name 'AppsUseLightTheme' -ErrorAction SilentlyContinue)
            $sys = (Get-ItemPropertyValue -Path $themeKey -Name 'SystemUsesLightTheme' -ErrorAction SilentlyContinue)
            if ($apps -ne $null) { $darkMode.appsUseLightTheme = [int]$apps }
            if ($sys -ne $null) { $darkMode.systemUsesLightTheme = [int]$sys }
            $darkMode.enabled = ($darkMode.appsUseLightTheme -eq 0)
        } catch {}

        $energySaver = @{
            enabled = $false
            supported = $true
            batteryPercent = 100
            isPluggedIn = $true
        }
        try {
            $pStatus = New-Object SYSTEM_POWER_STATUS_Q
            if ([PowerStatusNative_Q]::GetSystemPowerStatus([ref]$pStatus)) {
                $energySaver.enabled = (($pStatus.SystemStatusFlag -band 1) -eq 1)
                if ($pStatus.BatteryLifePercent -ne 255) {
                    $energySaver.batteryPercent = [int]$pStatus.BatteryLifePercent
                }
                $energySaver.isPluggedIn = ($pStatus.ACLineStatus -eq 1)
            }

            try {
                $rtStatus = [Windows.System.Power.PowerManager]::EnergySaverStatus
                if ($rtStatus -eq [Windows.System.Power.EnergySaverStatus]::On) {
                    $energySaver.enabled = $true
                } elseif ($rtStatus -eq [Windows.System.Power.EnergySaverStatus]::Off) {
                    $energySaver.enabled = $false
                }
                $rtCharge = [Windows.System.Power.PowerManager]::RemainingChargePercent
                if ($rtCharge -ge 0 -and $rtCharge -le 100) {
                    $energySaver.batteryPercent = $rtCharge
                }
                $rtSupply = [Windows.System.Power.PowerManager]::PowerSupplyStatus
                if ($rtSupply -eq [Windows.System.Power.PowerSupplyStatus]::Adequate) {
                    $energySaver.isPluggedIn = $true
                }
            } catch {}

            # Windows 11 24H2/26H2: Always-on Energy Saver on AC power is reflected in WNF state 0x41c6013da3bc2875
            $wnfEs = [PowerStatusNative_Q]::GetEnergySaverWnfMode()
            if ($wnfEs -eq 1) {
                $energySaver.enabled = $true
            }
        } catch {}
    }

    $result = [PSCustomObject]@{
        wifi = $wifi
        bluetooth = $bt
        audioDevice = $audioDevice
        darkMode = $darkMode
        energySaver = $energySaver
        timestamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    }
    return $result
}

while (($cmdLine = [Console]::In.ReadLine()) -ne $null) {
    $cmd = $cmdLine.Trim()
    if ($cmd -eq 'EXIT') { break }
    if ($cmd -eq 'QUERY FULL' -or $cmd -eq 'QUERY') {
        $snap = Get-QuickSettingsSnapshot -IncludeSystemMeta:($cmd -eq 'QUERY FULL')
        [Console]::Out.WriteLine(($snap | ConvertTo-Json -Depth 4 -Compress))
        [Console]::Out.Flush()
    }
}
`

function ensureQueryWorker(): ChildProcess {
  if (queryWorker && !queryWorker.killed && queryWorker.exitCode === null) {
    return queryWorker
  }

  queryWorkerBuffer = ''
  workerScriptPath = join(tmpdir(), 'is-delulu-qs-worker.ps1')
  writeFileSync(workerScriptPath, PERSISTENT_QUERY_DAEMON_SCRIPT, 'utf8')
  const worker = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', workerScriptPath],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
  )

  worker.stdout.on('data', (chunk) => {
    queryWorkerBuffer += chunk.toString('utf8')
    const lines = queryWorkerBuffer.split(/\r?\n/)
    queryWorkerBuffer = lines.pop() ?? ''

    for (const rawLine of lines) {
      const trimmed = rawLine.trim()
      if (!trimmed) continue
      const jsonIdx = trimmed.indexOf('{')
      if (jsonIdx !== -1 && pendingWorkerResolve) {
        const res = pendingWorkerResolve
        if (pendingWorkerTimer) clearTimeout(pendingWorkerTimer)
        pendingWorkerTimer = null
        pendingWorkerResolve = null
        pendingWorkerReject = null
        res(trimmed.slice(jsonIdx))
      }
    }
  })

  worker.stdin.on('error', () => {
    // Ignore EPIPE during teardown
  })

  worker.on('close', () => {
    if (queryWorker === worker) {
      queryWorker = null
    }
    if (pendingWorkerReject) {
      const rej = pendingWorkerReject
      if (pendingWorkerTimer) clearTimeout(pendingWorkerTimer)
      pendingWorkerTimer = null
      pendingWorkerResolve = null
      pendingWorkerReject = null
      rej(new Error('QuickSettings PowerShell query worker exited'))
    }
  })

  worker.on('error', (err) => {
    if (pendingWorkerReject) {
      const rej = pendingWorkerReject
      if (pendingWorkerTimer) clearTimeout(pendingWorkerTimer)
      pendingWorkerTimer = null
      pendingWorkerResolve = null
      pendingWorkerReject = null
      rej(err)
    }
  })

  queryWorker = worker
  return worker
}

function runWorkerQuery(includeSystemMeta = false): Promise<string> {
  const execPromise = queryWorkerQueue.then(
    () =>
      new Promise<string>((resolve, reject) => {
        if (isWorkerStopped) {
          reject(new Error('QuickSettings monitor is stopped'))
          return
        }
        try {
          const worker = ensureQueryWorker()
          pendingWorkerResolve = resolve
          pendingWorkerReject = reject
          pendingWorkerTimer = setTimeout(() => {
            if (pendingWorkerReject === reject) {
              pendingWorkerTimer = null
              pendingWorkerResolve = null
              pendingWorkerReject = null
              try {
                if (!worker.killed) worker.kill()
              } catch {}
              queryWorker = null
              reject(new Error('QuickSettings worker query timed out'))
            }
          }, 8000)
          if (!worker.stdin || !worker.stdin.writable) {
            if (pendingWorkerTimer) clearTimeout(pendingWorkerTimer)
            pendingWorkerTimer = null
            pendingWorkerResolve = null
            pendingWorkerReject = null
            reject(new Error('QuickSettings worker stdin unavailable'))
            return
          }
          worker.stdin.write(includeSystemMeta ? 'QUERY FULL\n' : 'QUERY\n')
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)))
        }
      })
  )
  // Keep the serialized queue healthy even if an individual query fails
  queryWorkerQueue = execPromise.catch(() => '')
  return execPromise
}

function stopQueryWorker(): void {
  isWorkerStopped = true
  if (pendingWorkerTimer) {
    clearTimeout(pendingWorkerTimer)
    pendingWorkerTimer = null
  }
  if (pendingWorkerReject) {
    pendingWorkerReject(new Error('QuickSettings monitor stopped'))
    pendingWorkerResolve = null
    pendingWorkerReject = null
  }
  if (queryWorker) {
    try {
      if (queryWorker.stdin && queryWorker.stdin.writable) {
        queryWorker.stdin.write('EXIT\n')
        queryWorker.stdin.end()
      }
    } catch {}
    try {
      if (!queryWorker.killed) queryWorker.kill()
    } catch {}
    queryWorker = null
  }
  if (workerScriptPath) {
    try {
      unlinkSync(workerScriptPath)
    } catch {}
    workerScriptPath = null
  }
}

let activeQueryPromise: Promise<QuickSettingsState> | null = null

/**
 * Fetches the complete confirmed Windows 11 system state for all Quick Settings tiles.
 * Uses structured native Windows objects (Get-NetAdapter, Get-NetConnectionProfile,
 * WinRT Radios, CoreAudio IMMDeviceEnumerator, Personalize Registry, and GetSystemPowerStatus).
 */
export async function queryQuickSettingsState(): Promise<QuickSettingsState> {
  if (activeQueryPromise) {
    return activeQueryPromise
  }
  activeQueryPromise = performQueryQuickSettingsState().finally(() => {
    activeQueryPromise = null
  })
  return activeQueryPromise
}

function hasQuickSettingsChanged(prev: QuickSettingsState, next: QuickSettingsState): boolean {
  return (
    prev.wifi.enabled !== next.wifi.enabled ||
    prev.wifi.connected !== next.wifi.connected ||
    prev.wifi.ssid !== next.wifi.ssid ||
    prev.wifi.signal !== next.wifi.signal ||
    prev.wifi.status !== next.wifi.status ||
    prev.wifi.hasAdapter !== next.wifi.hasAdapter ||
    prev.wifi.internet !== next.wifi.internet ||
    prev.bluetooth.enabled !== next.bluetooth.enabled ||
    prev.bluetooth.hasHardware !== next.bluetooth.hasHardware ||
    prev.bluetooth.status !== next.bluetooth.status ||
    prev.bluetooth.connectedDevice !== next.bluetooth.connectedDevice ||
    prev.audio.defaultOutputName !== next.audio.defaultOutputName ||
    prev.audio.masterVolume !== next.audio.masterVolume ||
    prev.audio.isMuted !== next.audio.isMuted ||
    prev.darkMode.enabled !== next.darkMode.enabled ||
    prev.darkMode.appsUseLightTheme !== next.darkMode.appsUseLightTheme ||
    prev.darkMode.systemUsesLightTheme !== next.darkMode.systemUsesLightTheme ||
    prev.energySaver.enabled !== next.energySaver.enabled ||
    prev.energySaver.supported !== next.energySaver.supported ||
    prev.energySaver.batteryPercent !== next.energySaver.batteryPercent ||
    prev.energySaver.isPluggedIn !== next.energySaver.isPluggedIn
  )
}

async function performQueryQuickSettingsState(): Promise<QuickSettingsState> {
  try {
    const rawJson = await runWorkerQuery(!isInitialPopulated)
    if (rawJson && (rawJson.startsWith('{') || rawJson.startsWith('['))) {
      const parsed = JSON.parse(rawJson)

      // Merge with live media/audio master volume state
      let media: ReturnType<typeof getMediaState> | null = null
      try {
        media = getMediaState()
      } catch {
        media = null
      }
      const masterVolume = media?.volume ?? cachedState.audio.masterVolume
      const isMuted = media?.isMuted ?? cachedState.audio.isMuted

      const nextState: QuickSettingsState = {
        wifi: parsed.wifi,
        bluetooth: parsed.bluetooth,
        audio: {
          defaultOutputName: parsed.audioDevice || 'Speakers',
          masterVolume,
          isMuted
        },
        darkMode: parsed.darkMode ?? cachedState.darkMode,
        energySaver: parsed.energySaver ?? cachedState.energySaver,
        timestamp: parsed.timestamp || Date.now()
      }

      if (!isInitialPopulated || hasQuickSettingsChanged(cachedState, nextState)) {
        // Diagnostic log only on initial population or meaningful state change (never logs credentials)
        console.log(
          `[QuickSettings:WiFi:Diag] Source: ${nextState.wifi.diagnosticSource || 'unknown'}, State: ${nextState.wifi.status}, Connected: ${nextState.wifi.connected}, SSID: ${nextState.wifi.ssid || '(none)'}, Signal: ${nextState.wifi.signal}%, Internet: ${nextState.wifi.internet ?? false}, RadioEnabled: ${nextState.wifi.enabled}`
        )
      }

      cachedState = nextState
      isInitialPopulated = true
      return nextState
    }
  } catch (err) {
    if (!isWorkerStopped) {
      console.warn('[QuickSettingsService] State query warning, returning cached state:', err)
    }
  }

  return cachedState
}

let activeToggleCount = 0

/**
 * Toggle or execute real action for quick setting target
 */
export async function toggleQuickSettingAction(
  target: 'wifi' | 'bluetooth' | 'darkmode' | 'energysaver',
  requestedValue?: boolean
): Promise<QuickSettingsState> {
  const run = async (): Promise<QuickSettingsState> => {
    const current = cachedState
    activeToggleCount++
    try {
      switch (target) {
    case 'wifi': {
      const opGen = ++wifiOpGen
      const next = typeof requestedValue === 'boolean' ? requestedValue : !current.wifi.enabled
      const psState = next ? 'On' : 'Off'
      const toggleScript = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
[Windows.Devices.Radios.Radio, Windows.System, ContentType = WindowsRuntime] | Out-Null
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition
} | Select-Object -First 1

$finalState = '${current.wifi.enabled ? 'On' : 'Off'}'
if ($asTask) {
    $accessMethod = $asTask.MakeGenericMethod([Windows.Devices.Radios.RadioAccessStatus])
    $radioListType = [System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]
    $method = $asTask.MakeGenericMethod($radioListType)
    $setMethod = $asTask.MakeGenericMethod([Windows.Devices.Radios.RadioAccessStatus])

    try {
        $accTask = $accessMethod.Invoke($null, @([Windows.Devices.Radios.Radio]::RequestAccessAsync()))
        $accTask.Wait()
    } catch {}

    $task = $method.Invoke($null, @([Windows.Devices.Radios.Radio]::GetRadiosAsync()))
    $task.Wait()
    $w = $task.Result | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1
    if ($w) {
        $finalState = $w.State.ToString()
        $st = if ('${psState}' -eq 'On') { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
        $setTask = $setMethod.Invoke($null, @($w.SetStateAsync($st)))
        $setTask.Wait()

        # Transition-wait loop: wait up to 3500ms for Wi-Fi radio hardware state to confirm
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        while ($sw.ElapsedMilliseconds -lt 3500) {
            $task2 = $method.Invoke($null, @([Windows.Devices.Radios.Radio]::GetRadiosAsync()))
            $task2.Wait()
            $checkW = $task2.Result | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1
            if ($checkW) {
                $finalState = $checkW.State.ToString()
                if ($finalState -eq '${psState}') {
                    break
                }
            }
            Start-Sleep -Milliseconds 100
        }
    }
}
if ('${psState}' -eq 'Off' -and $finalState -eq 'Off') {
    netsh wlan disconnect 2>$null | Out-Null
}
$finalState
`
      const confirmed = await runPowerShellScript(toggleScript).catch(() =>
        current.wifi.enabled ? 'On' : 'Off'
      )
      if (opGen !== wifiOpGen) return cachedState
      const isWifiOn = confirmed.trim() === 'On'
      const nextWifi = isWifiOn
        ? { ...cachedState.wifi, enabled: true, status: 'Connecting' as const }
        : { ...cachedState.wifi, enabled: false, connected: false, status: 'Off' as const, ssid: null, signal: 0 }
      broadcastState({ ...cachedState, wifi: nextWifi })

      // Query Windows for fresh connection/SSID state after radio change
      scheduleTrackedTimeout(async () => {
        const refreshed = await queryQuickSettingsState()
        broadcastState(refreshed)
      }, isWifiOn ? 1200 : 300)
      break
    }

    case 'bluetooth': {
      const opGen = ++btOpGen
      const next = typeof requestedValue === 'boolean' ? requestedValue : !current.bluetooth.enabled
      const psState = next ? 'On' : 'Off'
      const toggleScript = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
[Windows.Devices.Radios.Radio, Windows.System, ContentType = WindowsRuntime] | Out-Null
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition
} | Select-Object -First 1

$finalState = '${psState}'
if ($asTask) {
    $radioListType = [System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]
    $method = $asTask.MakeGenericMethod($radioListType)
    $setMethod = $asTask.MakeGenericMethod([Windows.Devices.Radios.RadioAccessStatus])

    $task = $method.Invoke($null, @([Windows.Devices.Radios.Radio]::GetRadiosAsync()))
    $task.Wait()
    $b = $task.Result | Where-Object { $_.Kind -eq 'Bluetooth' } | Select-Object -First 1

    if ($b) {
        $st = if ('${psState}' -eq 'On') { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
        $setTask = $setMethod.Invoke($null, @($b.SetStateAsync($st)))
        $setTask.Wait()

        # Transition-wait loop: wait up to 4s for radio hardware state to confirm
        $sw = [System.Diagnostics.Stopwatch]::StartNew()
        while ($sw.ElapsedMilliseconds -lt 4000) {
            $task2 = $method.Invoke($null, @([Windows.Devices.Radios.Radio]::GetRadiosAsync()))
            $task2.Wait()
            $checkB = $task2.Result | Where-Object { $_.Kind -eq 'Bluetooth' } | Select-Object -First 1
            if ($checkB -and $checkB.State.ToString() -eq '${psState}') {
                $finalState = '${psState}'
                break
            }
            Start-Sleep -Milliseconds 100
        }
    }
}
$finalState
`
      const confirmed = await runPowerShellScript(toggleScript).catch(() => psState)
      if (opGen !== btOpGen) return cachedState
      const isBtOn = confirmed.trim() === 'On'
      broadcastState({
        ...cachedState,
        bluetooth: {
          ...cachedState.bluetooth,
          enabled: isBtOn,
          status: isBtOn ? 'On' : 'Off'
        }
      })
      break
    }

    case 'darkmode': {
      // Toggle Windows HKCU Personalize AppsUseLightTheme & SystemUsesLightTheme directly
      const nextLight =
        typeof requestedValue === 'boolean'
          ? requestedValue
            ? 0
            : 1
          : current.darkMode.enabled
          ? 1
          : 0
      const themeScript = `
$p = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
Set-ItemProperty -Path $p -Name 'AppsUseLightTheme' -Value ${nextLight} -Type DWord -Force
Set-ItemProperty -Path $p -Name 'SystemUsesLightTheme' -Value ${nextLight} -Type DWord -Force

# Broadcast WM_SETTINGCHANGE to all top-level windows
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class WinThemeBroadcaster {
    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    public static extern IntPtr SendMessageTimeout(
        IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam,
        uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
}
'@ -ErrorAction SilentlyContinue
$HWND_BROADCAST = [IntPtr]0xffff
$WM_SETTINGCHANGE = 0x001A
$res = [UIntPtr]::Zero
[WinThemeBroadcaster]::SendMessageTimeout($HWND_BROADCAST, $WM_SETTINGCHANGE, [UIntPtr]::Zero, "ImmersiveColorSet", 2, 500, [ref]$res) | Out-Null
`
      await runPowerShellScript(themeScript).catch(() => {})
      const isDark = nextLight === 0
      broadcastState({
        ...cachedState,
        darkMode: {
          ...cachedState.darkMode,
          enabled: isDark,
          appsUseLightTheme: nextLight,
          systemUsesLightTheme: nextLight
        }
      })
      break
    }

    case 'energysaver': {
      const opGen = ++esOpGen
      const next = typeof requestedValue === 'boolean' ? requestedValue : !current.energySaver.enabled
      const targetThreshold = next ? 100 : 0
      const targetPolicy = next ? 1 : 0
      const esScript = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public class EnergySaverToggleNative_T {
    [StructLayout(LayoutKind.Sequential)]
    public struct SYSTEM_POWER_STATUS_CHK {
        public byte ACLineStatus;
        public byte BatteryFlag;
        public byte BatteryLifePercent;
        public byte SystemStatusFlag;
        public int BatteryLifeTime;
        public int BatteryFullLifeTime;
    }

    [DllImport("kernel32.dll")]
    public static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS_CHK status);

    [DllImport("ntdll.dll")]
    public static extern int NtQueryWnfStateData(ref ulong StateName, IntPtr TypeId, IntPtr ExplicitScope, out uint ChangeStamp, byte[] Buffer, ref uint BufferSize);

    [DllImport("SettingsHandlers_OneCore_BatterySaver.dll")]
    public static extern int GetSetting(IntPtr hstringId, out IntPtr setting);

    [DllImport("combase.dll")] public static extern int RoGetActivationFactory(IntPtr cls, ref Guid iid, out IntPtr f);
    [DllImport("combase.dll")] public static extern int WindowsCreateString([MarshalAs(UnmanagedType.LPWStr)] string s, uint l, out IntPtr h);
    [DllImport("combase.dll")] public static extern int WindowsDeleteString(IntPtr h);

    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int QueryInterfaceDel(IntPtr p, ref Guid iid, out IntPtr o);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int GetValueDel(IntPtr p, IntPtr name, out IntPtr pv);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int SetValueDel(IntPtr p, IntPtr name, IntPtr pv);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int CreateBoolDel(IntPtr f, byte b, out IntPtr pv);
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] public delegate int GetBooleanDel(IntPtr p, out byte b);

    static IntPtr MakeHString(string s) {
        IntPtr h;
        WindowsCreateString(s, (uint)s.Length, out h);
        return h;
    }

    static T Vtbl<T>(IntPtr p, int slot) where T : class {
        return Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(p), slot * IntPtr.Size), typeof(T)) as T;
    }

    public static int ReadWnfMode() {
        try {
            ulong wnf = 0x41c6013da3bc2875UL;
            uint chg = 0;
            byte[] buf = new byte[64];
            uint sz = (uint)buf.Length;
            int st = NtQueryWnfStateData(ref wnf, IntPtr.Zero, IntPtr.Zero, out chg, buf, ref sz);
            return (st == 0 && sz >= 4) ? BitConverter.ToInt32(buf, 0) : -1;
        } catch {
            return -1;
        }
    }

    public static int SetAlwaysOn(bool enable) {
        Guid IID_ISettingsItem = new Guid("40c037cc-d8bf-489e-8697-d66baa3221bf");
        Guid IID_IPropValStatics = new Guid("629bdbc8-d932-4ff4-96b9-8d96c5c1e858");
        Guid IID_IPropertyValue = new Guid("4bd682dd-7554-40e9-9a9b-82654ede7e62");
        IntPtr hId = MakeHString("SystemSettings_PowerAndBattery_EnergySaverAlwaysOn");
        IntPtr hCls = MakeHString("Windows.Foundation.PropertyValue");
        IntPtr hVal = MakeHString("Value");
        IntPtr setting = IntPtr.Zero, item = IntPtr.Zero, pvf = IntPtr.Zero, pv = IntPtr.Zero;
        IntPtr curObj = IntPtr.Zero, curPv = IntPtr.Zero;
        try {
            int hr = GetSetting(hId, out setting);
            if (hr != 0 || setting == IntPtr.Zero) return hr;
            hr = Vtbl<QueryInterfaceDel>(setting, 0)(setting, ref IID_ISettingsItem, out item);
            if (hr != 0 || item == IntPtr.Zero) return hr;

            // SystemSettings_PowerAndBattery_EnergySaverAlwaysOn behaves as a toggle action:
            // read actual current state first and only invoke SetValue when state differs.
            int wnf = ReadWnfMode();
            bool hasCurrent = false;
            bool currentOn = false;
            if (wnf == 1 || wnf == 2) {
                hasCurrent = true;
                currentOn = (wnf == 1);
            } else if (Vtbl<GetValueDel>(item, 13)(item, hVal, out curObj) == 0 && curObj != IntPtr.Zero) {
                if (Vtbl<QueryInterfaceDel>(curObj, 0)(curObj, ref IID_IPropertyValue, out curPv) == 0 && curPv != IntPtr.Zero) {
                    byte curB = 0;
                    if (Vtbl<GetBooleanDel>(curPv, 18)(curPv, out curB) == 0) {
                        hasCurrent = true;
                        currentOn = (curB != 0);
                    }
                }
            }
            if (hasCurrent && currentOn == enable) return 0;

            hr = RoGetActivationFactory(hCls, ref IID_IPropValStatics, out pvf);
            if (hr != 0 || pvf == IntPtr.Zero) return hr;
            hr = Vtbl<CreateBoolDel>(pvf, 17)(pvf, (byte)(enable ? 1 : 0), out pv);
            if (hr != 0 || pv == IntPtr.Zero) return hr;
            return Vtbl<SetValueDel>(item, 14)(item, hVal, pv);
        } catch {
            return -1;
        } finally {
            if (curPv != IntPtr.Zero) Marshal.Release(curPv);
            if (curObj != IntPtr.Zero) Marshal.Release(curObj);
            if (pv != IntPtr.Zero) Marshal.Release(pv);
            if (pvf != IntPtr.Zero) Marshal.Release(pvf);
            if (item != IntPtr.Zero) Marshal.Release(item);
            if (setting != IntPtr.Zero) Marshal.Release(setting);
            WindowsDeleteString(hVal);
            WindowsDeleteString(hCls);
            WindowsDeleteString(hId);
        }
    }
}
'@ -ErrorAction SilentlyContinue

$esHr = [EnergySaverToggleNative_T]::SetAlwaysOn($${next ? 'true' : 'false'})
if ($esHr -ne 0) {
    powercfg /setdcvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD ${targetThreshold} 2>$null
    powercfg /setdcvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESPOLICY ${targetPolicy} 2>$null
    powercfg /setacvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD ${targetThreshold} 2>$null
    powercfg /setacvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESPOLICY ${targetPolicy} 2>$null
    powercfg /setactive SCHEME_CURRENT 2>$null
}
Start-Sleep -Milliseconds 150

$isActuallyOn = $false
$wnfMode = [EnergySaverToggleNative_T]::ReadWnfMode()
if ($wnfMode -eq 1) {
    $isActuallyOn = $true
} else {
    try {
        Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
        [Windows.System.Power.PowerManager, Windows.System, ContentType = WindowsRuntime] | Out-Null
        $rtStatus = [Windows.System.Power.PowerManager]::EnergySaverStatus
        $isActuallyOn = ($rtStatus -eq [Windows.System.Power.EnergySaverStatus]::On)
    } catch {
        try {
            $st = New-Object EnergySaverToggleNative_T+SYSTEM_POWER_STATUS_CHK
            if ([EnergySaverToggleNative_T]::GetSystemPowerStatus([ref]$st)) {
                $isActuallyOn = (($st.SystemStatusFlag -band 1) -eq 1)
            }
        } catch {}
    }
}

if ($isActuallyOn) { 'On' } else { 'Off' }
`
      const confirmed = await runPowerShellScript(esScript).catch(() =>
        current.energySaver.enabled ? 'On' : 'Off'
      )
      if (opGen !== esOpGen) return cachedState
      const isEsOn = confirmed.trim() === 'On'
      broadcastState({
        ...cachedState,
        energySaver: {
          ...cachedState.energySaver,
          enabled: isEsOn
        }
      })
      break
    }
    }
  } finally {
    activeToggleCount = Math.max(0, activeToggleCount - 1)
  }

  // Wi-Fi already schedules its own post-radio refresh; avoid duplicate concurrent queries
  if (target === 'wifi') {
    return cachedState
  }

  // Small delay so Windows applies changes before re-reading
  await new Promise((r) => setTimeout(r, 300))
  const updated = await queryQuickSettingsState()
  broadcastState(updated)
  return updated
  }

  return run()
}

/**
 * Returns available Wi-Fi networks in range using netsh wlan
 */
export async function getAvailableWifiNetworks(): Promise<WifiNetworkItem[]> {
  if (!isInitialPopulated) {
    await queryQuickSettingsState().catch(() => {})
  }

  const script = `
$activeSSID = $null
$activeSignal = 0
$netshInt = netsh wlan show interfaces 2>$null
if ($netshInt) {
    foreach ($rawLine in $netshInt) {
        $trimmed = $rawLine.Trim()
        $colonIdx = $trimmed.IndexOf(':')
        if ($colonIdx -gt 0) {
            $key = $trimmed.Substring(0, $colonIdx).Trim()
            $val = $trimmed.Substring($colonIdx + 1).Trim()
            if ($key -eq 'SSID' -and -not $trimmed.StartsWith('BSSID') -and -not $trimmed.StartsWith('AP BSSID')) {
                if ($val.Length -gt 0) { $activeSSID = $val }
            } elseif ($key -eq 'Signal') {
                $digits = ($val -replace '[^0-9]', '')
                if ($digits.Length -gt 0) {
                    $sigNum = [int]$digits
                    if ($sigNum -gt $activeSignal) { $activeSignal = $sigNum }
                }
            }
        }
    }
}
if (-not $activeSSID) {
    $p = Get-NetConnectionProfile -ErrorAction SilentlyContinue | Where-Object {
        $_.InterfaceAlias -match 'Wi-Fi|Wireless|802\\.11'
    } | Select-Object -First 1
    if ($p -and $p.Name) {
        $activeSSID = $p.Name
    }
}

$networks = @()
try {
    $netsh = netsh wlan show networks mode=Bssid 2>$null
    $current = $null

    foreach ($rawLine in $netsh) {
        $trimmed = $rawLine.Trim()
        if ($trimmed.Length -eq 0) { continue }

        $colonIdx = $trimmed.IndexOf(':')
        if ($colonIdx -gt 0) {
            $key = $trimmed.Substring(0, $colonIdx).Trim()
            $val = $trimmed.Substring($colonIdx + 1).Trim()

            if ($key -match '^SSID\\s+\\d+' -or ($key.StartsWith('SSID') -and -not $key.StartsWith('BSSID') -and $key -ne 'SSID')) {
                if ($current -and $current.ssid) {
                    $networks += [PSCustomObject]$current
                }
                $current = @{
                    ssid = $val
                    signal = 0
                    authentication = 'Open'
                    isSecure = $false
                    isConnected = ($activeSSID -and ($val -eq $activeSSID))
                }
            } elseif ($current) {
                if ($key -eq 'Authentication') {
                    $current.authentication = $val
                    if ($val -notmatch 'Open') {
                        $current.isSecure = $true
                    }
                } elseif ($key -eq 'Signal') {
                    $digits = ($val -replace '[^0-9]', '')
                    if ($digits.Length -gt 0) {
                        $sigNum = [int]$digits
                        if ($sigNum -gt $current.signal) {
                            $current.signal = $sigNum
                        }
                    }
                }
            }
        }
    }
    if ($current -and $current.ssid) {
        $networks += [PSCustomObject]$current
    }
} catch {}

if ($activeSSID) {
    $found = $networks | Where-Object { $_.ssid -eq $activeSSID } | Select-Object -First 1
    if ($found) {
        $found.isConnected = $true
        if ($activeSignal -gt 0 -and $found.signal -eq 0) {
            $found.signal = $activeSignal
        }
    } else {
        $networks += [PSCustomObject]@{
            ssid = $activeSSID
            signal = if ($activeSignal -gt 0) { $activeSignal } else { 70 }
            authentication = 'WPA2'
            isSecure = $true
            isConnected = $true
        }
    }
}

if ($networks.Count -gt 0) {
    $networks | ConvertTo-Json -Depth 2
} else {
    '[]'
}
`

  try {
    const rawJson = await runPowerShellScript(script)
    if (rawJson && (rawJson.startsWith('[') || rawJson.startsWith('{'))) {
      const parsed: any[] = rawJson.startsWith('[') ? JSON.parse(rawJson) : [JSON.parse(rawJson)]
      const activeSSID = cachedState.wifi.ssid

      const mapped = parsed
        .filter((n) => n.ssid && n.ssid.length > 0)
        .map((n) => {
          const isConn = Boolean(
            n.isConnected || (activeSSID && n.ssid.toLowerCase() === activeSSID.toLowerCase())
          )
          return {
            ssid: n.ssid,
            signal: n.signal || (isConn && cachedState.wifi.signal > 0 ? cachedState.wifi.signal : 50),
            auth: n.authentication || 'WPA2',
            isConnected: isConn
          }
        })
        .sort((a, b) => (b.isConnected ? 1 : 0) - (a.isConnected ? 1 : 0) || b.signal - a.signal)

      console.log(
        `[QuickSettings:WiFi:Diag] getAvailableWifiNetworks returning ${mapped.length} networks (active SSID: ${activeSSID || '(none)'})`
      )
      return mapped
    }
  } catch (err) {
    console.warn('[QuickSettingsService] getAvailableWifiNetworks failed:', err)
  }

  return []
}

/**
 * Connect to a Wi-Fi network with optional password
 */
export async function connectWifiNetwork(
  ssid: string,
  password?: string
): Promise<{ success: boolean; message: string }> {
  const ssidB64 = escapeXmlAndShellSafeBase64(ssid)
  console.log(`[QuickSettings:WiFi] Connecting to network: ${ssid} (password provided: ${!!password})`)

  if (!password) {
    // Attempt connecting using existing profile
    const script = `
$ssid = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${ssidB64}'))
netsh wlan connect name="$ssid" 2>&1
`
    try {
      const out = await runPowerShellScript(script)
      if (out.includes('successfully') || out.includes('completed') || out.length === 0) {
        scheduleTrackedTimeout(async () => {
          const s = await queryQuickSettingsState()
          broadcastState(s)
        }, 1200)
        return { success: true, message: `Connecting to ${ssid}...` }
      }
      return { success: false, message: out || 'Connection request failed' }
    } catch (err: any) {
      return { success: false, message: err.message || 'Failed to connect' }
    }
  }

  // WPA2-PSK Profile creation using Base64 + XML escaping so special characters cannot break script or XML
  const pwdB64 = escapeXmlAndShellSafeBase64(password)
  const profileScript = `
$ssid = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${ssidB64}'))
$pwd = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${pwdB64}'))
$ssidXml = [System.Security.SecurityElement]::Escape($ssid)
$pwdXml = [System.Security.SecurityElement]::Escape($pwd)
$hex = ($ssid.ToCharArray() | ForEach-Object { [System.Convert]::ToString([int]$_, 16).PadLeft(2, '0') }) -join ''

$xml = @"
<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1">
    <name>$ssidXml</name>
    <SSIDConfig>
        <SSID>
            <hex>$hex</hex>
            <name>$ssidXml</name>
        </SSID>
    </SSIDConfig>
    <connectionType>ESS</connectionType>
    <connectionMode>manual</connectionMode>
    <MSM>
        <security>
            <authEncryption>
                <authentication>WPA2PSK</authentication>
                <encryption>AES</encryption>
                <useOneX>false</useOneX>
            </authEncryption>
            <sharedKey>
                <keyType>passPhrase</keyType>
                <protected>false</protected>
                <keyMaterial>$pwdXml</keyMaterial>
            </sharedKey>
        </security>
    </MSM>
</WLANProfile>
"@

$tmp = [System.IO.Path]::GetTempFileName() + ".xml"
[System.IO.File]::WriteAllText($tmp, $xml)
netsh wlan add profile filename=$tmp | Out-Null
Remove-Item -Path $tmp -Force -ErrorAction SilentlyContinue

$res = netsh wlan connect name="$ssid" 2>&1
$res
`

  try {
    const out = await runPowerShellScript(profileScript)
    if (out.includes('successfully') || out.includes('completed') || out.length === 0) {
      scheduleTrackedTimeout(async () => {
        const s = await queryQuickSettingsState()
        broadcastState(s)
      }, 1500)
      return { success: true, message: `Connecting to ${ssid}...` }
    }
    return { success: false, message: out || 'Authentication failed' }
  } catch (err: any) {
    return { success: false, message: err.message || 'Connection failed' }
  }
}

/**
 * Disconnect from the currently connected Wi-Fi network
 */
export async function disconnectWifiNetwork(): Promise<{ success: boolean; message: string }> {
  try {
    console.log('[QuickSettings:WiFi] Disconnecting from active Wi-Fi...')
    await runPowerShellScript('netsh wlan disconnect')
    cachedState.wifi.connected = false
    cachedState.wifi.ssid = null
    cachedState.wifi.signal = 0
    cachedState.wifi.status = cachedState.wifi.enabled ? 'Not connected' : 'Off'
    broadcastState(cachedState)

    scheduleTrackedTimeout(async () => {
      const s = await queryQuickSettingsState()
      broadcastState(s)
    }, 500)
    return { success: true, message: 'Disconnected' }
  } catch (err: any) {
    return { success: false, message: err.message || 'Failed to disconnect' }
  }
}

/**
 * Enumerate paired Bluetooth devices
 */
export async function getPairedBluetoothDevices(): Promise<BluetoothDeviceItem[]> {
  const script = `
Get-PnpDevice -Class Bluetooth -ErrorAction SilentlyContinue |
    Where-Object { $_.FriendlyName -notmatch 'Enumerator|Adapter|Radio|Protocol|Intel|Realtek' } |
    Select-Object FriendlyName, InstanceId, Status, Present |
    ConvertTo-Json -Compress
`

  try {
    const rawJson = await runPowerShellScript(script)
    if (rawJson && (rawJson.startsWith('[') || rawJson.startsWith('{'))) {
      const parsed = rawJson.startsWith('[') ? JSON.parse(rawJson) : [JSON.parse(rawJson)]
      return parsed.map((item: any) => ({
        id: item.InstanceId,
        name: item.FriendlyName || 'Bluetooth Device',
        isConnected: item.Present === true && item.Status === 'OK'
      }))
    }
  } catch {}

  return []
}

/**
 * Enumerate available CoreAudio playback endpoints
 */
export async function getAvailableAudioOutputs(): Promise<AudioOutputDeviceItem[]> {
  const script = `
$code = @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDevice_L {
    int Activate(ref Guid id, int clsCtx, int activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object aev);
    int OpenPropertyStore(int stgmAccess, out IPropertyStore_L ppProperties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    int GetState(out int pdwState);
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPropertyStore_L {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out IntPtr pkey);
    int GetValue(ref PROPERTYKEY_L key, out PROPVARIANT_L pv);
}

[StructLayout(LayoutKind.Sequential, Pack = 4)]
public struct PROPERTYKEY_L {
    public Guid fmtid;
    public uint pid;
}

[StructLayout(LayoutKind.Explicit)]
public struct PROPVARIANT_L {
    [FieldOffset(0)] public short vt;
    [FieldOffset(8)] public IntPtr pwszVal;
}

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDeviceCollection_L {
    int GetCount(out uint pcDevices);
    int Item(uint nDevice, out IMMDevice_L ppDevice);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDeviceEnumerator_L {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection_L ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice_L endpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
public class MMDeviceEnumeratorComObject_L {}

public class AudioEnumeratorHelper_L {
    public static List<string> GetDevices() {
        var list = new List<string>();
        try {
            var enumerator = (IMMDeviceEnumerator_L)new MMDeviceEnumeratorComObject_L();
            IMMDevice_L defDev = null;
            enumerator.GetDefaultAudioEndpoint(0, 0, out defDev);
            string defId = "";
            if (defDev != null) defDev.GetId(out defId);

            IMMDeviceCollection_L coll = null;
            enumerator.EnumAudioEndpoints(0, 1, out coll);
            if (coll == null) return list;

            uint count = 0;
            coll.GetCount(out count);

            var key = new PROPERTYKEY_L {
                fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"),
                pid = 14
            };

            for (uint i = 0; i < count; i++) {
                IMMDevice_L dev = null;
                coll.Item(i, out dev);
                if (dev == null) continue;

                string id = "";
                dev.GetId(out id);

                IPropertyStore_L store = null;
                dev.OpenPropertyStore(0, out store);
                string name = "Audio Endpoint";
                if (store != null) {
                    PROPVARIANT_L pv;
                    store.GetValue(ref key, out pv);
                    name = Marshal.PtrToStringUni(pv.pwszVal) ?? "Audio Endpoint";
                }

                bool isDefault = (id == defId);
                list.Add(id + "|||" + name + "|||" + (isDefault ? "true" : "false"));
            }
        } catch {}
        return list;
    }
}
'@

Add-Type -TypeDefinition $code -Language CSharp -ErrorAction SilentlyContinue
[AudioEnumeratorHelper_L]::GetDevices() | ConvertTo-Json -Compress
`

  try {
    const rawJson = await runPowerShellScript(script)
    if (rawJson && (rawJson.startsWith('[') || rawJson.startsWith('{'))) {
      const items: string[] = rawJson.startsWith('[') ? JSON.parse(rawJson) : [JSON.parse(rawJson)]
      return items.map((raw) => {
        const [id, name, isDefaultStr] = raw.split('|||')
        return {
          id: id || '',
          name: name || 'Audio Device',
          isDefault: isDefaultStr === 'true'
        }
      })
    }
  } catch {}

  return [
    {
      id: 'default',
      name: cachedState.audio.defaultOutputName || 'Speakers',
      isDefault: true
    }
  ]
}

/**
 * Directly switches the Windows 11 default audio playback device
 * using CoreAudio IPolicyConfig.SetDefaultEndpoint without launching Settings.
 */
export async function setAudioOutputDevice(
  deviceId: string
): Promise<{ success: boolean; message: string }> {
  console.log(`[QuickSettings:Audio] Switching default output to device: ${deviceId}`)
  const script = `
$code = @'
using System;
using System.Runtime.InteropServices;

public enum ERole {
    eConsole = 0,
    eMultimedia = 1,
    eCommunications = 2
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDevice_D {
    int Activate(ref Guid id, int clsCtx, int activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object aev);
    int OpenPropertyStore(int stgmAccess, out IPropertyStore_D ppProperties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    int GetState(out int pdwState);
}

[Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IPropertyStore_D {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out IntPtr pkey);
    int GetValue(ref PROPERTYKEY_D key, out PROPVARIANT_D pv);
}

[StructLayout(LayoutKind.Sequential, Pack = 4)]
public struct PROPERTYKEY_D {
    public Guid fmtid;
    public uint pid;
}

[StructLayout(LayoutKind.Explicit)]
public struct PROPVARIANT_D {
    [FieldOffset(0)] public short vt;
    [FieldOffset(8)] public IntPtr pwszVal;
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDeviceEnumerator_D {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice_D endpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
public class MMDeviceEnumeratorComObject_D {}

[ComImport]
[Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
public class CPolicyConfigClient_Direct { }

[ComImport]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
[Guid("f8679f50-850a-41cf-9c72-430f290290c8")]
public interface IPolicyConfig_Direct {
    [PreserveSig] int GetMixFormat(IntPtr wszDeviceId, out IntPtr ppFormat);
    [PreserveSig] int GetDeviceFormat(IntPtr wszDeviceId, bool bFlow, out IntPtr ppFormat);
    [PreserveSig] int ResetDeviceFormat(IntPtr wszDeviceId);
    [PreserveSig] int SetDeviceFormat(IntPtr wszDeviceId, IntPtr pEndpointFormat, IntPtr pMixFormat);
    [PreserveSig] int GetProcessingPeriod(IntPtr wszDeviceId, bool bDefault, out IntPtr pDueTime, out IntPtr pPeriod);
    [PreserveSig] int SetProcessingPeriod(IntPtr wszDeviceId, IntPtr pDueTime);
    [PreserveSig] int GetShareMode(IntPtr wszDeviceId, IntPtr pMode);
    [PreserveSig] int SetShareMode(IntPtr wszDeviceId, IntPtr pMode);
    [PreserveSig] int GetPropertyValue(IntPtr wszDeviceId, bool bFx, IntPtr pKey, IntPtr pProp);
    [PreserveSig] int SetPropertyValue(IntPtr wszDeviceId, bool bFx, IntPtr pKey, IntPtr pProp);
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, ERole eRole);
    [PreserveSig] int SetEndpointVisibility(IntPtr wszDeviceId, bool bVisible);
}

public class AudioSwitcherRunner_Direct {
    public static string SetDefaultAndVerify(string targetDeviceId) {
        try {
            var client = (IPolicyConfig_Direct)new CPolicyConfigClient_Direct();
            int hr1 = client.SetDefaultEndpoint(targetDeviceId, ERole.eConsole);
            int hr2 = client.SetDefaultEndpoint(targetDeviceId, ERole.eMultimedia);
            int hr3 = client.SetDefaultEndpoint(targetDeviceId, ERole.eCommunications);

            var enumerator = (IMMDeviceEnumerator_D)new MMDeviceEnumeratorComObject_D();
            IMMDevice_D checkDev = null;
            enumerator.GetDefaultAudioEndpoint(0, 0, out checkDev);
            string verifiedId = "";
            if (checkDev != null) checkDev.GetId(out verifiedId);

            string name = "Audio Endpoint";
            if (checkDev != null) {
                IPropertyStore_D store = null;
                checkDev.OpenPropertyStore(0, out store);
                if (store != null) {
                    var key = new PROPERTYKEY_D {
                        fmtid = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"),
                        pid = 14
                    };
                    PROPVARIANT_D pv;
                    store.GetValue(ref key, out pv);
                    name = Marshal.PtrToStringUni(pv.pwszVal) ?? "Audio Endpoint";
                }
            }

            return string.Format("{0}|||{1}|||{2}", (hr1 == 0 && hr2 == 0 && hr3 == 0) ? "SUCCESS" : "FAILED", verifiedId, name);
        } catch (Exception ex) {
            return "ERROR|||" + ex.Message;
        }
    }
}
'@

Add-Type -TypeDefinition $code -Language CSharp -ErrorAction Stop
[AudioSwitcherRunner_Direct]::SetDefaultAndVerify('${deviceId.replace(/'/g, "''")}')
`

  try {
    const res = await runPowerShellScript(script)
    if (res.startsWith('SUCCESS')) {
      const parts = res.split('|||')
      if (parts[2]) {
        cachedState.audio.defaultOutputName = parts[2]
      }
      broadcastState(cachedState)

      // Background re-verify
      queryQuickSettingsState().then((s) => {
        if (hasQuickSettingsChanged(cachedState, s)) {
          broadcastState(s)
        }
      }).catch(() => {})
      return { success: true, message: 'Audio output device switched' }
    }
    return { success: false, message: res || 'Failed to switch default audio endpoint' }
  } catch (err: any) {
    return { success: false, message: err.message || 'Audio endpoint switch error' }
  }
}

let currentPollInterval = 3500
let lastPollAt = 0

async function pollStep(): Promise<void> {
  if (isPolling || isWorkerStopped || activeToggleCount > 0) return
  isPolling = true
  lastPollAt = Date.now()
  const snapshotBtGen = btOpGen
  const snapshotWifiGen = wifiOpGen
  const snapshotEsGen = esOpGen

  try {
    const prevSnapshot = cachedState
    const state = await queryQuickSettingsState()
    // Guard against overwriting newer manual user actions with stale polling data
    if (btOpGen !== snapshotBtGen) {
      state.bluetooth = prevSnapshot.bluetooth
    }
    if (wifiOpGen !== snapshotWifiGen) {
      state.wifi = prevSnapshot.wifi
    }
    if (esOpGen !== snapshotEsGen) {
      state.energySaver = prevSnapshot.energySaver
    }

    if (hasQuickSettingsChanged(prevSnapshot, state)) {
      broadcastState(state)
    } else {
      cachedState = state
    }
  } finally {
    isPolling = false
  }
}

export function refreshQuickSettingsState(): void {
  if (isWorkerStopped || activeToggleCount > 0) return
  void pollStep().catch(() => {})
}

export function setQuickSettingsPollingInterval(intervalMs: number): void {
  const normalized = intervalMs <= 0 ? 0 : Math.max(1000, intervalMs)
  const hasTimer = Boolean(pollTimer)
  if (currentPollInterval === normalized && (normalized === 0 ? !hasTimer : hasTimer)) return
  currentPollInterval = normalized
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  if (normalized > 0 && !isWorkerStopped) {
    if (Date.now() - lastPollAt >= normalized) {
      void pollStep().catch(() => {})
    }
    pollTimer = setInterval(pollStep, currentPollInterval)
  }
}

export function updateQuickSettingsFromBattery(batteryState: {
  isEnergySaver?: boolean | null
  isOnAC?: boolean | null
  percent?: number | null
}): void {
  let changed = false
  if (
    typeof batteryState.isEnergySaver === 'boolean' &&
    cachedState.energySaver.enabled !== batteryState.isEnergySaver
  ) {
    cachedState.energySaver.enabled = batteryState.isEnergySaver
    changed = true
  }
  if (
    typeof batteryState.isOnAC === 'boolean' &&
    cachedState.energySaver.isPluggedIn !== batteryState.isOnAC
  ) {
    cachedState.energySaver.isPluggedIn = batteryState.isOnAC
    changed = true
  }
  if (
    typeof batteryState.percent === 'number' &&
    cachedState.energySaver.batteryPercent !== batteryState.percent
  ) {
    cachedState.energySaver.batteryPercent = batteryState.percent
    changed = true
  }
  if (changed) {
    broadcastState(cachedState)
  }
}

export function updateQuickSettingsFromMedia(volume: number, isMuted: boolean): void {
  if (cachedState.audio.masterVolume !== volume || cachedState.audio.isMuted !== isMuted) {
    cachedState.audio.masterVolume = volume
    cachedState.audio.isMuted = isMuted
    broadcastState(cachedState)
  }
}

export function updateQuickSettingsFromTheme(isDark: boolean): void {
  if (cachedState.darkMode.enabled !== isDark) {
    cachedState.darkMode.enabled = isDark
    cachedState.darkMode.appsUseLightTheme = isDark ? 0 : 1
    cachedState.darkMode.systemUsesLightTheme = isDark ? 0 : 1
    broadcastState(cachedState)
  }
}

/**
 * Starts periodic background polling for quick settings state
 */
export function startQuickSettingsMonitor(): void {
  isWorkerStopped = false
  if (pollTimer) clearInterval(pollTimer)

  // Initial immediate query if not already populated or in-flight
  if (!isInitialPopulated && !activeQueryPromise) {
    queryQuickSettingsState().then(broadcastState).catch(() => {})
  }

  // Start polling only when active interval > 0
  if (currentPollInterval > 0) {
    pollTimer = setInterval(pollStep, currentPollInterval)
  }
}

export function stopQuickSettingsMonitor(): void {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
  for (const t of pendingTimers) {
    clearTimeout(t)
  }
  pendingTimers.clear()
  for (const child of activeChildProcesses) {
    try {
      if (!child.killed) child.kill()
    } catch {}
  }
  activeChildProcesses.clear()
  stopQueryWorker()
}
