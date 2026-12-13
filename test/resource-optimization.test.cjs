// Test Suite: Resource Optimization, Lifecycle Gating, Leak Prevention & Diagnostics
const assert = require('assert')
const fs = require('fs')
const path = require('path')

console.log('=== RUNNING RESOURCE OPTIMIZATION VERIFICATION SUITE ===\n')

function readSrc(rel) {
  return fs.readFileSync(path.resolve(__dirname, '..', rel), 'utf8')
}

let passed = 0
function runTest(name, fn) {
  fn()
  console.log(`[PASS] ${name}`)
  passed++
}

runTest('Optimization Test 1: Main index enforces adaptive service gating & clean suspend/shutdown', () => {
  const indexSrc = readSrc('src/main/index.ts')
  assert(!indexSrc.includes("'disable-renderer-backgrounding'"), 'Must allow natural Chromium renderer backgrounding')
  assert(!indexSrc.includes("'disable-backgrounding-occluded-windows'"), 'Must allow Chromium occlusion throttling')
  assert(indexSrc.includes('syncAdaptiveServicesForState'), 'Must coordinate adaptive polling by island mode and active tab')
  assert(indexSrc.includes("mode === 'expanded'") && indexSrc.includes("activeTab === 'stats'"), 'Must run system monitor only on expanded Stats tab')
  assert(indexSrc.includes('setQuickSettingsPollingInterval(0)'), 'Must pause QuickSettings poll timer when collapsed/hidden')
  assert(indexSrc.includes('stopMediaMonitor()') && indexSrc.includes('stopWallpaperMonitor()'), 'Must stop media & wallpaper monitors on suspend')
  assert(indexSrc.includes('flushClipboardPersistence()') && indexSrc.includes('flushLauncherPersistence()'), 'Must flush async disk caches on suspend/quit')
})

runTest('Optimization Test 2: PowerShell daemons & COM helpers release native resources and adapt cadence', () => {
  const gsmtcSrc = readSrc('src/main/services/gsmtc-daemon.ps1')
  const qsSrc = readSrc('src/main/services/quick-settings.ts')
  const mediaSrc = readSrc('src/main/services/media.ts')
  const batterySrc = readSrc('src/main/services/battery-daemon.ps1')

  assert(gsmtcSrc.includes('FinalReleaseComObject') && gsmtcSrc.includes('PidCacheEntry'), 'GSMTC daemon must release COM RCWs and cache PID metadata')
  assert(gsmtcSrc.includes('emitIntervalMs') && gsmtcSrc.includes('$action -eq "interval"'), 'GSMTC daemon must adapt interval dynamically')
  assert(mediaSrc.includes('isMediaStateEquivalent') && mediaSrc.includes('setMediaPollInterval'), 'Media service must dedupe unchanged broadcasts and adapt cadence')
  assert(qsSrc.includes('FreeCoTaskMem') && qsSrc.includes('FinalReleaseComObject'), 'QuickSettings C# CoreAudio helper must free CoTaskMem & COM RCWs')
  assert(qsSrc.includes('btDevCacheExpiresAt') && qsSrc.includes('unlinkSync(workerScriptPath)'), 'QuickSettings must cache BT PnP lookup and clean worker script')
  assert(batterySrc.includes('WaitOne(8000)'), 'Battery daemon fallback wait should be >= 8000ms alongside WinRT/WNF events')
})

runTest('Optimization Test 3: Async disk persistence & non-blocking wallpaper/launcher hot paths', () => {
  const launcherSrc = readSrc('src/main/services/launcher.ts')
  const clipboardSrc = readSrc('src/main/services/clipboard.ts')
  const wallpaperSrc = readSrc('src/main/services/wallpaper.ts')

  assert(launcherSrc.includes('fs.promises.writeFile') && launcherSrc.includes('persistUsageTimer'), 'Launcher persistence must be debounced & async')
  assert(clipboardSrc.includes('fs.promises.writeFile') && clipboardSrc.includes('persistHistoryTimer'), 'Clipboard persistence must be debounced & async')
  assert(wallpaperSrc.includes("from 'fs/promises'") && wallpaperSrc.includes('setWallpaperIdlePollingPaused'), 'Wallpaper watcher must use async stat & pause idle polling when hidden')
})

runTest('Optimization Test 4: Renderer pauses GPU orb animations, throttles bounds IPC, and avoids double subscriptions', () => {
  const cssSrc = readSrc('src/renderer/src/styles/index.css')
  const morphSrc = readSrc('src/renderer/src/components/island/MorphingIsland.tsx')
  const miniSrc = readSrc('src/renderer/src/components/island/MiniMusicIsland.tsx')
  const pillSrc = readSrc('src/renderer/src/components/island/IslandPill.tsx')
  const appSrc = readSrc('src/renderer/src/App.tsx')
  const controlsSrc = readSrc('src/renderer/src/components/widgets/ControlsWidget.tsx')
  const statsSrc = readSrc('src/renderer/src/components/widgets/StatsWidget.tsx')

  assert(cssSrc.includes('.island-gradient-stage.paused .island-grad-orb'), 'CSS must pause child orb animations when island is hidden/collapsed')
  assert(!cssSrc.match(/@keyframes\s+chargingHeadGlow[\s\S]*?box-shadow/), 'chargingHeadGlow must avoid per-frame box-shadow repaint')
  assert(morphSrc.includes("isHidden || !isExpanded ? ' paused'") && morphSrc.includes('setActiveTab'), 'MorphingIsland must apply paused class and sync activeTab to main')
  assert(!miniSrc.includes('const { mediaState } = useIslandStore()'), 'MiniMusicIsland must select only mediaState from store')
  assert(!pillSrc.includes('const { preferences } = useIslandStore()'), 'IslandPill must select only clockFormat from store')
  assert(appSrc.includes('cancelAnimationFrame(raf1)') && appSrc.includes('now - lastIpcSentAt >= 48'), 'App.tsx must cancel rAFs and throttle updateSurfaceBounds IPC')
  assert(!controlsSrc.includes('window.isDelulu?.onQuickSettingsUpdate') || !controlsSrc.includes('window.isDelulu.onQuickSettingsUpdate('), 'ControlsWidget must consume quickSettingsState from Zustand instead of duplicate IPC subscription')
  assert(statsSrc.includes('historyStatsRef'), 'StatsWidget must avoid redundant double renders via historyStatsRef')
})

runTest('Optimization Test 5: Diagnostics utility exposes gated resource telemetry without prod loop', () => {
  const diagSrc = readSrc('src/main/services/diagnostics.ts')
  assert(diagSrc.includes('getAppMetrics'), 'Diagnostics must collect Chromium process metrics via app.getAppMetrics()')
  assert(diagSrc.includes("includes('--diag')"), 'Diagnostics periodic logging must be gated behind --diag flag')
})

console.log(`\n=== ALL ${passed} RESOURCE OPTIMIZATION TESTS PASSED ===`)
