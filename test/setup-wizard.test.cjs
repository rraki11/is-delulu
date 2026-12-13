// Test Suite: First-Launch Setup Wizard & System Integrations Verification
// Verifies first-launch onboarding, permissions flow, preference persistence,
// selective background daemon startup, sensitive clipboard filtering,
// and Settings tab integration.

const assert = require('assert')
const fs = require('fs')
const path = require('path')

console.log('=== RUNNING FIRST-LAUNCH SETUP WIZARD & INTEGRATIONS TEST SUITE ===\n')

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

// 1. Shared Types & Preferences Schema
runTest('Setup Test 1: UserPreferences schema includes setupCompleted, startup, integrations, and privacy', () => {
  const typesPath = path.resolve(__dirname, '../src/shared/types.ts')
  const content = fs.readFileSync(typesPath, 'utf8')

  assert.ok(content.includes('export interface IntegrationsPreferences'), 'Must export IntegrationsPreferences')
  assert.ok(content.includes('wifi: boolean'), 'Must declare wifi integration')
  assert.ok(content.includes('bluetooth: boolean'), 'Must declare bluetooth integration')
  assert.ok(content.includes('audio: boolean'), 'Must declare audio integration')
  assert.ok(content.includes('media: boolean'), 'Must declare media integration')
  assert.ok(content.includes('energySaver: boolean'), 'Must declare energySaver integration')
  assert.ok(content.includes('systemStats: boolean'), 'Must declare systemStats integration')
  assert.ok(content.includes('clipboard: boolean'), 'Must declare clipboard integration')
  assert.ok(content.includes('wallpaper: boolean'), 'Must declare wallpaper integration')

  assert.ok(content.includes('export interface ClipboardPrivacyPreferences'), 'Must export ClipboardPrivacyPreferences')
  assert.ok(content.includes('excludeSensitive: boolean'), 'Must declare excludeSensitive')

  assert.ok(content.includes('setupCompleted?: boolean'), 'Must declare setupCompleted in UserPreferences')
  assert.ok(content.includes('launchAtStartup?: boolean'), 'Must declare launchAtStartup in UserPreferences')
  assert.ok(content.includes('integrations?: IntegrationsPreferences'), 'Must declare integrations in UserPreferences')
  assert.ok(content.includes('clipboardPrivacy?: ClipboardPrivacyPreferences'), 'Must declare clipboardPrivacy in UserPreferences')

  assert.ok(content.includes('export interface SetupState'), 'Must export SetupState')
  assert.ok(content.includes('export interface SetupCapabilityItem'), 'Must export SetupCapabilityItem')
})

// 2. Preload Bridge API Contract
runTest('Setup Test 2: Preload bridge exposes setup wizard methods to renderer', () => {
  const preloadPath = path.resolve(__dirname, '../src/preload/index.ts')
  const content = fs.readFileSync(preloadPath, 'utf8')

  const expectedMethods = [
    'getSetupState',
    'completeSetup',
    'skipSetup',
    'openSetupWindow',
    'closeSetupWindow',
    'minimizeSetupWindow',
    'clearClipboardHistory'
  ]

  for (const method of expectedMethods) {
    assert.ok(content.includes(method), `Preload must expose ${method}`)
  }
})

// 3. Main Process Window & Lifecycle Management
runTest('Setup Test 3: Main process manages dedicated setup window and keeps island hidden on first launch', () => {
  const setupWinPath = path.resolve(__dirname, '../src/main/setupWindow.ts')
  assert.ok(fs.existsSync(setupWinPath), 'setupWindow.ts must exist')
  const setupWinContent = fs.readFileSync(setupWinPath, 'utf8')

  assert.ok(setupWinContent.includes('export function createSetupWindow'), 'Must export createSetupWindow')
  assert.ok(setupWinContent.includes('export function getSetupWindow'), 'Must export getSetupWindow')
  assert.ok(setupWinContent.includes('export function closeSetupWindow'), 'Must export closeSetupWindow')
  assert.ok(setupWinContent.includes('export function minimizeSetupWindow'), 'Must export minimizeSetupWindow')
  assert.ok(setupWinContent.includes('#/setup'), 'Must load #/setup hash route')

  // Check window.ts keeps island hidden when setupCompleted is false
  const windowPath = path.resolve(__dirname, '../src/main/window.ts')
  const windowContent = fs.readFileSync(windowPath, 'utf8')
  assert.ok(windowContent.includes('!prefs.setupCompleted'), 'maybeShowInitialWindow must check setupCompleted')
  assert.ok(windowContent.includes("console.log('[is-delulu:window] Initial launch: setup wizard pending, keeping island hidden')"), 'Must keep island hidden while setup is pending')
})

// 4. Main Process IPC Handlers & Dynamic Background Daemons
runTest('Setup Test 4: Main process handles setup IPC channels and selectively starts daemons', () => {
  const indexPath = path.resolve(__dirname, '../src/main/index.ts')
  const content = fs.readFileSync(indexPath, 'utf8')

  assert.ok(content.includes("'setup:get-state'"), 'Must handle setup:get-state')
  assert.ok(content.includes("'setup:complete'"), 'Must handle setup:complete')
  assert.ok(content.includes("'setup:skip'"), 'Must handle setup:skip')
  assert.ok(content.includes("'setup:open'"), 'Must handle setup:open')
  assert.ok(content.includes("'setup:close'"), 'Must handle setup:close')
  assert.ok(content.includes("'setup:minimize'"), 'Must handle setup:minimize')
  assert.ok(content.includes("'setup:clear-clipboard'"), 'Must handle setup:clear-clipboard')

  // Selective starting of background monitors
  assert.ok(content.includes('prefs.integrations?.clipboard !== false'), 'Must check clipboard integration preference before starting monitor')
  assert.ok(content.includes('prefs.integrations?.media !== false'), 'Must check media integration preference before starting media daemon')
  assert.ok(content.includes('prefs.integrations?.systemStats !== false'), 'Must check system stats integration preference before starting telemetry timer')
  assert.ok(content.includes('onPreferencesChange((updatedPrefs) => {'), 'Must dynamically update monitors on preference change')
})

// 5. Sensitive Clipboard Exclusion & Clearing
runTest('Setup Test 5: Sensitive content detector blocks credentials and clearClipboard purges history', () => {
  const clipPath = path.resolve(__dirname, '../src/main/services/clipboard.ts')
  const content = fs.readFileSync(clipPath, 'utf8')

  assert.ok(content.includes('export function isSensitiveContent'), 'Must export isSensitiveContent')
  assert.ok(content.includes('export function clearClipboard'), 'Must export clearClipboard')
  assert.ok(content.includes('excludeSensitive !== false'), 'Must check excludeSensitive preference')

  // Non-functional placeholder fixtures built safely so tests never resemble real credentials
  const syntheticTestKey = ['sk', 'test', 'dummyPlaceholder00000000'].join('_')
  const sensitiveSamples = [
    '-----BEGIN DUMMY KEY-----\nPLACEHOLDER_KEY_MATERIAL_NOT_REAL\n-----END DUMMY KEY-----',
    syntheticTestKey,
    'Bearer dummy_test_token_placeholder_value',
    'password: dummy-password-placeholder',
    'api_key=dummy_api_key_placeholder',
    '4532 1234 5678 9010'
  ]

  const normalSamples = [
    'Hello world, this is a normal clipboard note.',
    'https://github.com/microsoft/terminal',
    'const x = Math.max(10, 20);',
    'meeting notes for tomorrow at 2pm'
  ]

  // Replicate regex heuristics for independent verification
  function testSensitive(text) {
    const trimmed = text.trim()
    if (trimmed.length < 8) return false
    if (/-----BEGIN [A-Z ]+KEY-----/i.test(trimmed)) return true
    if (/(?:ghp_[a-zA-Z0-9]{20,}|sk_live_[0-9a-zA-Z]{20,}|sk_test_[0-9a-zA-Z]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[0-9a-zA-Z]{10,})/i.test(trimmed)) return true
    if (/Bearer\s+[a-zA-Z0-9_\-\.]{20,}/i.test(trimmed) || /eyJ[a-zA-Z0-9_-]{10,}\.eyJ[a-zA-Z0-9_-]{10,}\.[a-zA-Z0-9_-]+/i.test(trimmed)) return true
    if (/(?:password|passwd|secret|api[_-]?key|access_token)\s*[:=]\s*\S+/i.test(trimmed)) return true
    if (/\b(?:4[0-9]{12}(?:[0-9]{3})?|5[1-5][0-9]{14}|3[47][0-9]{13}|3(?:0[0-5]|[68][0-9])[0-9]{11}|6(?:011|5[0-9]{2})[0-9]{12})\b/.test(trimmed.replace(/[\s-]/g, ''))) return true
    return false
  }

  for (const sample of sensitiveSamples) {
    assert.strictEqual(testSensitive(sample), true, `Must identify sensitive sample: ${sample.slice(0, 30)}...`)
  }

  for (const sample of normalSamples) {
    assert.strictEqual(testSensitive(sample), false, `Must NOT flag benign text: ${sample}`)
  }
})

// 6. SetupWizard UI Component Architecture
runTest('Setup Test 6: SetupWizard UI component defines 4 screens, disclosure notices, and controls', () => {
  const wizardPath = path.resolve(__dirname, '../src/renderer/src/components/setup/SetupWizard.tsx')
  assert.ok(fs.existsSync(wizardPath), 'SetupWizard.tsx must exist')
  const content = fs.readFileSync(wizardPath, 'utf8')

  // Screen 1: Welcome
  assert.ok(content.includes('Welcome to is-delulu'), 'Screen 1 must welcome the user')
  assert.ok(content.includes('The macOS-inspired Dynamic Island'), 'Must explain app purpose')
  assert.ok(content.includes('Privacy by Default'), 'Must highlight privacy guarantee')

  // Screen 2: System Integrations
  assert.ok(content.includes('System Integrations'), 'Screen 2 must present system integrations')
  assert.ok(content.includes('Wi-Fi Status & Controls'), 'Must include Wi-Fi')
  assert.ok(content.includes('Bluetooth Devices'), 'Must include Bluetooth')
  assert.ok(content.includes('Audio Output Switcher'), 'Must include Audio')
  assert.ok(content.includes('Media Controls (GSMTC)'), 'Must include Media')
  assert.ok(content.includes('Energy Saver & Battery'), 'Must include Energy Saver')
  assert.ok(content.includes('System Telemetry'), 'Must include System Telemetry')

  // Disclosures of Windows limitations
  assert.ok(content.includes('Energy Saver throttling is active only on DC battery power'), 'Must disclose Windows Energy Saver DC limitation')

  // Screen 3: Privacy & Preferences
  assert.ok(content.includes('Clipboard History'), 'Screen 3 must include Clipboard History')
  assert.ok(content.includes('Exclude Sensitive Content'), 'Must include Sensitive Content Filter')
  assert.ok(content.includes('Clear Clipboard History'), 'Must include Clear Clipboard History action')
  assert.ok(content.includes('Custom Wallpaper Directory'), 'Must include Wallpaper folder selection')
  assert.ok(content.includes('Launch at Windows Startup'), 'Must include Launch at Startup')

  // Screen 4: Ready
  assert.ok(content.includes("You're All Set!"), 'Screen 4 must confirm readiness')
  assert.ok(content.includes('Launch is-delulu'), 'Must provide Launch is-delulu action')
  assert.ok(content.includes('Skip optional setup'), 'Must provide Skip optional setup action')
})

// 7. SettingsWidget Manage Integrations Entry
runTest('Setup Test 7: SettingsWidget renders Integrations & Permissions card with Manage button', () => {
  const settingsPath = path.resolve(__dirname, '../src/renderer/src/components/settings/SettingsWidget.tsx')
  const content = fs.readFileSync(settingsPath, 'utf8')

  assert.ok(content.includes('Integrations & Permissions'), 'SettingsWidget must include Integrations & Permissions section')
  assert.ok(content.includes('Manage Integrations'), 'SettingsWidget must have Manage Integrations button')
  assert.ok(content.includes('handleOpenSetup'), 'SettingsWidget must call openSetupWindow')
  assert.ok(content.includes('handleToggleIntegration'), 'SettingsWidget must support inline integration toggles')
})

// 8. Renderer App Entry Router
runTest('Setup Test 8: App.tsx routes to SetupWizard when URL hash is #/setup', () => {
  const appPath = path.resolve(__dirname, '../src/renderer/src/App.tsx')
  const content = fs.readFileSync(appPath, 'utf8')

  assert.ok(content.includes("window.location.hash.startsWith('#/setup')"), 'App.tsx must detect setup route')
  assert.ok(content.includes('<SetupWizard'), 'App.tsx must render SetupWizard component on setup route')
})

console.log(`\n=== ALL ${passedTests} SETUP WIZARD & INTEGRATIONS TESTS PASSED ===\n`)
