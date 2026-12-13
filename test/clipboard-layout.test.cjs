// Test Suite: Clipboard Section Layout, Multi-Type Previews, Actions & Shortcuts Verification
const assert = require('assert')
const fs = require('fs')

console.log('=== RUNNING CLIPBOARD SECTION LAYOUT VERIFICATION TEST SUITE ===\n')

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

runTest('Clipboard Test 1: HITODAMA_TAB_DIMENSIONS allocates ample height for Clipboard without widening', () => {
  const constantsSrc = fs.readFileSync('src/shared/constants.ts', 'utf8')
  const match = constantsSrc.match(/clipboard:\s*\{\s*width:\s*(\d+),\s*height:\s*(\d+)\s*\}/)
  assert(match, 'HITODAMA_TAB_DIMENSIONS must define clipboard')

  const width = parseInt(match[1], 10)
  const height = parseInt(match[2], 10)
  assert.strictEqual(width, 880, 'Clipboard panel width must remain 880px')
  assert.strictEqual(height, 506, 'Clipboard panel height must be expanded to 506px')

  const overhead = 51 + 50 + 24 // Header (51) + Nav (50) + .island-content-area vertical padding (24) = 125px
  const availableContentHeight = height - overhead // 381px
  assert(availableContentHeight >= 360, `Available Clipboard content height (${availableContentHeight}px) must be >= 360px`)
})

runTest('Clipboard Test 2: ClipboardWidget removes fixed 370px overflow and uses responsive flex height', () => {
  const widgetSrc = fs.readFileSync('src/renderer/src/components/widgets/ClipboardWidget.tsx', 'utf8')
  assert(!widgetSrc.includes("height: '370px'"), 'Must remove hardcoded 370px overflow height')
  assert(widgetSrc.includes("height: '100%'"), 'Root container must adapt cleanly to available content area height')
  assert(widgetSrc.includes("gridTemplateColumns: 'minmax(0, 1.06fr) minmax(0, 0.94fr)'"), 'Must use balanced 2-column split with minmax(0, ...)')
})

runTest('Clipboard Test 3: ClipboardWidget fixes UTF-8 mojibake and wires real keyboard shortcuts', () => {
  const widgetSrc = fs.readFileSync('src/renderer/src/components/widgets/ClipboardWidget.tsx', 'utf8')
  assert(!widgetSrc.includes('â€¦'), 'Must not contain mojibake ellipsis')
  assert(!widgetSrc.includes('â†µ'), 'Must not contain mojibake Enter arrow')
  assert(!widgetSrc.includes('â†‘'), 'Must not contain mojibake Up arrow')
  assert(!widgetSrc.includes('Â·'), 'Must not contain mojibake middle dot')

  assert(widgetSrc.includes("e.key === 'ArrowDown'"), 'Must implement ArrowDown navigation')
  assert(widgetSrc.includes("e.key === 'ArrowUp'"), 'Must implement ArrowUp navigation')
  assert(widgetSrc.includes("e.key === 'Tab'"), 'Must implement Tab filter cycling')
  assert(widgetSrc.includes("e.key === 'Enter'"), 'Must implement Enter copy action')
  assert(widgetSrc.includes("e.key.toLowerCase() === 'p'"), 'Must implement Ctrl+P pin toggle')
  assert(widgetSrc.includes("e.key.toLowerCase() === 'c'"), 'Must implement Ctrl+C copy shortcut')
  assert(widgetSrc.includes("e.key === 'Delete'"), 'Must implement Delete removal shortcut')
})

runTest('Clipboard Test 4: Supports Text, Code, Link, Files, and Image capture, preview, Pin, and Remove', () => {
  const serviceSrc = fs.readFileSync('src/main/services/clipboard.ts', 'utf8')
  const daemonSrc = fs.readFileSync('src/main/services/clipboard-daemon.ps1', 'utf8')
  const widgetSrc = fs.readFileSync('src/renderer/src/components/widgets/ClipboardWidget.tsx', 'utf8')

  assert(serviceSrc.includes('clipboard-daemon.ps1'), 'Clipboard service must integrate native Win32 daemon')
  assert(daemonSrc.includes('AddClipboardFormatListener'), 'Clipboard daemon must use AddClipboardFormatListener')
  assert(daemonSrc.includes('CF_DIBV5') && daemonSrc.includes('CF_HDROP'), 'Clipboard daemon must support DIBv5 and CF_HDROP')
  assert(serviceSrc.includes('export function copyImage('), 'Clipboard service must support copying images back')
  assert(serviceSrc.includes('export async function copyClipboardItem('), 'Clipboard service must support copying items back')
  assert(serviceSrc.includes('export function getClipboardImagePreview('), 'Clipboard service must serve full-res image previews')
  assert(serviceSrc.includes('export function togglePinClipboardItem('), 'Clipboard service must persist pin state')
  assert(serviceSrc.includes('export function removeClipboardItem('), 'Clipboard service must support removing items')

  assert(widgetSrc.includes("item.type === 'image'"), 'ClipboardWidget must filter and preview copied images')
  assert(widgetSrc.includes('Copy to Clipboard'), 'ClipboardWidget must render primary Copy to Clipboard button')
  assert(widgetSrc.includes('aria-label={selectedIsPinned ? \'Unpin item\' : \'Pin item\'}'), 'Must render Pin/Unpin action button')
  assert(widgetSrc.includes('aria-label="Remove item"'), 'Must render Remove action button')
  assert(widgetSrc.includes("setActiveTab('settings')"), 'Settings gear button must navigate to settings')
  assert(!widgetSrc.includes('defaultItems'), 'ClipboardWidget must not mask real OS state with fake default sample items')
})

console.log(`\n=== ALL ${passedTests} CLIPBOARD LAYOUT VERIFICATION TESTS PASSED ===`)
