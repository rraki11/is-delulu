import { Tray, Menu, nativeImage, app } from 'electron'
import {
  getMainWindow,
  setIslandWindowMode,
  getCurrentIslandMode,
  resetIslandPosition
} from './window'
import { getPreferences, updatePreferences, onPreferencesChange } from './services/preferences'

let tray: Tray | null = null
let unsubPrefs: (() => void) | null = null
let refreshMenuFn: (() => void) | null = null

// Minimal 16x16 neon green icon in base64 PNG
// Generated 16x16 PNG with a rounded cyan/lime glowing dot
const ICON_BASE64 =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAZ0lEQVR42mNkQAO/f/9G1vgfxTAwYFBE52PQ0NAAkjBA5jP//PkTRTFMAV4D0B3BAA3Qvfsfi4PAGoihGBuAqYFkAzB9gGQDyALoGkF8kAZsGoCBGBvQNcDEyZk0wHj6YwR74A8GAABpgy5qDphnAAAAAABJRU5ErkJggg=='

export function refreshTrayMenu(): void {
  refreshMenuFn?.()
}

export function destroyTray(): void {
  if (unsubPrefs) {
    unsubPrefs()
    unsubPrefs = null
  }
  refreshMenuFn = null
  if (tray) {
    try {
      tray.destroy()
    } catch {}
    tray = null
  }
}

export function setupTray(): Tray | null {
  destroyTray()
  try {
    const icon = nativeImage.createFromDataURL(ICON_BASE64)
    if (icon.isEmpty()) {
      return null
    }
    tray = new Tray(icon)
    tray.setToolTip('is-delulu - Desktop Companion')

    const updateMenu = (): void => {
      const mode = getCurrentIslandMode()
      const prefs = getPreferences()
      const actionLabel =
        mode === 'hidden' ? 'Show Island' : mode === 'collapsed' ? 'Expand Island' : 'Collapse Island'
      const nextMode = mode === 'collapsed' ? 'expanded' : 'collapsed'

      const contextMenu = Menu.buildFromTemplate([
        {
          label: 'is-delulu Companion',
          enabled: false
        },
        { type: 'separator' },
        {
          label: actionLabel,
          click: () => {
            setIslandWindowMode(nextMode)
            const win = getMainWindow()
            if (win && !win.isDestroyed()) {
              win.webContents.send('island:mode-changed', nextMode)
            }
            updateMenu()
          }
        },
        {
          label: 'Reset Position (Top Center)',
          click: () => {
            resetIslandPosition()
          }
        },
        {
          label: 'Toggle Always on Top',
          type: 'checkbox',
          checked: Boolean(prefs.isPinned),
          click: (item) => {
            const win = getMainWindow()
            if (win && !win.isDestroyed()) {
              win.setAlwaysOnTop(item.checked, 'screen-saver')
            }
            updatePreferences({ isPinned: item.checked })
          }
        },
        { type: 'separator' },
        {
          label: 'Quit is-delulu',
          click: () => {
            app.quit()
          }
        }
      ])

      tray?.setContextMenu(contextMenu)
    }

    refreshMenuFn = updateMenu
    updateMenu()
    unsubPrefs = onPreferencesChange(() => updateMenu())

    tray.on('click', () => {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) {
        const targetMode = getCurrentIslandMode() === 'expanded' ? 'expanded' : 'collapsed'
        setIslandWindowMode(targetMode)
        win.webContents.send('island:mode-changed', targetMode)
        win.focus()
        updateMenu()
      }
    })

    return tray
  } catch (err) {
    console.warn('[is-delulu] Tray creation warning:', err)
    return null
  }
}
