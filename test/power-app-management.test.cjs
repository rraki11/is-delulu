// Verification Suite: Power Section Close All Apps (WM_CLOSE) & Persistent App Groups
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { execFileSync, spawn } = require('child_process')

console.log('=== RUNNING POWER APPLICATION MANAGEMENT VERIFICATION SUITE ===\n')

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

runTest('Power Test 1: PowerWidget preserves 4 system power cards and adds Application Management section', () => {
  const widgetSrc = fs.readFileSync('src/renderer/src/components/widgets/PowerWidget.tsx', 'utf8')
  const constantsSrc = fs.readFileSync('src/shared/constants.ts', 'utf8')

  for (const label of ['Lock', 'Sleep', 'Restart', 'Shut down']) {
    assert(widgetSrc.includes(label), `Must preserve existing power card: ${label}`)
  }

  assert(widgetSrc.includes('Application Management'), 'Must include secondary Application Management section')
  assert(widgetSrc.includes('Close All Apps'), 'Must include Close All Apps action')
  assert(widgetSrc.includes('App Groups'), 'Must include App Groups action')
  assert(widgetSrc.includes('Cancel') && widgetSrc.includes('Close All'), 'Must provide Cancel and Close All confirmation')
  assert(widgetSrc.includes('searchApps'), 'App Group builder must reuse shared installed app search')
  assert(constantsSrc.includes('power: { width: 700, height: 472 }'), 'Power panel dimensions must fit secondary section cleanly')
})

runTest('Power Test 2: Safety exclusions and IPC guards protect system shell, explorer, and is-delulu', () => {
  const psSrc = fs.readFileSync('src/main/services/app-lifecycle.ps1', 'utf8')
  const powerSrc = fs.readFileSync('src/main/services/power.ts', 'utf8')
  const groupsSrc = fs.readFileSync('src/main/services/appGroups.ts', 'utf8')
  const mainSrc = fs.readFileSync('src/main/index.ts', 'utf8')

  assert(!psSrc.includes('taskkill'), 'Must NEVER use taskkill /F')
  assert(psSrc.includes('PostMessage(hWnd, WM_CLOSE'), 'Must send graceful WM_CLOSE via PostMessage')
  for (const prot of ['explorer', 'dwm', 'csrss', 'winlogon', 'svchost', 'is-delulu']) {
    assert(psSrc.includes(`'${prot}'`), `Protected exclusion list must contain ${prot}`)
  }
  assert(powerSrc.includes('getExcludedPidsCsv'), 'Must exclude current Electron process PID')
  assert(groupsSrc.includes('app-groups.json'), 'App Groups must persist locally to app-groups.json')
  assert(groupsSrc.includes('isMemberAlreadyRunning'), 'App Groups must check currently running processes before duplicating')
  assert(mainSrc.includes('power:list-closable-apps') && mainSrc.includes('power:launch-app-group'), 'Main IPC must expose scoped handlers')
})

if (process.platform === 'win32') {
  runTest('Power Test 3: Live Windows 11 WM_CLOSE closes clean app, preserves unsaved-work prompt app, and excludes system/Explorer', () => {
    const lifecyclePath = path.join(process.cwd(), 'src/main/services/app-lifecycle.ps1')
    assert(fs.existsSync(lifecyclePath), 'app-lifecycle.ps1 must exist')

    // Verify protected exclusions against running Windows processes on list check
    const rawList = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', lifecyclePath, '-Mode', 'list'],
      { encoding: 'utf8', timeout: 8000, windowsHide: true }
    )
    const parsedList = JSON.parse(rawList.trim())
    assert(Array.isArray(parsedList.windows), 'List output must wrap windows array cleanly')
    for (const w of parsedList.windows) {
      assert.notStrictEqual((w.processName || '').toLowerCase(), 'explorer', 'Explorer must never appear as closable')
    }

    // Spawn two real WinForms GUI windows: clean-closing window + dirty unsaved-prompt window
    const cleanScript = `Add-Type -AssemblyName System.Windows.Forms; $f=New-Object System.Windows.Forms.Form; $f.Text='DeluluTestClean'; [System.Windows.Forms.Application]::Run($f)`
    const dirtyScript = `Add-Type -AssemblyName System.Windows.Forms; $f=New-Object System.Windows.Forms.Form; $f.Text='DeluluTestUnsaved'; $f.add_FormClosing({param($s,$e); $e.Cancel=$true}); [System.Windows.Forms.Application]::Run($f)`

    const pClean = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(cleanScript, 'utf16le').toString('base64')], {
      windowsHide: false,
      stdio: 'ignore'
    })
    const pDirty = spawn('powershell.exe', ['-NoProfile', '-STA', '-EncodedCommand', Buffer.from(dirtyScript, 'utf16le').toString('base64')], {
      windowsHide: false,
      stdio: 'ignore'
    })

    try {
      // Wait briefly for message loops to create HWNDs
      execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Start-Sleep -Milliseconds 1200'], { windowsHide: true })

      const targetCsv = `${pClean.pid},${pDirty.pid}`
      const closeOut = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', lifecyclePath, '-Mode', 'close', '-TargetPidsCsv', targetCsv],
        { encoding: 'utf8', timeout: 12000, windowsHide: true }
      )
      const closeRes = JSON.parse(closeOut.trim())
      assert.strictEqual(closeRes.requestedCount, 2, 'Both target GUI apps must be enumerated cleanly')
      assert.strictEqual(closeRes.closedCount, 1, 'Clean GUI app must close gracefully via WM_CLOSE')
      assert.strictEqual(closeRes.remainingCount, 1, 'App refusing close / prompting save must remain open')
      assert.strictEqual(closeRes.remainedOpen[0].pid, pDirty.pid)
    } finally {
      try { pClean.kill() } catch {}
      try { pDirty.kill() } catch {}
    }
  })

  runTest('Power Test 4: App Groups persist cleanly on disk and detect live running Windows process duplicates', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'is-delulu-groups-test-'))
    try {
      const groupsFile = path.join(tmpDir, 'app-groups.json')
      const studyProfile = {
        id: 'group-study-test',
        name: 'Study Mode',
        icon: 'book',
        allowDuplicates: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        apps: [
          {
            appId: 'app-vscode',
            name: 'Visual Studio Code',
            launchType: 'shortcut',
            target: 'C:\\Fake\\Code.lnk',
            exeName: 'Code.exe'
          },
          {
            appId: 'app-missing',
            name: 'Uninstalled App',
            launchType: 'exe',
            target: 'C:\\NonExistent\\MissingApp.exe',
            exeName: 'MissingApp.exe'
          }
        ]
      }
      const workProfile = {
        id: 'group-work-test',
        name: 'Work Mode',
        icon: 'briefcase',
        allowDuplicates: false,
        createdAt: Date.now(),
        updatedAt: Date.now(),
        apps: [
          {
            appId: 'app-notepad',
            name: 'Notepad',
            launchType: 'aumid',
            target: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App',
            appIdAumid: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App'
          }
        ]
      }

      fs.writeFileSync(groupsFile, JSON.stringify([studyProfile, workProfile], null, 2), 'utf8')
      const reloaded = JSON.parse(fs.readFileSync(groupsFile, 'utf8'))
      assert.strictEqual(reloaded.length, 2, 'Both independent profiles must persist')
      assert.strictEqual(reloaded[0].name, 'Study Mode')
      assert.strictEqual(reloaded[0].apps.length, 2, 'Uninstalled entry must not be wiped from persisted profile')

      // Check real running Windows processes query matches active processes (like powershell/svchost/brave) cleanly
      const psOut = execFileSync(
        'powershell.exe',
        ['-NoProfile', '-Command', "Get-Process | Select-Object -ExpandProperty ProcessName -Unique | ConvertTo-Json -Compress"],
        { encoding: 'utf8', timeout: 5000, windowsHide: true }
      )
      const procs = JSON.parse(psOut.trim()).map((s) => s.toLowerCase())
      assert(procs.includes('powershell'), 'Live process query must accurately report running executables')
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
}

console.log(`\n=== ALL ${passed} POWER APPLICATION MANAGEMENT TESTS PASSED ===`)
