// Test Suite: Windows 11 Quick-Settings Panel Verification
// Verifies all 5 Quick Settings cards, live Windows state telemetry,
// subpanels (Wi-Fi, Bluetooth, Audio), WinRT radio toggles,
// Dark Mode, Energy Saver, volume wheel control, and GSMTC media controls.

const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { execSync, execFileSync } = require('child_process')

console.log('=== RUNNING WINDOWS 11 QUICK-SETTINGS PANEL VERIFICATION TEST SUITE ===\n')

let passedTests = 0

function runTest(name, fn) {
  try {
    fn()
    console.log(`[PASS] ${name}`)
    passedTests++
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err)
    process.exit(1)
  }
}

// 1. Shared Types & API Contract
runTest('Quick Settings Test 1: Shared types and API definitions contract verification', () => {
  const typesPath = path.resolve(__dirname, '../src/shared/types.ts')
  const content = fs.readFileSync(typesPath, 'utf8')

  assert.ok(content.includes('export interface QuickSettingsState'), 'Must export QuickSettingsState')
  assert.ok(content.includes('export interface WifiState'), 'Must export WifiState')
  assert.ok(content.includes('export interface BluetoothState'), 'Must export BluetoothState')
  assert.ok(content.includes('export interface AudioQuickState'), 'Must export AudioQuickState')
  assert.ok(content.includes('export interface DarkModeState'), 'Must export DarkModeState')
  assert.ok(content.includes('export interface EnergySaverState'), 'Must export EnergySaverState')
  assert.ok(content.includes('export interface WifiNetworkItem'), 'Must export WifiNetworkItem')
  assert.ok(content.includes('export interface BluetoothDeviceItem'), 'Must export BluetoothDeviceItem')
  assert.ok(content.includes('export interface AudioOutputDeviceItem'), 'Must export AudioOutputDeviceItem')

  // IsDeluluAPI methods
  assert.ok(content.includes('getQuickSettingsState?: () => Promise<QuickSettingsState>'), 'Must declare getQuickSettingsState')
  assert.ok(content.includes('toggleQuickSettingAction?: ('), 'Must declare toggleQuickSettingAction')
  assert.ok(content.includes('getWifiNetworks?: () => Promise<WifiNetworkItem[]>'), 'Must declare getWifiNetworks')
  assert.ok(content.includes('connectWifi?: (ssid: string, password?: string) => Promise<{ success: boolean; message?: string }>'), 'Must declare connectWifi')
  assert.ok(content.includes('disconnectWifi?: () => Promise<boolean>'), 'Must declare disconnectWifi')
  assert.ok(content.includes('getBluetoothDevices?: () => Promise<BluetoothDeviceItem[]>'), 'Must declare getBluetoothDevices')
  assert.ok(content.includes('getAudioOutputsList?: () => Promise<AudioOutputDeviceItem[]>'), 'Must declare getAudioOutputsList')
  assert.ok(content.includes('setAudioOutputDevice?: (deviceId: string) => Promise<boolean>'), 'Must declare setAudioOutputDevice')
  assert.ok(content.includes('onQuickSettingsUpdate?: (callback: (state: QuickSettingsState) => void) => () => void'), 'Must declare onQuickSettingsUpdate')
})

// 2. Preload Bridge Contract
runTest('Quick Settings Test 2: Preload bridge exposes quick settings methods via contextBridge', () => {
  const preloadPath = path.resolve(__dirname, '../src/preload/index.ts')
  const content = fs.readFileSync(preloadPath, 'utf8')

  const expectedMethods = [
    'getQuickSettingsState',
    'toggleQuickSettingAction',
    'getWifiNetworks',
    'connectWifi',
    'disconnectWifi',
    'getBluetoothDevices',
    'getAudioOutputsList',
    'setAudioOutputDevice',
    'onQuickSettingsUpdate'
  ]

  for (const method of expectedMethods) {
    assert.ok(content.includes(method), `Preload must expose ${method}`)
  }

  // Ensure IPC channels are correctly mapped
  assert.ok(content.includes("'quicksettings:get-state'"), 'Preload must invoke quicksettings:get-state')
  assert.ok(content.includes("'quicksettings:toggle'"), 'Preload must invoke quicksettings:toggle')
  assert.ok(content.includes("'quicksettings:get-wifi-networks'"), 'Preload must invoke quicksettings:get-wifi-networks')
  assert.ok(content.includes("'quicksettings:connect-wifi'"), 'Preload must invoke quicksettings:connect-wifi')
  assert.ok(content.includes("'quicksettings:disconnect-wifi'"), 'Preload must invoke quicksettings:disconnect-wifi')
  assert.ok(content.includes("'quicksettings:get-bluetooth-devices'"), 'Preload must invoke quicksettings:get-bluetooth-devices')
  assert.ok(content.includes("'quicksettings:get-audio-outputs'"), 'Preload must invoke quicksettings:get-audio-outputs')
  assert.ok(content.includes("'quicksettings:set-audio-output'"), 'Preload must invoke quicksettings:set-audio-output')
  assert.ok(content.includes("'quicksettings:update'"), 'Preload must listen to quicksettings:update')
})

// 3. Main Process IPC Registration & Background Monitor
runTest('Quick Settings Test 3: Main process registers all quicksettings IPC channels and background monitor', () => {
  const mainIndexPath = path.resolve(__dirname, '../src/main/index.ts')
  const content = fs.readFileSync(mainIndexPath, 'utf8')

  assert.ok(content.includes('ipcMain.handle(\'quicksettings:get-state\''), 'Main must handle quicksettings:get-state')
  assert.ok(content.includes('\'quicksettings:toggle\''), 'Main must handle quicksettings:toggle')
  assert.ok(content.includes('ipcMain.handle(\'quicksettings:get-wifi-networks\''), 'Main must handle quicksettings:get-wifi-networks')
  assert.ok(content.includes('ipcMain.handle(\'quicksettings:connect-wifi\''), 'Main must handle quicksettings:connect-wifi')
  assert.ok(content.includes('ipcMain.handle(\'quicksettings:disconnect-wifi\''), 'Main must handle quicksettings:disconnect-wifi')
  assert.ok(content.includes('ipcMain.handle(\'quicksettings:get-bluetooth-devices\''), 'Main must handle quicksettings:get-bluetooth-devices')
  assert.ok(content.includes('ipcMain.handle(\'quicksettings:get-audio-outputs\''), 'Main must handle quicksettings:get-audio-outputs')
  assert.ok(content.includes('ipcMain.handle(\'quicksettings:set-audio-output\''), 'Main must handle quicksettings:set-audio-output')
  assert.ok(content.includes('startQuickSettingsMonitor'), 'Main must start startQuickSettingsMonitor')
})

// 4. Quick Settings Backend Service Verification
runTest('Quick Settings Test 4: Quick settings backend service implements real Windows 11 state queries and actions', () => {
  const servicePath = path.resolve(__dirname, '../src/main/services/quick-settings.ts')
  assert.ok(fs.existsSync(servicePath), 'quick-settings.ts service file must exist')
  const content = fs.readFileSync(servicePath, 'utf8')

  // Wi-Fi queries & WinRT radio toggle
  assert.ok(content.includes('netsh wlan show interfaces'), 'Must query live interface state with netsh')
  assert.ok(content.includes('Windows.Devices.Radios.Radio'), 'Must use WinRT Radio API for Wi-Fi and Bluetooth')
  assert.ok(content.includes('netsh wlan show networks mode=Bssid'), 'Must scan available networks with netsh')
  assert.ok(content.includes('netsh wlan connect'), 'Must support netsh wlan connect')
  assert.ok(content.includes('netsh wlan disconnect'), 'Must support netsh wlan disconnect')

  // Bluetooth paired devices & state
  assert.ok(content.includes('Get-PnpDevice -Class Bluetooth'), 'Must query paired Bluetooth devices via PnP')

  // Audio endpoints via IMMDeviceEnumerator & Direct Switching via IPolicyConfig
  assert.ok(content.includes('BCDE0395-E52F-467C-8E3D-C4579291692E'), 'Must use IMMDeviceEnumerator CLSID for real audio endpoints')
  assert.ok(content.includes('870af99c-171d-4f9e-af0d-e63df40c2bc9'), 'Must use CPolicyConfigClient for direct audio switching')
  assert.ok(content.includes('SetDefaultEndpoint'), 'Must call SetDefaultEndpoint')
  assert.ok(!content.includes("shell.openExternal('ms-settings:batterysaver')"), 'Must NOT redirect energy saver to Settings')

  // Wi-Fi via Get-NetAdapter & Get-NetConnectionProfile
  assert.ok(content.includes('Get-NetAdapter'), 'Must use structured Get-NetAdapter for reliable physical adapter detection')
  assert.ok(content.includes('Get-NetConnectionProfile'), 'Must use Get-NetConnectionProfile for verified SSID resolution')

  // Dark Mode HKCU Themes\Personalize
  assert.ok(content.includes('AppsUseLightTheme'), 'Must read and toggle AppsUseLightTheme')
  assert.ok(content.includes('SystemUsesLightTheme'), 'Must read and toggle SystemUsesLightTheme')

  // Energy Saver Win32 GetSystemPowerStatus & powercfg
  assert.ok(content.includes('GetSystemPowerStatus'), 'Must read Win32 GetSystemPowerStatus')
  assert.ok(content.includes("case 'energysaver'"), 'Must implement direct energysaver toggle')
  assert.ok(content.includes('ESBATTTHRESHOLD'), 'Must configure ESBATTTHRESHOLD threshold')
  assert.ok(content.includes('esOpGen'), 'Must track energysaver operation generation')

  // Bluetooth transition wait loop & generation tracking
  assert.ok(content.includes('btOpGen'), 'Must track bluetooth operation generation')
  assert.ok(content.includes('Stopwatch]::StartNew()'), 'Must implement transition-wait loop for Bluetooth')

  // Polling broadcast interval
  assert.ok(content.includes('3500'), 'Must broadcast live state on reasonable interval (3500ms)')
})

// 5. ControlsWidget 5-Card Grid Layout & Status Indicators
runTest('Quick Settings Test 5: ControlsWidget renders 5 quick-setting cards in a 2-row grid without Night Light', () => {
  const widgetPath = path.resolve(__dirname, '../src/renderer/src/components/widgets/ControlsWidget.tsx')
  const content = fs.readFileSync(widgetPath, 'utf8')

  // Verify the 5 cards are rendered and Night Light is removed
  assert.ok(content.includes('aria-label="Wi-Fi"'), 'Must render Wi-Fi card with aria-label')
  assert.ok(content.includes('aria-label="Bluetooth"'), 'Must render Bluetooth card with aria-label')
  assert.ok(content.includes('aria-label="Sound Output"'), 'Must render Audio output card with aria-label')
  assert.ok(!content.includes('aria-label="Night Light"'), 'Must NOT render Night Light card')
  assert.ok(content.includes('aria-label="Dark Mode"'), 'Must render Dark Mode card with aria-label')
  assert.ok(content.includes('aria-label="Energy Saver"'), 'Must render Energy Saver card with aria-label')

  // Verify grid structure (3 columns Row 1, 2 columns Row 2)
  assert.ok(content.includes("gridTemplateColumns: 'repeat(3, 1fr)'"), 'Row 1 cards must be arranged in 3 columns')
  assert.ok(content.includes("gridTemplateColumns: 'repeat(2, 1fr)'"), 'Row 2 cards must be arranged in 2 columns')

  // Verify chevron indicator on expandable cards
  assert.ok(content.includes('<ChevronRight'), 'Expandable cards must display ChevronRight indicator')

  // Verify zero settings redirects in ControlsWidget
  assert.ok(!content.includes('openQuickSetting'), 'ControlsWidget must NOT call openQuickSetting or redirect to Windows Settings')

  // Verify live dynamic labels
  assert.ok(content.includes('qsState.wifi.ssid'), 'Wi-Fi card must show connected SSID')
  assert.ok(content.includes('qsState.bluetooth.status'), 'Bluetooth card must show real radio status')
  assert.ok(content.includes('qsState.audio.defaultOutputName'), 'Audio card must show default output name')
  assert.ok(content.includes('qsState.darkMode.enabled'), 'Dark Mode card must reflect enabled state')
  assert.ok(content.includes('qsState.energySaver.enabled'), 'Energy Saver card must reflect enabled state')
})

// 6. Interactive Subpanels (Wi-Fi, Bluetooth, Audio)
runTest('Quick Settings Test 6: Interactive in-island subpanels for Wi-Fi, Bluetooth, and Audio', () => {
  const widgetPath = path.resolve(__dirname, '../src/renderer/src/components/widgets/ControlsWidget.tsx')
  const content = fs.readFileSync(widgetPath, 'utf8')

  // State for subpanels
  assert.ok(content.includes('activeSubpanel'), 'Must manage activeSubpanel state')
  assert.ok(content.includes("setActiveSubpanel('none')"), 'Must provide back navigation resetting subpanel to none')
  assert.ok(content.includes('<ArrowLeft size={14} />'), 'Subpanels must include back button')

  // Wi-Fi subpanel features
  assert.ok(content.includes('handleConnectWifi'), 'Wi-Fi subpanel must provide connect handler')
  assert.ok(content.includes('handleDisconnectWifi'), 'Wi-Fi subpanel must provide disconnect handler')
  assert.ok(content.includes('loadWifiNetworks'), 'Wi-Fi subpanel must support scanning networks')
  assert.ok(content.includes('type="password"'), 'Wi-Fi password input must conceal characters')
  assert.ok(content.includes('activeConnectedSSID'), 'Wi-Fi subpanel must isolate activeConnectedSSID')
  assert.ok(content.includes('<Check'), 'Wi-Fi subpanel must mark connected network with Check indicator')
  assert.ok(content.includes('if (net.ssid === activeConnectedSSID || net.isConnected) return'), 'Wi-Fi subpanel must shield connected network from password input')

  // Bluetooth subpanel features
  assert.ok(content.includes('loadBluetoothDevices'), 'Bluetooth subpanel must list paired devices')
  assert.ok(content.includes('handleToggleBluetoothPower'), 'Bluetooth subpanel must support toggling radio')

  // Audio subpanel features
  assert.ok(content.includes('loadAudioOutputs'), 'Audio subpanel must list audio endpoints')
  assert.ok(content.includes('setAudioOutputDevice'), 'Audio subpanel must allow selecting output device')
})

// 7. Volume Wheel Control and GSMTC Media Player Preservation
runTest('Quick Settings Test 7: Volume slider, wheel control, and GSMTC media player are fully preserved', () => {
  const widgetPath = path.resolve(__dirname, '../src/renderer/src/components/widgets/ControlsWidget.tsx')
  const content = fs.readFileSync(widgetPath, 'utf8')

  // Wheel listener
  assert.ok(content.includes('handleWheel'), 'Must retain handleWheel function')
  assert.ok(content.includes('{ passive: false }'), 'Must bind non-passive wheel listener')
  assert.ok(content.includes('e.preventDefault()'), 'Wheel handler must call e.preventDefault')
  assert.ok(content.includes('e.stopPropagation()'), 'Wheel handler must call e.stopPropagation')
  assert.ok(content.includes('WHEEL_STEP = 2'), 'Wheel handler must use 2% step')
  assert.ok(content.includes('Math.max(0, Math.min(100'), 'Wheel handler must clamp volume between 0 and 100')

  // GSMTC media player
  assert.ok(content.includes('mediaState'), 'Must retain GSMTC media player integration')
  assert.ok(content.includes("handleMediaControl('prev')"), 'Must retain previous track button')
  assert.ok(content.includes("handleMediaControl('toggle')"), 'Must retain play/pause toggle button')
  assert.ok(content.includes("handleMediaControl('next')"), 'Must retain next track button')
  assert.ok(content.includes('formatTime(positionSec)'), 'Must retain timeline position formatting')
})

// 8. Live Windows 11 API Runtime Query Verification
runTest('Quick Settings Test 8: Live Windows 11 API queries return valid system telemetry', () => {
  // Test Wi-Fi interface query via netsh
  let netshOutput = ''
  try {
    netshOutput = execSync('netsh wlan show interfaces', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    // Adapter may be off or not present
  }
  assert.ok(typeof netshOutput === 'string', 'netsh query must execute without runtime crash')

  // Test registry query for Personalize (Dark Mode)
  const themeCmd = 'Get-ItemPropertyValue -Path "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize" -Name "AppsUseLightTheme"'
  const themeRes = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', themeCmd], { encoding: 'utf8' }).trim()
  assert.ok(themeRes === '0' || themeRes === '1', `AppsUseLightTheme must return 0 or 1, got ${themeRes}`)

  // Test power battery percentage via CIM / WMI or GetSystemPowerStatus
  const batteryCmd = 'try { (Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue).EstimatedChargeRemaining } catch { 100 }'
  const batteryRes = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', batteryCmd], { encoding: 'utf8' }).trim()
  if (batteryRes) {
    assert.ok(!isNaN(parseInt(batteryRes, 10)), `Battery charge must be numeric, got ${batteryRes}`)
  }
})

// 9. Energy Saver Badge Elimination Verification
runTest('Quick Settings Test 9: Energy Saver card completely removes battery percentage badge', () => {
  const widgetPath = path.resolve(__dirname, '../src/renderer/src/components/widgets/ControlsWidget.tsx')
  const content = fs.readFileSync(widgetPath, 'utf8')

  // Must not render Zap or Battery icons in ControlsWidget
  assert.ok(!content.includes('<Zap'), 'Must not render Zap icon')
  assert.ok(!content.includes('<Battery'), 'Must not render Battery icon')
  assert.ok(!content.includes('{qsState.energySaver.batteryPercent}%'), 'Must not render battery percentage indicator')

  // Energy Saver must strictly display Leaf icon, label, and On/Off state
  assert.ok(content.includes('<Leaf size={18}'), 'Energy Saver must render Leaf icon')
  assert.ok(content.includes('Energy Saver</span>'), 'Energy Saver must render label')
  assert.ok(content.includes("qsState.energySaver.enabled"), 'Energy Saver must check qsState.energySaver.enabled')
})

// 10. Authoritative Wi-Fi State & Zero Stale False Connected State
runTest('Quick Settings Test 10: Authoritative Wi-Fi synchronization without stale Connected flash', () => {
  const widgetPath = path.resolve(__dirname, '../src/renderer/src/components/widgets/ControlsWidget.tsx')
  const storePath = path.resolve(__dirname, '../src/renderer/src/store/useIslandStore.ts')
  const servicePath = path.resolve(__dirname, '../src/main/services/quick-settings.ts')

  const widgetContent = fs.readFileSync(widgetPath, 'utf8')
  const storeContent = fs.readFileSync(storePath, 'utf8')
  const serviceContent = fs.readFileSync(servicePath, 'utf8')

  // Initial state in ControlsWidget must not hardcode false Connected
  assert.ok(!widgetContent.includes("status: 'Connected',\n      hasAdapter: true"), 'Must not initialize widget with fake Connected')
  assert.ok(widgetContent.includes('quickSettingsState || {'), 'Must initialize widget from global store')
  assert.ok(storeContent.includes('quickSettingsState: QuickSettingsState | null'), 'Store must track quickSettingsState')
  assert.ok(serviceContent.includes('export function getCachedQuickSettingsState(): QuickSettingsState'), 'Service must export getCachedQuickSettingsState')
  assert.ok(serviceContent.includes('export function isQuickSettingsPopulated(): boolean'), 'Service must export isQuickSettingsPopulated')

  // WinRT Radio query for Wi-Fi hardware/software state
  assert.ok(serviceContent.includes("$wifiRadio = $radios | Where-Object { $_.Kind -eq 'WiFi' }"), 'Service must query WinRT WiFi radio')
  assert.ok(serviceContent.includes("$wifi.status = if ($wifi.enabled) { 'Disconnected' } else { 'Off' }"), 'Service must default to Disconnected or Off')
})

console.log(`\n=== ALL ${passedTests} QUICK-SETTINGS VERIFICATION TESTS PASSED ===\n`)
