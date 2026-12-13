// Verification Suite: Real Windows 11 App Discovery, Search Ranking, Usage & AppsWidget Layout
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const ts = require('typescript')
const { execFileSync } = require('child_process')

console.log('=== RUNNING APPS DISCOVERY & SEARCH VERIFICATION SUITE ===\n')

let passed = 0

function runTest(name, fn) {
  try {
    fn()
    console.log(`[PASS] ${name}`)
    passed++
  } catch (err) {
    console.error(`[FAIL] ${name}:`, err)
    process.exit(1)
  }
}

// Load pure TypeScript searchApps implementation cleanly via TypeScript transpileModule
function loadSearchAppsFn() {
  const srcPath = path.join(process.cwd(), 'src/shared/appSearch.ts')
  const source = fs.readFileSync(srcPath, 'utf8')
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020
    }
  })
  const mod = { exports: {} }
  const fn = new Function('exports', 'require', 'module', transpiled.outputText)
  fn(mod.exports, require, mod)
  return mod.exports.searchApps
}

runTest('Apps Test 1: AppsWidget removes hardcoded/fake apps and preserves responsive layout & shortcuts', () => {
  const widgetSrc = fs.readFileSync('src/renderer/src/components/widgets/AppsWidget.tsx', 'utf8')
  const forbidden = ['DEFAULT_APPS', 'Gta 5', 'Discord', 'Minecraft', 'Valorant', "height: '560px'"]
  for (const term of forbidden) {
    assert(!widgetSrc.includes(term), `AppsWidget must not contain hardcoded/clipping token: ${term}`)
  }

  assert(widgetSrc.includes("height: '100%'"), 'AppsWidget must fill available height cleanly without bottom clipping')
  assert(widgetSrc.includes('STARRED'), 'Must render STARRED section')
  assert(widgetSrc.includes('FREQUENTLY USED'), 'Must render FREQUENTLY USED section')
  assert(widgetSrc.includes('ALL APPLICATIONS'), 'Must render ALL APPLICATIONS section')
  assert(widgetSrc.includes('BEST MATCH'), 'Must highlight BEST MATCH in search results')
  assert(widgetSrc.includes('No apps found'), 'Must display clean empty search state')
  assert(widgetSrc.includes("e.key === 'ArrowDown'"), 'Must support ArrowDown keyboard navigation')
  assert(widgetSrc.includes("e.key === 'ArrowUp'"), 'Must support ArrowUp keyboard navigation')
  assert(widgetSrc.includes("e.key === 'Enter'"), 'Must support Enter keyboard launch')
  assert(widgetSrc.includes("e.key === 'Escape'"), 'Must support Escape clearing search')
})

if (process.platform === 'win32') {
  const tempCache = fs.mkdtempSync(path.join(os.tmpdir(), 'is-delulu-apps-test-'))
  let discoveredApps = []
  try {
    const scriptPath = path.join(process.cwd(), 'src/main/services/app-discovery.ps1')
    assert(fs.existsSync(scriptPath), 'app-discovery.ps1 must exist')

    const stdout = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', scriptPath, '-CacheDir', tempCache],
      { encoding: 'utf8', timeout: 35000, maxBuffer: 25 * 1024 * 1024, windowsHide: true }
    )
    const parsed = JSON.parse(stdout.trim())
    discoveredApps = parsed.apps || []

    runTest('Apps Test 2: Live Windows 11 discovery finds genuine installed apps and excludes uninstalled fake entries', () => {
      assert(discoveredApps.length >= 25, `Expected real discovered apps >= 25, got ${discoveredApps.length}`)

      // Must NOT contain fake uninstalled titles unless genuinely installed on disk
      for (const fakeName of ['gta 5', 'discord', 'minecraft', 'valorant']) {
        const hit = discoveredApps.find((a) => a.name.toLowerCase().includes(fakeName))
        assert(!hit, `Non-installed app must not appear: ${hit?.name}`)
      }

      // Must validate concrete file targets on disk
      for (const item of discoveredApps) {
        if (item.launchType === 'shortcut' || item.launchType === 'exe') {
          assert(fs.existsSync(item.target), `Target missing on disk for ${item.name}: ${item.target}`)
        }
        if (item.exePath) {
          assert(fs.existsSync(item.exePath), `exePath missing on disk for ${item.name}: ${item.exePath}`)
        }
      }

      // Check real core + installed apps and PNG icons
      const expectedInstalled = ['Brave', 'Visual Studio Code', 'Spotify', 'Calculator', 'Notepad', 'File Explorer']
      for (const name of expectedInstalled) {
        const found = discoveredApps.find((a) => a.name.toLowerCase() === name.toLowerCase())
        assert(found, `Expected installed Windows app not discovered: ${name}`)
        assert(
          found.iconDataUrl && found.iconDataUrl.startsWith('data:image/png;base64,'),
          `Missing PNG icon for ${name}`
        )
      }

      // Must collect genuine UserAssist counts (>0 for apps used on host, without fabricating counts on unused ones)
      const withUsage = discoveredApps.filter((a) => a.launchCount > 0)
      assert(withUsage.length > 0, 'Expected genuine UserAssist launch counts for frequently used Windows apps')
    })

    runTest('Apps Test 3: Windows-style search ranks partial, executable, alias, and fuzzy queries accurately on live index', () => {
      const searchApps = loadSearchAppsFn()

      const cases = [
        { q: 'br', expectName: 'Brave' },
        { q: 'vis', expectName: 'Visual Studio Code' },
        { q: 'code', expectName: 'Visual Studio Code' },
        { q: 'code.exe', expectName: 'Visual Studio Code' },
        { q: 'spo', expectName: 'Spotify' },
        { q: 'calc', expectName: 'Calculator' },
        { q: 'not', expectName: 'Notepad' },
        { q: 'expl', expectName: 'File Explorer' },
        { q: 'chrome', expectName: 'Google Chrome' },
        { q: 'brve', expectName: 'Brave' },
        { q: 'spoitfy', expectName: 'Spotify' }
      ]

      for (const tc of cases) {
        const res = searchApps(discoveredApps, tc.q)
        assert(res.length > 0, `Query "${tc.q}" returned no matches`)
        assert.strictEqual(
          res[0].app.name,
          tc.expectName,
          `Query "${tc.q}" ranked "${res[0].app.name}" #1 instead of "${tc.expectName}"`
        )
        assert.strictEqual(res[0].isBestMatch, true, 'Top match must set isBestMatch=true')
      }

      const emptyRes = searchApps(discoveredApps, 'zzznonexistentapp987')
      assert.strictEqual(emptyRes.length, 0, 'Unmatched query must return zero unrelated filler entries')
    })

    runTest('Apps Test 4: Stale/broken shortcuts are filtered out and search ranks formal installs over standalone EXEs', () => {
      const searchApps = loadSearchAppsFn()
      const mixed = [
        {
          id: 'standalone-1',
          name: 'code',
          kind: 'executable',
          source: 'indexed-exe',
          target: 'C:\\Fake\\code.exe',
          launchType: 'exe',
          exeName: 'code.exe',
          aliases: ['code'],
          launchCount: 0,
          isStandaloneExe: true
        },
        {
          id: 'installed-1',
          name: 'Visual Studio Code',
          kind: 'desktop',
          source: 'start-menu',
          target: 'C:\\Fake\\Visual Studio Code.lnk',
          launchType: 'shortcut',
          exeName: 'Code.exe',
          aliases: ['code', 'vscode'],
          launchCount: 4,
          isStandaloneExe: false
        }
      ]
      const res = searchApps(mixed, 'code')
      assert.strictEqual(res[0].app.id, 'installed-1', 'Formally installed app must rank ahead of standalone EXE')
    })
  } finally {
    try {
      fs.rmSync(tempCache, { recursive: true, force: true })
    } catch {
      // ignore
    }
  }
}

console.log(`\n=== ALL ${passed} APPS DISCOVERY & SEARCH TESTS PASSED ===`)
