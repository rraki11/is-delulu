import { BrowserWindow } from 'electron'
import { join } from 'path'

let setupWindow: BrowserWindow | null = null

export function createSetupWindow(): BrowserWindow {
  if (setupWindow && !setupWindow.isDestroyed()) {
    if (setupWindow.isMinimized()) setupWindow.restore()
    setupWindow.focus()
    return setupWindow
  }

  setupWindow = new BrowserWindow({
    width: 760,
    height: 620,
    center: true,
    show: false,
    frame: false,
    transparent: false,
    backgroundColor: '#121315',
    resizable: false,
    skipTaskbar: false,
    autoHideMenuBar: true,
    title: 'is-delulu Setup',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  // Prevent opening uncontrolled popups or navigations
  setupWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  setupWindow.once('ready-to-show', () => {
    if (setupWindow && !setupWindow.isDestroyed()) {
      setupWindow.show()
      setupWindow.focus()
    }
  })

  setupWindow.on('closed', () => {
    setupWindow = null
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    const setupUrl = `${process.env['ELECTRON_RENDERER_URL']}#/setup`
    console.log('[is-delulu:setup] Loading dev setup URL:', setupUrl)
    setupWindow.loadURL(setupUrl)
  } else {
    const targetFile = join(__dirname, '../renderer/index.html')
    console.log('[is-delulu:setup] Loading production setup bundle:', targetFile)
    setupWindow.loadFile(targetFile, { hash: '/setup' })
  }

  return setupWindow
}

export function getSetupWindow(): BrowserWindow | null {
  return setupWindow
}

export function closeSetupWindow(): void {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.close()
  }
  setupWindow = null
}

export function minimizeSetupWindow(): void {
  if (setupWindow && !setupWindow.isDestroyed()) {
    setupWindow.minimize()
  }
}
