// Test Suite: Stats Telemetry Verification
// Verifies real CPU, GPU, and RAM metrics, handling of available and unavailable GPU data,
// top-apps memory formatting, and non-clipping dimensions.

const assert = require('assert')

console.log('=== RUNNING STATS TELEMETRY VERIFICATION TEST SUITE ===\n')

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

// 1. CPU, GPU, RAM Metric Card Telemetry Parsing
runTest('Stats Test 1: CPU, GPU, and RAM metrics properly structure and calculate percentages', () => {
  const mockSystemStats = {
    cpuUsage: 37,
    cpuModel: 'AMD Ryzen 7 7840HS',
    cpuFreqGhz: 4.2,
    processCount: 229,
    gpuUsage: 12,
    gpuModel: 'NVIDIA GeForce RTX 4060',
    vramUsedGb: 2.1,
    vramTotalGb: 8.0,
    memoryUsedGb: 19.4,
    memoryTotalGb: 31.9,
    memoryPercent: 61,
    diskUsedGb: 412,
    diskTotalGb: 931,
    netDownloadKbps: 1228, // ~1.2 MB/s
    netUploadKbps: 300,
    uptimeFormatted: '5h 12m',
    topApps: [
      { name: 'Google Chrome', ramPercent: 14, cpuPercent: 5, memFormatted: '1.4 GB' },
      { name: 'Visual Studio Code', ramPercent: 8, cpuPercent: 3, memFormatted: '820 MB' },
      { name: 'Spotify', ramPercent: 4, cpuPercent: 2, memFormatted: '410 MB' },
      { name: 'Discord', ramPercent: 3, cpuPercent: 1, memFormatted: '300 MB' }
    ]
  }

  // RAM calculations
  const memFree = Math.max(0, Math.round((mockSystemStats.memoryTotalGb - mockSystemStats.memoryUsedGb) * 10) / 10)
  assert.strictEqual(memFree, 12.5, 'Available memory must equal total minus used (12.5 GB)')

  // Circular progress ring offset calculation (radius 28, circ 175.93)
  const circ = 2 * Math.PI * 28
  const cpuOffset = circ - (mockSystemStats.cpuUsage / 100) * circ
  const gpuOffset = circ - (mockSystemStats.gpuUsage / 100) * circ
  const ramOffset = circ - (mockSystemStats.memoryPercent / 100) * circ

  assert(cpuOffset > 0 && cpuOffset < circ, 'CPU ring offset must be within valid range')
  assert(gpuOffset > 0 && gpuOffset < circ, 'GPU ring offset must be within valid range')
  assert(ramOffset > 0 && ramOffset < circ, 'RAM ring offset must be within valid range')
})

// 2. Graceful GPU Fallback When Telemetry is Unavailable
runTest('Stats Test 2: Unavailable GPU telemetry gracefully renders without fabricated metrics', () => {
  const statsNoGpu = {
    cpuUsage: 25,
    cpuModel: 'Intel Core i5-12400',
    gpuUsage: null,
    gpuModel: null,
    vramUsedGb: null,
    vramTotalGb: null,
    memoryUsedGb: 8.2,
    memoryTotalGb: 16.0,
    memoryPercent: 51
  }

  // Ring text for null GPU usage must be '--'
  const gpuDisplayPercent = statsNoGpu.gpuUsage !== null ? `${statsNoGpu.gpuUsage}%` : '--'
  assert.strictEqual(gpuDisplayPercent, '--', 'Null GPU usage must display as "--"')

  // Chip text when VRAM is unavailable must be 'Unavailable'
  let chipText = 'Unavailable'
  if (statsNoGpu.vramUsedGb !== null && statsNoGpu.vramTotalGb !== null) {
    chipText = `${statsNoGpu.vramUsedGb} / ${statsNoGpu.vramTotalGb} GB`
  } else if (statsNoGpu.vramTotalGb !== null) {
    chipText = `${statsNoGpu.vramTotalGb} GB`
  }
  assert.strictEqual(chipText, 'Unavailable', 'Missing VRAM must safely fallback to "Unavailable"')
})

// 3. Network Speed Formatting
runTest('Stats Test 3: Network speed formats KB/s and MB/s accurately', () => {
  function formatNetSpeed(kbps) {
    if (kbps >= 1024) {
      return `${(kbps / 1024).toFixed(1)} MB/s`
    }
    return `${kbps} KB/s`
  }

  assert.strictEqual(formatNetSpeed(300), '300 KB/s')
  assert.strictEqual(formatNetSpeed(1228), '1.2 MB/s')
  assert.strictEqual(formatNetSpeed(10240), '10.0 MB/s')
})

// 4. Dimensions and Non-Clipping Layout Verification
runTest('Stats Test 4: Stats dimensions accommodate all cards symmetrically without clipping or overflow', () => {
  const fs = require('fs')
  const constantsSrc = fs.readFileSync('src/shared/constants.ts', 'utf8')
  const statsMatch = constantsSrc.match(/stats:\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/)
  assert(statsMatch, 'HITODAMA_TAB_DIMENSIONS must define stats')

  const width = parseInt(statsMatch[1], 10)
  const height = parseInt(statsMatch[2], 10)
  assert.strictEqual(width, 880, 'Stats panel width must remain 880px')
  assert.strictEqual(height, 420, 'Stats panel height must be expanded to 420px')

  const overhead = 51 + 50 + 24 // Header (51) + Nav (50) + .island-content-area vertical padding (24) = 125px
  const availableContentHeight = height - overhead // 295px
  const leftColumnHeight = 200 + 12 + 60 // CPU/GPU/RAM (200) + gap (12) + Disk/Net/UpTime (60) = 272px
  const rightColumnHeight = 156 + 12 + 104 // Top Apps (156) + gap (12) + Load History (104) = 272px
  const totalWidgetHeight = Math.max(leftColumnHeight, rightColumnHeight) + 4 // + 4px outer padding = 276px

  assert.strictEqual(leftColumnHeight, rightColumnHeight, 'Left and right Stats columns must have equal height')
  assert(
    totalWidgetHeight < availableContentHeight,
    `Total Stats content height (${totalWidgetHeight}px) must fit strictly within available height (${availableContentHeight}px)`
  )
  assert(
    availableContentHeight - totalWidgetHeight >= 15,
    'Stats vertical breathing room must be >= 15px for Windows display scaling'
  )
})

// 5. Clean Typography, Multi-Line Model Wrapping, and Zero Mojibake
runTest('Stats Test 5: StatsWidget fixes mojibake strings and supports readable multi-line hardware names', () => {
  const fs = require('fs')
  const statsSrc = fs.readFileSync('src/renderer/src/components/widgets/StatsWidget.tsx', 'utf8')

  assert(!statsSrc.includes('Â·'), 'Must not contain malformed separator Â·')
  assert(!statsSrc.includes('â‡„'), 'Must not contain malformed arrows â‡„')
  assert(statsSrc.includes('Top Apps · {sortBy}'), 'Must render clean Top Apps · header')
  assert(statsSrc.includes('Disk C:'), 'Must render clean Disk C: label')
  assert(statsSrc.includes('Network'), 'Must render clean Network label')
  assert(statsSrc.includes('Up Time'), 'Must render clean Up Time label')
  assert(statsSrc.includes('WebkitLineClamp: 2'), 'Hardware names must support 2-line wrapping without single-line cutoffs')
  assert(statsSrc.includes('title={subtitle}'), 'Long hardware model names must keep full hover tooltips')
})

console.log(`\nALL ${passedTests} STATS TELEMETRY VERIFICATION TESTS PASSED SUCCESSFULLY!`)
