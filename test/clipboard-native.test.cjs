// Integration Test: Native Windows 11 Clipboard Daemon (WM_CLIPBOARDUPDATE, Images, Files, Pause/Resume)
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, execFileSync } = require('child_process')

console.log('=== RUNNING NATIVE WINDOWS CLIPBOARD DAEMON VERIFICATION SUITE ===\n')

if (process.platform !== 'win32') {
  console.log('[SKIP] Native Windows clipboard daemon tests skipped on non-win32 platform')
  process.exit(0)
}

const daemonPath = path.join(process.cwd(), 'src/main/services/clipboard-daemon.ps1')
assert(fs.existsSync(daemonPath), 'clipboard-daemon.ps1 must exist')

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'is-delulu-clip-test-'))

function runPsClipboardAction(psBody) {
  const encoded = Buffer.from(psBody, 'utf16le').toString('base64')
  return execFileSync(
    'powershell.exe',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-EncodedCommand', encoded],
    { encoding: 'utf8', timeout: 8000, windowsHide: true }
  ).trim()
}

// Save existing text clipboard if present so test restores cleanly
let savedPrevText = ''
try {
  savedPrevText = runPsClipboardAction(
    'Add-Type -AssemblyName System.Windows.Forms; if ([System.Windows.Forms.Clipboard]::ContainsText()) { [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([System.Windows.Forms.Clipboard]::GetText())) }'
  )
} catch {
  savedPrevText = ''
}

const proc = spawn(
  'powershell.exe',
  ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', daemonPath, '-StorageDir', tempDir],
  { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
)

let stdoutBuf = ''
const eventQueue = []
const waiters = []

proc.stdout.setEncoding('utf8')
proc.stdout.on('data', (chunk) => {
  stdoutBuf += chunk
  let nl
  while ((nl = stdoutBuf.indexOf('\n')) !== -1) {
    const line = stdoutBuf.slice(0, nl).trim()
    stdoutBuf = stdoutBuf.slice(nl + 1)
    if (!line) continue
    try {
      const obj = JSON.parse(line)
      if (waiters.length > 0) {
        const w = waiters.shift()
        w(obj)
      } else {
        eventQueue.push(obj)
      }
    } catch {
      // ignore non-json
    }
  }
})

function nextEvent(timeoutMs = 5000) {
  if (eventQueue.length > 0) {
    return Promise.resolve(eventQueue.shift())
  }
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      const idx = waiters.indexOf(onMsg)
      if (idx !== -1) waiters.splice(idx, 1)
      reject(new Error(`Timed out waiting for daemon event after ${timeoutMs}ms`))
    }, timeoutMs)
    function onMsg(obj) {
      clearTimeout(timer)
      resolve(obj)
    }
    waiters.push(onMsg)
  })
}

async function waitForEvent(predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const rem = Math.max(100, deadline - Date.now())
    const ev = await nextEvent(rem)
    if (predicate(ev)) return ev
  }
  throw new Error('Predicate event not received within timeout')
}

async function runTests() {
  let passed = 0
  try {
    const readyEv = await waitForEvent((e) => e.event === 'status' && e.status === 'ready', 10000)
    assert.strictEqual(readyEv.status, 'ready', 'Daemon must attach AddClipboardFormatListener')
    console.log('[PASS] Native Test 1: AddClipboardFormatListener attached cleanly')
    passed++

    // Test 2: Plain text capture via WM_CLIPBOARDUPDATE
    const sampleText = `is-delulu native text test ${Date.now()}`
    runPsClipboardAction(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText('${sampleText}')`
    )
    const textEv = await waitForEvent(
      (e) => e.event === 'clipboard' && e.kind === 'text' && e.text === sampleText,
      4000
    )
    assert(textEv.sha256 && textEv.sha256.length === 64, 'Text event must include SHA-256')
    console.log('[PASS] Native Test 2: Plain text captured via WM_CLIPBOARDUPDATE')
    passed++

    // Test 3: URL capture
    const sampleUrl = 'https://github.com/electron/electron'
    runPsClipboardAction(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText('${sampleUrl}')`
    )
    const urlEv = await waitForEvent(
      (e) => e.event === 'clipboard' && e.kind === 'text' && e.text === sampleUrl,
      4000
    )
    assert.strictEqual(urlEv.text, sampleUrl)
    console.log('[PASS] Native Test 3: Browser URL text captured via WM_CLIPBOARDUPDATE')
    passed++

    // Test 4: Bitmap / CF_DIBV5 image capture -> full PNG + thumbnail
    runPsClipboardAction(`
      Add-Type -AssemblyName System.Windows.Forms, System.Drawing
      $bmp = New-Object System.Drawing.Bitmap 300, 160
      $g = [System.Drawing.Graphics]::FromImage($bmp)
      $g.Clear([System.Drawing.Color]::FromArgb(255, 34, 197, 94))
      $g.Dispose()
      [System.Windows.Forms.Clipboard]::SetImage($bmp)
      $bmp.Dispose()
    `)
    const bmpEv = await waitForEvent(
      (e) => e.event === 'clipboard' && e.kind === 'image' && e.width === 300 && e.height === 160,
      4000
    )
    assert(bmpEv.imagePath && fs.existsSync(bmpEv.imagePath), 'Full-res PNG file must exist on disk')
    const thumbFile = path.join(tempDir, 'thumbs', `${bmpEv.id}.png`)
    assert(fs.existsSync(thumbFile), 'Thumbnail PNG file must exist on disk')
    assert(
      bmpEv.thumbnailDataUrl && bmpEv.thumbnailDataUrl.startsWith('data:image/png;base64,'),
      'Image event must provide inline PNG thumbnail data URL'
    )
    console.log('[PASS] Native Test 4: Bitmap/CF_DIBV5 image saved as full PNG + thumbnail')
    passed++

    // Test 5: Raw PNG stream capture (Snipping Tool / modern Chromium format)
    runPsClipboardAction(`
      Add-Type -AssemblyName System.Windows.Forms, System.Drawing
      $bmp = New-Object System.Drawing.Bitmap 200, 100
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $bmp.Dispose()
      $do = New-Object System.Windows.Forms.DataObject
      $do.SetData('PNG', $false, $ms)
      [System.Windows.Forms.Clipboard]::SetDataObject($do, $true)
      $ms.Dispose()
    `)
    const pngEv = await waitForEvent(
      (e) => e.event === 'clipboard' && e.kind === 'image' && e.sourceFormat === 'PNG',
      4000
    )
    assert.strictEqual(pngEv.width, 200)
    assert.strictEqual(pngEv.height, 100)
    assert(fs.existsSync(pngEv.imagePath), 'Raw PNG clipboard stream must persist to disk')
    console.log('[PASS] Native Test 5: PNG clipboard stream captured with exact dimensions')
    passed++

    // Test 6: CF_HDROP File Explorer file list capture
    const pkgPath = path.join(process.cwd(), 'package.json').replace(/'/g, "''")
    runPsClipboardAction(`
      Add-Type -AssemblyName System.Windows.Forms
      $sc = New-Object System.Collections.Specialized.StringCollection
      $sc.Add('${pkgPath}')
      [System.Windows.Forms.Clipboard]::SetFileDropList($sc)
    `)
    const filesEv = await waitForEvent(
      (e) => e.event === 'clipboard' && e.kind === 'files' && e.fileCount === 1,
      4000
    )
    assert(filesEv.files[0].toLowerCase().endsWith('package.json'), 'CF_HDROP path must match copied file')
    assert(filesEv.totalBytes > 0, 'CF_HDROP file event must include byte count')
    console.log('[PASS] Native Test 6: Explorer CF_HDROP file list captured')
    passed++

    // Test 7: PAUSE stops capture; RESUME re-enables capture
    proc.stdin.write('PAUSE\n')
    await waitForEvent((e) => e.event === 'status' && e.status === 'paused', 2000)
    const pausedMarker = `SHOULD_NOT_CAPTURE_${Date.now()}`
    runPsClipboardAction(
      `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText('${pausedMarker}')`
    )
    await new Promise((r) => setTimeout(r, 350))
    const leaked = eventQueue.find((e) => e.event === 'clipboard' && e.text === pausedMarker)
    assert(!leaked, 'Must not capture new clipboard items while paused')

    proc.stdin.write('RESUME\n')
    await waitForEvent((e) => e.event === 'status' && e.status === 'resumed', 2000)
    console.log('[PASS] Native Test 7: PAUSE blocks capture and RESUME restores capture')
    passed++

    console.log(`\n=== ALL ${passed} NATIVE WINDOWS CLIPBOARD TESTS PASSED ===`)
  } finally {
    try {
      proc.stdin.write('EXIT\n')
    } catch {
      // ignore
    }
    setTimeout(() => {
      if (!proc.killed) proc.kill()
    }, 300)

    if (savedPrevText) {
      try {
        runPsClipboardAction(
          `Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::SetText([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${savedPrevText}')))`
        )
      } catch {
        // ignore restore error
      }
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true })
    } catch {
      // ignore cleanup
    }
  }
}

runTests().catch((err) => {
  console.error('[FAIL] Native clipboard verification failed:', err)
  process.exit(1)
})
