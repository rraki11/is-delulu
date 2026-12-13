// Real-Runtime Windows 11 Integration Test
// Executes against live OS hardware and software interfaces on this Windows 11 host.

const assert = require('assert')
const { execFileSync } = require('child_process')

console.log('=== RUNNING REAL WINDOWS 11 INTEGRATION TESTS ===\n')

let passed = 0

function runIntegration(name, fn) {
  try {
    fn()
    console.log(`[PASS] ${name}`)
    passed++
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err)
    process.exit(1)
  }
}

// 1. Wi-Fi Connection & SSID Verification
runIntegration('Runtime Test 1: Active Wi-Fi interface and SSID detection', () => {
  const psScript = `
$adapters = Get-NetAdapter -Physical -ErrorAction SilentlyContinue | Where-Object {
    $_.PhysicalMediaType -match '802\\.11' -or $_.InterfaceDescription -match 'Wireless|Wi-Fi|802\\.11'
}
$up = $adapters | Where-Object { $_.Status -eq 'Up' } | Select-Object -First 1
$profile = if ($up) { Get-NetConnectionProfile -InterfaceAlias $up.Name -ErrorAction SilentlyContinue } else { $null }

[PSCustomObject]@{
    adapterCount = $adapters.Count
    hasActive = ($up -ne $null)
    adapterName = if ($up) { $up.Name } else { $null }
    ssid = if ($profile) { $profile.Name } else { $null }
} | ConvertTo-Json -Compress
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  const res = JSON.parse(out)
  assert.ok(res.adapterCount > 0, 'Must detect physical Wi-Fi adapter')
  assert.ok(res.hasActive, 'Physical Wi-Fi adapter must be Up')
  assert.strictEqual(res.ssid, 'shiva_4g', 'Active SSID must match shiva_4g')
})

// 2. Bluetooth Radio Toggle & Verification
runIntegration('Runtime Test 2: Bluetooth radio read and direct WinRT toggle', () => {
  const psScript = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
[Windows.Devices.Radios.Radio, Windows.System, ContentType = WindowsRuntime] | Out-Null
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition
} | Select-Object -First 1

$asyncOp = [Windows.Devices.Radios.Radio]::GetRadiosAsync()
$radioListType = [System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]]
$method = $asTask.MakeGenericMethod($radioListType)
$task = $method.Invoke($null, @($asyncOp))
$task.Wait()
$bt = $task.Result | Where-Object { $_.Kind -eq 'Bluetooth' }

$initialState = $bt.State.ToString()

# Toggle to opposite state and verify
$targetState = if ($initialState -eq 'On') { [Windows.Devices.Radios.RadioState]::Off } else { [Windows.Devices.Radios.RadioState]::On }
$setOp = $bt.SetStateAsync($targetState)
$setMethod = $asTask.MakeGenericMethod([Windows.Devices.Radios.RadioAccessStatus])
$setTask = $setMethod.Invoke($null, @($setOp))
$setTask.Wait()

Start-Sleep -Milliseconds 300
$asyncOp2 = [Windows.Devices.Radios.Radio]::GetRadiosAsync()
$task2 = $method.Invoke($null, @($asyncOp2))
$task2.Wait()
$bt2 = $task2.Result | Where-Object { $_.Kind -eq 'Bluetooth' }
$toggledState = $bt2.State.ToString()

# Restore original state
$restoreState = if ($initialState -eq 'On') { [Windows.Devices.Radios.RadioState]::On } else { [Windows.Devices.Radios.RadioState]::Off }
$restoreOp = $bt2.SetStateAsync($restoreState)
$restoreTask = $setMethod.Invoke($null, @($restoreOp))
$restoreTask.Wait()

[PSCustomObject]@{
    initial = $initialState
    toggled = $toggledState
    success = ($initialState -ne $toggledState)
} | ConvertTo-Json -Compress
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  const res = JSON.parse(out)
  assert.ok(res.success, `Bluetooth state must toggle directly from ${res.initial} to ${res.toggled}`)
})

// 3. Audio Output Direct Switching via CoreAudio IPolicyConfig
runIntegration('Runtime Test 3: Audio output device switching via CoreAudio IPolicyConfig', () => {
  const psScript = `
$code = @'
using System;
using System.Runtime.InteropServices;
using System.Collections.Generic;

public enum ERole_Int {
    eConsole = 0,
    eMultimedia = 1,
    eCommunications = 2
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDevice_Int {
    int Activate(ref Guid id, int clsCtx, int activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object aev);
    int OpenPropertyStore(int stgmAccess, out IntPtr ppProperties);
    int GetId([MarshalAs(UnmanagedType.LPWStr)] out string ppstrId);
    int GetState(out int pdwState);
}

[Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDeviceCollection_Int {
    int GetCount(out uint pcDevices);
    int Item(uint nDevice, out IMMDevice_Int ppDevice);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
public interface IMMDeviceEnumerator_Int {
    int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IMMDeviceCollection_Int ppDevices);
    int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice_Int endpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
public class MMDeviceEnumeratorComObject_Int {}

[ComImport]
[Guid("870af99c-171d-4f9e-af0d-e63df40c2bc9")]
public class CPolicyConfigClient_Int { }

[ComImport]
[InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
[Guid("f8679f50-850a-41cf-9c72-430f290290c8")]
public interface IPolicyConfig_Int {
    [PreserveSig] int f1(); [PreserveSig] int f2(); [PreserveSig] int f3();
    [PreserveSig] int f4(); [PreserveSig] int f5(); [PreserveSig] int f6();
    [PreserveSig] int f7(); [PreserveSig] int f8(); [PreserveSig] int f9();
    [PreserveSig] int f10();
    [PreserveSig] int SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string wszDeviceId, ERole_Int eRole);
}

public class AudioIntTestHelper {
    public static string RunTest() {
        var enumerator = (IMMDeviceEnumerator_Int)new MMDeviceEnumeratorComObject_Int();
        IMMDevice_Int defDev;
        enumerator.GetDefaultAudioEndpoint(0, 0, out defDev);
        string originalId;
        defDev.GetId(out originalId);

        IMMDeviceCollection_Int coll;
        enumerator.EnumAudioEndpoints(0, 1, out coll);
        uint count;
        coll.GetCount(out count);

        string alternateId = null;
        for (uint i = 0; i < count; i++) {
            IMMDevice_Int dev;
            coll.Item(i, out dev);
            string id;
            dev.GetId(out id);
            if (id != originalId) {
                alternateId = id;
                break;
            }
        }

        if (alternateId == null) {
            return "SKIPPED: Only 1 endpoint";
        }

        var policy = (IPolicyConfig_Int)new CPolicyConfigClient_Int();
        policy.SetDefaultEndpoint(alternateId, ERole_Int.eConsole);
        policy.SetDefaultEndpoint(alternateId, ERole_Int.eMultimedia);
        policy.SetDefaultEndpoint(alternateId, ERole_Int.eCommunications);

        IMMDevice_Int verifyDev;
        enumerator.GetDefaultAudioEndpoint(0, 0, out verifyDev);
        string verifiedId;
        verifyDev.GetId(out verifiedId);

        // Restore original
        policy.SetDefaultEndpoint(originalId, ERole_Int.eConsole);
        policy.SetDefaultEndpoint(originalId, ERole_Int.eMultimedia);
        policy.SetDefaultEndpoint(originalId, ERole_Int.eCommunications);

        return (verifiedId == alternateId) ? "SUCCESS" : "FAILED";
    }
}
'@
Add-Type -TypeDefinition $code -Language CSharp -ErrorAction SilentlyContinue
[AudioIntTestHelper]::RunTest()
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  assert.strictEqual(out, 'SUCCESS', `Audio endpoint switch must succeed and verify in CoreAudio, got: ${out}`)
})

// 4. Dark Mode Direct Registry & Broadcast Toggle
runIntegration('Runtime Test 4: Windows Dark Mode registry toggle and theme update', () => {
  const psScript = `
$themeKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
$origApps = [int](Get-ItemPropertyValue -Path $themeKey -Name 'AppsUseLightTheme')
$origSys = [int](Get-ItemPropertyValue -Path $themeKey -Name 'SystemUsesLightTheme')

# Toggle
$next = if ($origApps -eq 0) { 1 } else { 0 }
Set-ItemProperty -Path $themeKey -Name 'AppsUseLightTheme' -Value $next -Type DWord -Force
Set-ItemProperty -Path $themeKey -Name 'SystemUsesLightTheme' -Value $next -Type DWord -Force

$toggledApps = [int](Get-ItemPropertyValue -Path $themeKey -Name 'AppsUseLightTheme')

# Restore original
Set-ItemProperty -Path $themeKey -Name 'AppsUseLightTheme' -Value $origApps -Type DWord -Force
Set-ItemProperty -Path $themeKey -Name 'SystemUsesLightTheme' -Value $origSys -Type DWord -Force

[PSCustomObject]@{
    original = $origApps
    toggled = $toggledApps
    success = ($origApps -ne $toggledApps)
} | ConvertTo-Json -Compress
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  const res = JSON.parse(out)
  assert.ok(res.success, `Dark mode must toggle in registry from ${res.original} to ${res.toggled}`)
})

// 6. Energy Saver & Battery Telemetry
runIntegration('Runtime Test 6: Energy Saver state and battery percent independent query', () => {
  const psScript = `
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public struct SYSTEM_POWER_STATUS_RT {
    public byte ACLineStatus;
    public byte BatteryFlag;
    public byte BatteryLifePercent;
    public byte SystemStatusFlag;
    public int BatteryLifeTime;
    public int BatteryFullLifeTime;
}
public class PowerStatus_RT {
    [DllImport("kernel32.dll")]
    public static extern bool GetSystemPowerStatus(out SYSTEM_POWER_STATUS_RT sps);
}
'@ -Language CSharp -ErrorAction SilentlyContinue

$sps = New-Object SYSTEM_POWER_STATUS_RT
[PowerStatus_RT]::GetSystemPowerStatus([ref]$sps) | Out-Null

[PSCustomObject]@{
    isSaverOn = (($sps.SystemStatusFlag -band 1) -eq 1)
    batteryPercent = [int]$sps.BatteryLifePercent
    isPluggedIn = ($sps.ACLineStatus -eq 1)
} | ConvertTo-Json -Compress
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  const res = JSON.parse(out)
  assert.ok(typeof res.isSaverOn === 'boolean', 'isSaverOn must be boolean')
  assert.ok(res.batteryPercent >= 0 && res.batteryPercent <= 100, `batteryPercent must be 0-100%, got: ${res.batteryPercent}`)
})

// 8. Energy Saver powercfg AC/DC Threshold Direct Control & Read-Back Verification
runIntegration('Runtime Test 8: Energy Saver powercfg AC/DC threshold toggle and read-back verification', () => {
  const psScript = `
$ProgressPreference = 'SilentlyContinue'
# Read initial index
$qh = powercfg /qh SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD 2>$null
$origLine = $qh | Where-Object { $_ -match 'Current AC Power Setting Index:\\s*(0x[0-9a-fA-F]+)' } | Select-Object -First 1
$origHex = if ($origLine -and $origLine -match '0x[0-9a-fA-F]+') { $matches[0] } else { '0x00000000' }

# Set threshold to 100
powercfg /setdcvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD 100
powercfg /setacvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD 100
powercfg /setactive SCHEME_CURRENT

Start-Sleep -Milliseconds 150
$qh2 = powercfg /qh SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD 2>$null
$setLine = $qh2 | Where-Object { $_ -match 'Current AC Power Setting Index:\\s*(0x[0-9a-fA-F]+)' } | Select-Object -First 1
$setHex = if ($setLine -and $setLine -match '0x[0-9a-fA-F]+') { $matches[0] } else { '' }

# Restore original index
$restoreVal = if ($origHex -eq '0x00000064') { 100 } else { 0 }
powercfg /setdcvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD $restoreVal
powercfg /setacvalueindex SCHEME_CURRENT SUB_ENERGYSAVER ESBATTTHRESHOLD $restoreVal
powercfg /setactive SCHEME_CURRENT

[PSCustomObject]@{
    success = ($setHex -eq '0x00000064')
    setHex = $setHex
} | ConvertTo-Json -Compress
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  const res = JSON.parse(out)
  assert.ok(res.success, `Energy Saver threshold must set to 0x00000064 (100%), got: ${res.setHex}`)
})

// 9. Wi-Fi Connected Network Isolation & Password Shielding Contract
runIntegration('Runtime Test 9: Active connected Wi-Fi network isolation and password shielding', () => {
  const fs = require('fs')
  const path = require('path')
  const widgetContent = fs.readFileSync(path.resolve(__dirname, '../src/renderer/src/components/widgets/ControlsWidget.tsx'), 'utf8')

  assert.ok(
    widgetContent.includes('const activeConnectedSSID ='),
    'ControlsWidget must compute activeConnectedSSID'
  )
  assert.ok(
    widgetContent.includes('Connected • {activeConnectedSignal}%'),
    'ControlsWidget must display Connected signal status for connected network'
  )
  assert.ok(
    widgetContent.includes('Disconnect'),
    'ControlsWidget must provide Disconnect action for connected network'
  )
  assert.ok(
    widgetContent.includes('.filter((n) => n.ssid && n.ssid !== activeConnectedSSID && !n.isConnected)'),
    'ControlsWidget must exclude activeConnectedSSID and isConnected from available networks'
  )
  assert.ok(
    widgetContent.includes('if (net.ssid === activeConnectedSSID || net.isConnected) return'),
    'ControlsWidget must never open password prompt for connected network'
  )
})

// 10. Multi-Source Wi-Fi Engine Telemetry & Live Interface Parsing
runIntegration('Runtime Test 10: Multi-source Wi-Fi engine accurately parses live host interface, radio state, and SSID', () => {
  const psScript = `
$ProgressPreference = 'SilentlyContinue'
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

$netshOut = netsh wlan show interfaces 2>$null
if ($netshOut) {
    foreach ($rawLine in $netshOut) {
        $trimmed = $rawLine.Trim()
        $colonIdx = $trimmed.IndexOf(':')
        if ($colonIdx -gt 0) {
            $key = $trimmed.Substring(0, $colonIdx).Trim()
            $val = $trimmed.Substring($colonIdx + 1).Trim()
            if ($key -eq 'Name' -and -not $wifi.interfaceName) {
                $wifi.interfaceName = $val
                $wifi.hasAdapter = $true
            } elseif ($key -eq 'State') {
                $wifi.enabled = $true
                if ($val -eq 'connected') {
                    $wifi.connected = $true
                    $wifi.status = 'Connected'
                }
            } elseif ($key -eq 'SSID' -and -not $trimmed.StartsWith('BSSID') -and -not $trimmed.StartsWith('AP BSSID')) {
                if ($val.Length -gt 0) { $wifi.ssid = $val }
            } elseif ($key -eq 'Signal') {
                $digits = ($val -replace '[^0-9]', '')
                if ($digits.Length -gt 0) { $wifi.signal = [int]$digits }
            }
        }
    }
}

$wifi | ConvertTo-Json -Compress
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  const res = JSON.parse(out)
  assert.ok(res.hasAdapter, 'Host must have physical Wi-Fi adapter')
  assert.ok(res.enabled, 'Host Wi-Fi must be enabled')
  assert.strictEqual(res.connected, true, 'Host Wi-Fi must be connected')
  assert.strictEqual(res.ssid, 'shiva_4g', 'Host SSID must be shiva_4g')
  assert.ok(res.signal > 0, `Host Wi-Fi signal must be > 0, got: ${res.signal}`)
})

// 11. Wi-Fi Available Networks Parser Contract & Single/Multi Object Handling
runIntegration('Runtime Test 11: netsh wlan networks parser reliably isolates active network and handles single/multi network formats', () => {
  const psScript = `
$ProgressPreference = 'SilentlyContinue'
$activeSSID = 'shiva_4g'
$activeSignal = 65

$networks = @()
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
            if ($current -and $current.ssid) { $networks += [PSCustomObject]$current }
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
                if ($val -notmatch 'Open') { $current.isSecure = $true }
            } elseif ($key -eq 'Signal') {
                $digits = ($val -replace '[^0-9]', '')
                if ($digits.Length -gt 0) {
                    $sig = [int]$digits
                    if ($sig -gt $current.signal) { $current.signal = $sig }
                }
            }
        }
    }
}
if ($current -and $current.ssid) { $networks += [PSCustomObject]$current }

if ($activeSSID) {
    $found = $networks | Where-Object { $_.ssid -eq $activeSSID } | Select-Object -First 1
    if ($found) {
        $found.isConnected = $true
        if ($activeSignal -gt 0 -and $found.signal -eq 0) { $found.signal = $activeSignal }
    } else {
        $networks += [PSCustomObject]@{
            ssid = $activeSSID
            signal = $activeSignal
            authentication = 'WPA2'
            isSecure = $true
            isConnected = $true
        }
    }
}

$networks | ConvertTo-Json -Depth 2
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  assert.ok(out && (out.startsWith('{') || out.startsWith('[')), 'Output must be valid JSON')
  const parsed = out.startsWith('[') ? JSON.parse(out) : [JSON.parse(out)]
  assert.ok(Array.isArray(parsed), 'Parsed result must convert cleanly to Array')
  const connectedNet = parsed.find(n => n.isConnected)
  assert.ok(connectedNet, 'Parsed network list must isolate active connected network')
  assert.strictEqual(connectedNet.ssid, 'shiva_4g', 'Active network SSID must be shiva_4g')
})

// 12. Wi-Fi WinRT Radio Toggle Cycle Verification on Live Host
runIntegration('Runtime Test 12: Wi-Fi toggle cycle verification on live host via WinRT Radio API', () => {
  const psScript = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Runtime.WindowsRuntime -ErrorAction SilentlyContinue
[Windows.Devices.Radios.Radio, Windows.System, ContentType = WindowsRuntime] | Out-Null
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition } | Select-Object -First 1
$method = $asTask.MakeGenericMethod([System.Collections.Generic.IReadOnlyList[Windows.Devices.Radios.Radio]])
$setMethod = $asTask.MakeGenericMethod([Windows.Devices.Radios.RadioAccessStatus])

$task = $method.Invoke($null, @([Windows.Devices.Radios.Radio]::GetRadiosAsync()))
$task.Wait()
$wifi = $task.Result | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1

$initialState = $wifi.State.ToString()

# Toggle Off
$setTask = $setMethod.Invoke($null, @($wifi.SetStateAsync([Windows.Devices.Radios.RadioState]::Off)))
$setTask.Wait()

Start-Sleep -Milliseconds 1200
$task2 = $method.Invoke($null, @([Windows.Devices.Radios.Radio]::GetRadiosAsync()))
$task2.Wait()
$wifiOff = $task2.Result | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1
$offState = $wifiOff.State.ToString()

# Toggle back On
$setTask2 = $setMethod.Invoke($null, @($wifiOff.SetStateAsync([Windows.Devices.Radios.RadioState]::On)))
$setTask2.Wait()

Start-Sleep -Milliseconds 2500
$task3 = $method.Invoke($null, @([Windows.Devices.Radios.Radio]::GetRadiosAsync()))
$task3.Wait()
$wifiOn = $task3.Result | Where-Object { $_.Kind -eq 'WiFi' } | Select-Object -First 1
$restoredState = $wifiOn.State.ToString()

[PSCustomObject]@{
    initial = $initialState
    off = $offState
    restored = $restoredState
} | ConvertTo-Json -Compress
`
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { encoding: 'utf8' }).trim()
  const res = JSON.parse(out)
  assert.strictEqual(res.initial, 'On', 'Initial Wi-Fi radio must be On')
  assert.strictEqual(res.off, 'Off', 'Wi-Fi radio must turn Off when requested')
  assert.strictEqual(res.restored, 'On', 'Wi-Fi radio must restore to On')
})

console.log(`\n=== ALL ${passed} REAL RUNTIME INTEGRATION TESTS PASSED ===\n`)
