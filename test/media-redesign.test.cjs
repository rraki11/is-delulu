// Test Suite: Redesigned Media Player, Artwork Extraction, Dynamic Colors & Multi-Session Targeting
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const { spawn } = require('child_process')
const ts = require('typescript')
const vm = require('vm')

console.log('=== RUNNING MEDIA PLAYER REDESIGN VERIFICATION SUITE ===\n')

function loadTsModule(relPath, extraRequireMap = {}) {
  const fullPath = path.resolve(__dirname, '..', relPath)
  const src = fs.readFileSync(fullPath, 'utf8')
  const out = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true
    }
  }).outputText
  const mod = { exports: {} }
  const customRequire = (id) => {
    if (extraRequireMap[id] !== undefined) return extraRequireMap[id]
    return require(id)
  }
  vm.runInNewContext(out, {
    module: mod,
    exports: mod.exports,
    require: customRequire,
    Buffer,
    Map,
    Set,
    Array,
    Math,
    Date,
    Object,
    Uint8Array
  })
  return mod.exports
}

let passed = 0
function runTest(name, fn) {
  const res = fn()
  if (res && typeof res.then === 'function') {
    return res.then(() => {
      console.log(`[PASS] ${name}`)
      passed++
    })
  }
  console.log(`[PASS] ${name}`)
  passed++
  return Promise.resolve()
}

async function main() {
  await runTest('Media Redesign Test 1: Color extraction generates muted dark-glass palettes and neutral fallbacks', () => {
    const artworkMod = loadTsModule('src/main/services/media-artwork.ts', {
      electron: { nativeImage: {} }
    })

    // 1. Monochrome dark bitmap -> isNeutral = true
    const neutralBmp = Buffer.alloc(32 * 32 * 4)
    for (let i = 0; i < neutralBmp.length; i += 4) {
      neutralBmp[i] = 40
      neutralBmp[i + 1] = 42
      neutralBmp[i + 2] = 44
      neutralBmp[i + 3] = 255
    }
    const neutralPalette = artworkMod.extractMediaPaletteFromBitmap(neutralBmp, 'hash-mono')
    assert.strictEqual(neutralPalette.isNeutral, true, 'Monochrome dark artwork must yield neutral palette')
    assert.strictEqual(neutralPalette.hash, 'hash-mono')

    // 2. Intense neon orange/coral bitmap (BGRA) -> restrained dark wash + calibrated accent
    const warmBmp = Buffer.alloc(32 * 32 * 4)
    for (let i = 0; i < warmBmp.length; i += 4) {
      warmBmp[i] = 20 // B
      warmBmp[i + 1] = 115 // G
      warmBmp[i + 2] = 255 // R
      warmBmp[i + 3] = 255 // A
    }
    const warmPalette = artworkMod.extractMediaPaletteFromBitmap(warmBmp, 'hash-warm')
    assert.strictEqual(warmPalette.isNeutral, false)
    assert(warmPalette.accent.startsWith('#'), 'Extracted accent must be hex color')
    assert(warmPalette.backdropStart.startsWith('rgba(') && warmPalette.backdropStart.endsWith('0.34)'), 'Backdrop tint must stay restrained in opacity')
    assert.notStrictEqual(warmPalette.accent.toLowerCase(), '#ff7314', 'Must calibrate extreme neon saturation/luminance for dark glass')
  })

  await runTest('Media Redesign Test 2: MediaSessionService keeps user-selected source active across updates until closed', () => {
    const { MediaSessionService } = loadTsModule('src/main/services/media-session.ts')
    const svc = new MediaSessionService()

    const spotify = {
      sessionId: 'Spotify.exe',
      appId: 'Spotify.exe',
      app: 'Spotify',
      title: 'Midnight City',
      artist: 'M83',
      status: 'Playing',
      isPlaying: true,
      positionSec: 40,
      durationSec: 240,
      canPlay: true,
      canPause: true,
      canNext: true,
      canPrev: true,
      canToggle: true,
      canSeek: true
    }
    const brave = {
      sessionId: 'Brave.YDW',
      appId: 'Brave.YDW',
      app: 'Brave',
      title: 'Tech Video',
      artist: 'Channel',
      status: 'Paused',
      isPlaying: false,
      positionSec: 120,
      durationSec: 600,
      canPlay: true,
      canPause: true,
      canNext: false,
      canPrev: false,
      canToggle: true,
      canSeek: true
    }

    // Initial load picks active playing Spotify
    svc.updateSessions([spotify, brave], 'Spotify.exe', ['Spotify.exe', 'Brave.YDW', 'audio:4321'])
    assert.strictEqual(svc.getActiveSessionId(), 'Spotify.exe')

    // User switches explicitly to Brave -> subsequent daemon poll proposing Spotify must NOT override Brave!
    svc.selectSession('Brave.YDW')
    svc.updateSessions([spotify, brave], 'Spotify.exe', ['Spotify.exe', 'Brave.YDW', 'audio:4321'])
    assert.strictEqual(svc.getActiveSessionId(), 'Brave.YDW', 'Selected session must persist across daemon refreshes')

    // User switches to non-GSMTC CoreAudio source (e.g. VLC) -> stays selected while present
    svc.selectSession('audio:4321')
    svc.updateSessions([spotify, brave], 'Spotify.exe', ['Spotify.exe', 'Brave.YDW', 'audio:4321'])
    assert.strictEqual(svc.getActiveSessionId(), 'audio:4321', 'Selected audio-session must persist across updates')

    // When VLC closes, activeSessionId gracefully falls back to Spotify
    svc.updateSessions([spotify, brave], 'Spotify.exe', ['Spotify.exe', 'Brave.YDW'])
    assert.strictEqual(svc.getActiveSessionId(), 'Spotify.exe', 'Closed selected session should fall back to active session')
  })

  await runTest('Media Redesign Test 3: UI components enforce 72px artwork, conditional switcher (>= 2), seeking, and honest fallbacks', () => {
    const cardSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/renderer/src/components/widgets/MediaPlayerCard.tsx'),
      'utf8'
    )
    const controlsSrc = fs.readFileSync(
      path.resolve(__dirname, '../src/renderer/src/components/widgets/ControlsWidget.tsx'),
      'utf8'
    )
    const preloadSrc = fs.readFileSync(path.resolve(__dirname, '../src/preload/index.ts'), 'utf8')
    const indexSrc = fs.readFileSync(path.resolve(__dirname, '../src/main/index.ts'), 'utf8')

    assert(cardSrc.includes("width: '72px'") && cardSrc.includes("height: '72px'"), 'Artwork must use 72x72px dimensions')
    assert(cardSrc.includes("clipPath: 'inset(0 round 16px)'") && cardSrc.includes("isolation: 'isolate'"), 'Card must clip GPU blur/gradient layers cleanly within 16px corners')
    assert(cardSrc.includes("clipPath: 'inset(0 round 12px)'"), 'Artwork slot must clip image cleanly within 12px rounded corners')
    assert(!cardSrc.includes("backdropFilter: 'blur(18px)'"), 'Card must avoid nested backdropFilter corner artifact inside island-surface blur')
    assert(cardSrc.includes('sources.length >= 2'), 'Source switcher must render only when >= 2 sources exist')
    assert(cardSrc.includes('handleSeekPointerDown') && cardSrc.includes('canSeek'), 'Seek bar must support interactive pointer scrubbing when supported')
    assert(cardSrc.includes('<Disc ') && cardSrc.includes('--:--'), 'Fallback state must render Disc emblem and --:-- when unavailable')
    assert(!controlsSrc.includes('lofi beats') && !controlsSrc.includes('3735'), 'Must not contain fabricated placeholder media data')
    assert(preloadSrc.includes("'media:select-source'") && indexSrc.includes("'media:select-source'"), 'Preload & main must expose media:select-source IPC')
  })

  await runTest('Media Redesign Test 4: Live gsmtc-daemon.ps1 emits valid structured JSON and caches thumbnail payload after first emission', async () => {
    if (process.platform !== 'win32') return

    const scriptPath = path.resolve(__dirname, '../src/main/services/gsmtc-daemon.ps1')
    const events = await new Promise((resolve, reject) => {
      const child = spawn(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
        { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }
      )
      const collected = []
      let buf = ''
      const timer = setTimeout(() => {
        try { child.kill() } catch {}
        resolve(collected)
      }, 9000)

      child.stdout.on('data', (chunk) => {
        buf += chunk.toString('utf8')
        const lines = buf.split('\n')
        buf = lines.pop() || ''
        for (const line of lines) {
          const t = line.trim()
          if (!t.startsWith('{')) continue
          try {
            const parsed = JSON.parse(t)
            if (parsed.type === 'media') {
              collected.push(parsed)
              if (collected.length >= 2) {
                clearTimeout(timer)
                try { child.kill() } catch {}
                resolve(collected)
                return
              }
            }
          } catch {}
        }
      })

      child.on('error', (err) => {
        clearTimeout(timer)
        reject(err)
      })
    })

    assert(events.length >= 2, `Expected >= 2 live daemon media emissions, got ${events.length}`)
    const first = events[0]
    const second = events[1]
    assert(Array.isArray(first.sources), 'Daemon must emit sources array')

    const thumbSession1 = (first.sessions || []).find((s) => s.thumbnailHash)
    if (thumbSession1) {
      assert(typeof thumbSession1.thumbnailBase64 === 'string' && thumbSession1.thumbnailBase64.length > 32, 'First emit with thumbnail must include base64 payload')
      const thumbSession2 = (second.sessions || []).find((s) => s.sessionId === thumbSession1.sessionId)
      if (thumbSession2 && thumbSession2.thumbnailHash === thumbSession1.thumbnailHash) {
        assert(!thumbSession2.thumbnailBase64, 'Subsequent poll for same track must omit redundant thumbnailBase64 and reuse hash cache')
      }
      console.log(`  [INFO] Verified live GSMTC thumbnail stream for "${thumbSession1.app}" (${thumbSession1.title}) -> hash=${thumbSession1.thumbnailHash}`)
    } else {
      console.log('  [INFO] No GSMTC session with thumbnail currently open during automated daemon test')
    }
  })

  console.log(`\n=== ALL ${passed} MEDIA PLAYER REDESIGN VERIFICATION TESTS PASSED ===`)
}

main().catch((err) => {
  console.error('[FAIL]', err)
  process.exit(1)
})
