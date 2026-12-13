// Test Suite: Today Section Layout, Vertical Budget, and Responsive Clamping Verification
const assert = require('assert')
const fs = require('fs')

console.log('=== RUNNING TODAY SECTION LAYOUT VERIFICATION TEST SUITE ===\n')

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

runTest('Today Test 1: HITODAMA_TAB_DIMENSIONS allocates sufficient height for Today without widening', () => {
  const constantsSrc = fs.readFileSync('src/shared/constants.ts', 'utf8')
  const todayMatch = constantsSrc.match(/today:\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/)
  const calMatch = constantsSrc.match(/calendar:\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/)

  assert(todayMatch, 'HITODAMA_TAB_DIMENSIONS must define today')
  assert(calMatch, 'HITODAMA_TAB_DIMENSIONS must define calendar')

  const width = parseInt(todayMatch[1], 10)
  const height = parseInt(todayMatch[2], 10)
  assert.strictEqual(width, 880, 'Today panel width must remain 880px')
  assert.strictEqual(height, 500, 'Today panel height must be increased to 500px')
  assert.strictEqual(parseInt(calMatch[2], 10), 500, 'Legacy calendar alias height must match 500px')
})

runTest('Today Test 2: TodayWidget left and right rails balance symmetrically and fit without scrolling', () => {
  const todaySrc = fs.readFileSync('src/renderer/src/components/widgets/TodayWidget.tsx', 'utf8')

  const clockHeight = 200
  const weatherHeight = 138
  const calendarHeight = 172
  const todoHeight = 166
  const cardGap = 12
  const outerVerticalPadding = 4

  assert(todaySrc.includes(`height: '${clockHeight}px'`), `Clock card must use ${clockHeight}px height`)
  assert(todaySrc.includes(`height: '${weatherHeight}px'`), `Weather card must use ${weatherHeight}px height`)
  assert(todaySrc.includes(`height: '${calendarHeight}px'`), `Calendar card must use ${calendarHeight}px height`)
  assert(todaySrc.includes(`height: '${todoHeight}px'`), `To-Do card must use ${todoHeight}px height`)

  const leftRailHeight = clockHeight + cardGap + weatherHeight
  const rightRailHeight = calendarHeight + cardGap + todoHeight
  assert.strictEqual(leftRailHeight, rightRailHeight, 'Left and right rails must have equal total height')

  const totalWidgetHeight = leftRailHeight + outerVerticalPadding // 354px
  const islandOverhead = 51 + 50 + 24 // Header (51) + Nav (50) + .island-content-area padding (24) = 125px
  const availableContentHeight = 500 - islandOverhead // 375px
  const breathingRoom = availableContentHeight - totalWidgetHeight // 21px

  assert(
    totalWidgetHeight < availableContentHeight,
    `TodayWidget height (${totalWidgetHeight}px) must fit strictly inside available height (${availableContentHeight}px)`
  )
  assert(breathingRoom >= 15, `Breathing room (${breathingRoom}px) must be >= 15px for DPI/subpixel safety`)
})

runTest('Today Test 3: MorphingIsland and Electron window clamp dimensions to viewport and workArea', () => {
  const islandSrc = fs.readFileSync('src/renderer/src/components/island/MorphingIsland.tsx', 'utf8')
  const windowSrc = fs.readFileSync('src/main/window.ts', 'utf8')

  assert(islandSrc.includes('windowHeight'), 'MorphingIsland must track windowHeight for responsive clamping')
  assert(islandSrc.includes('Math.min(tabDim.height, Math.max(240, windowHeight - 12))'), 'MorphingIsland must clamp targetHeight to viewport')
  assert(windowSrc.includes('cachedPrimaryWorkArea.height'), 'Main window must respect primary display workArea height')
  assert(windowSrc.includes('Math.min(WINDOW_CONFIG.height'), 'Main window must clamp height to available workArea')
})

runTest('Today Test 4: TodayWidget text contains clean punctuation without UTF-8 mojibake', () => {
  const todaySrc = fs.readFileSync('src/renderer/src/components/widgets/TodayWidget.tsx', 'utf8')
  assert(!todaySrc.includes('Â·'), 'Must not contain UTF-8 mojibake middle dot')
  assert(!todaySrc.includes('â€¦'), 'Must not contain UTF-8 mojibake ellipsis')
  assert(todaySrc.includes('Next · 11:00 AM'), 'Must render clean Next agenda separator')
  assert(todaySrc.includes('Add a to-do…'), 'Must render clean Add a to-do label')
})

console.log(`\n=== ALL ${passedTests} TODAY LAYOUT VERIFICATION TESTS PASSED ===`)
