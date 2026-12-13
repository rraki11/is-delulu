import { app, nativeTheme } from 'electron'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { writeFile } from 'fs/promises'
import {
  UserPreferences,
  IntegrationsPreferences,
  ClipboardPrivacyPreferences
} from '../../shared/types'

export const DEFAULT_INTEGRATIONS: IntegrationsPreferences = {
  wifi: true,
  bluetooth: true,
  audio: true,
  media: true,
  energySaver: true,
  systemStats: true,
  clipboard: false, // Explicit opt-in per privacy requirements
  wallpaper: true
}

export const DEFAULT_CLIPBOARD_PRIVACY: ClipboardPrivacyPreferences = {
  excludeSensitive: true
}

const DEFAULT_PREFERENCES: UserPreferences = {
  userName: '',
  clockFormat: '12h',
  appearance: 'system',
  isPinned: false,
  accentMode: 'wallpaper',
  manualAccentColor: '#8B5CF6',
  wallpaperFolderPath: '',
  selectedWallpaperPath: '',
  setupCompleted: false,
  launchAtStartup: false,
  integrations: { ...DEFAULT_INTEGRATIONS },
  clipboardPrivacy: { ...DEFAULT_CLIPBOARD_PRIVACY }
}

let cachedPreferences: UserPreferences = { ...DEFAULT_PREFERENCES }
let prefsFilePath = ''
const prefsListeners: ((prefs: UserPreferences) => void)[] = []
const themeListeners: ((theme: 'light' | 'dark') => void)[] = []

export function initPreferences(): UserPreferences {
  try {
    const userData = app.getPath('userData')
    prefsFilePath = join(userData, 'preferences.json')

    if (existsSync(prefsFilePath)) {
      const raw = readFileSync(prefsFilePath, 'utf-8')
      const parsed = JSON.parse(raw)
      cachedPreferences = {
        userName: typeof parsed.userName === 'string' ? parsed.userName.trim() : DEFAULT_PREFERENCES.userName,
        clockFormat: parsed.clockFormat === '24h' ? '24h' : '12h',
        appearance: (parsed.appearance === 'light' || parsed.appearance === 'dark' || parsed.appearance === 'system')
          ? parsed.appearance
          : 'system',
        isPinned: Boolean(parsed.isPinned),
        accentMode: (parsed.accentMode === 'wallpaper' || parsed.accentMode === 'manual' || parsed.accentMode === 'default')
          ? parsed.accentMode
          : 'wallpaper',
        manualAccentColor: typeof parsed.manualAccentColor === 'string' && /^#[0-9A-Fa-f]{3,8}$/.test(parsed.manualAccentColor)
          ? parsed.manualAccentColor
          : '#8B5CF6',
        wallpaperFolderPath: typeof parsed.wallpaperFolderPath === 'string' ? parsed.wallpaperFolderPath : '',
        selectedWallpaperPath: typeof parsed.selectedWallpaperPath === 'string' ? parsed.selectedWallpaperPath : '',
        setupCompleted: typeof parsed.setupCompleted === 'boolean' ? parsed.setupCompleted : false,
        launchAtStartup: Boolean(parsed.launchAtStartup),
        integrations: {
          wifi: typeof parsed.integrations?.wifi === 'boolean' ? parsed.integrations.wifi : DEFAULT_INTEGRATIONS.wifi,
          bluetooth: typeof parsed.integrations?.bluetooth === 'boolean' ? parsed.integrations.bluetooth : DEFAULT_INTEGRATIONS.bluetooth,
          audio: typeof parsed.integrations?.audio === 'boolean' ? parsed.integrations.audio : DEFAULT_INTEGRATIONS.audio,
          media: typeof parsed.integrations?.media === 'boolean' ? parsed.integrations.media : DEFAULT_INTEGRATIONS.media,
          energySaver: typeof parsed.integrations?.energySaver === 'boolean' ? parsed.integrations.energySaver : DEFAULT_INTEGRATIONS.energySaver,
          systemStats: typeof parsed.integrations?.systemStats === 'boolean' ? parsed.integrations.systemStats : DEFAULT_INTEGRATIONS.systemStats,
          clipboard: typeof parsed.integrations?.clipboard === 'boolean' ? parsed.integrations.clipboard : DEFAULT_INTEGRATIONS.clipboard,
          wallpaper: typeof parsed.integrations?.wallpaper === 'boolean' ? parsed.integrations.wallpaper : DEFAULT_INTEGRATIONS.wallpaper
        },
        clipboardPrivacy: {
          excludeSensitive: typeof parsed.clipboardPrivacy?.excludeSensitive === 'boolean'
            ? parsed.clipboardPrivacy.excludeSensitive
            : DEFAULT_CLIPBOARD_PRIVACY.excludeSensitive
        }
      }
    } else {
      savePreferencesToDisk(DEFAULT_PREFERENCES)
    }
  } catch (err) {
    console.warn('[Preferences] Failed to load preferences from disk, using defaults:', err)
    cachedPreferences = { ...DEFAULT_PREFERENCES }
  }

  // Listen to OS theme changes when in 'system' mode
  nativeTheme.on('updated', () => {
    if (cachedPreferences.appearance === 'system') {
      const resolved = getResolvedTheme()
      themeListeners.forEach((fn) => {
        try {
          fn(resolved)
        } catch (err) {
          console.error('[Preferences] Theme listener error:', err)
        }
      })
    }
  })

  // Synchronize startup item on init
  syncLoginItemSettings(Boolean(cachedPreferences.launchAtStartup))

  return cachedPreferences
}

export function getPreferences(): UserPreferences {
  return {
    ...cachedPreferences,
    integrations: { ...(cachedPreferences.integrations ?? DEFAULT_INTEGRATIONS) },
    clipboardPrivacy: { ...(cachedPreferences.clipboardPrivacy ?? DEFAULT_CLIPBOARD_PRIVACY) }
  }
}

export function updatePreferences(partial: Partial<UserPreferences>): UserPreferences {
  const prevAppearance = cachedPreferences.appearance
  const prevStartup = cachedPreferences.launchAtStartup
  const currentIntegrations: IntegrationsPreferences =
    cachedPreferences.integrations ?? DEFAULT_INTEGRATIONS
  const currentPrivacy: ClipboardPrivacyPreferences =
    cachedPreferences.clipboardPrivacy ?? DEFAULT_CLIPBOARD_PRIVACY

  cachedPreferences = {
    ...cachedPreferences,
    ...partial,
    integrations: {
      ...currentIntegrations,
      ...(partial.integrations ?? {})
    },
    clipboardPrivacy: {
      ...currentPrivacy,
      ...(partial.clipboardPrivacy ?? {})
    }
  }

  // Validate values
  if (typeof cachedPreferences.userName !== 'string') {
    cachedPreferences.userName = ''
  }
  if (cachedPreferences.clockFormat !== '12h' && cachedPreferences.clockFormat !== '24h') {
    cachedPreferences.clockFormat = '12h'
  }
  if (
    cachedPreferences.appearance !== 'system' &&
    cachedPreferences.appearance !== 'light' &&
    cachedPreferences.appearance !== 'dark'
  ) {
    cachedPreferences.appearance = 'system'
  }
  cachedPreferences.isPinned = Boolean(cachedPreferences.isPinned)
  if (
    cachedPreferences.accentMode !== 'wallpaper' &&
    cachedPreferences.accentMode !== 'manual' &&
    cachedPreferences.accentMode !== 'default'
  ) {
    cachedPreferences.accentMode = 'wallpaper'
  }
  if (
    typeof cachedPreferences.manualAccentColor !== 'string' ||
    !/^#[0-9A-Fa-f]{3,8}$/.test(cachedPreferences.manualAccentColor)
  ) {
    cachedPreferences.manualAccentColor = '#8B5CF6'
  }
  if (typeof cachedPreferences.wallpaperFolderPath !== 'string') {
    cachedPreferences.wallpaperFolderPath = ''
  }
  if (typeof cachedPreferences.selectedWallpaperPath !== 'string') {
    cachedPreferences.selectedWallpaperPath = ''
  }
  if (typeof cachedPreferences.setupCompleted !== 'boolean') {
    cachedPreferences.setupCompleted = false
  }
  cachedPreferences.launchAtStartup = Boolean(cachedPreferences.launchAtStartup)

  if (prevStartup !== cachedPreferences.launchAtStartup) {
    syncLoginItemSettings(cachedPreferences.launchAtStartup)
  }

  savePreferencesToDiskAsync(cachedPreferences)

  // Notify preference subscribers
  const updatedCopy = getPreferences()
  prefsListeners.forEach((fn) => {
    try {
      fn(updatedCopy)
    } catch (err) {
      console.error('[Preferences] Preference listener error:', err)
    }
  })

  // If appearance changed or switched to/from system, notify theme listeners
  if (prevAppearance !== cachedPreferences.appearance) {
    const resolved = getResolvedTheme()
    themeListeners.forEach((fn) => {
      try {
        fn(resolved)
      } catch (err) {
        console.error('[Preferences] Theme listener error:', err)
      }
    })
  }

  return updatedCopy
}

function syncLoginItemSettings(openAtLogin: boolean): void {
  try {
    if (app && app.isPackaged && typeof app.setLoginItemSettings === 'function') {
      app.setLoginItemSettings({
        openAtLogin,
        path: process.execPath
      })
    }
  } catch (err) {
    console.warn('[Preferences] Could not sync login item settings:', err)
  }
}

function savePreferencesToDisk(prefs: UserPreferences): void {
  try {
    if (prefsFilePath) {
      writeFileSync(prefsFilePath, JSON.stringify(prefs, null, 2), 'utf-8')
    }
  } catch (err) {
    console.error('[Preferences] Failed to save preferences to disk:', err)
  }
}

let writeQueue: Promise<void> = Promise.resolve()

function savePreferencesToDiskAsync(prefs: UserPreferences): void {
  if (!prefsFilePath) return
  const payload = JSON.stringify(prefs, null, 2)
  writeQueue = writeQueue
    .then(() => writeFile(prefsFilePath, payload, 'utf-8'))
    .catch((err) => {
      console.error('[Preferences] Failed to save preferences asynchronously:', err)
    })
}

export function getResolvedTheme(): 'light' | 'dark' {
  if (cachedPreferences.appearance === 'light') return 'light'
  if (cachedPreferences.appearance === 'dark') return 'dark'
  return nativeTheme.shouldUseDarkColors ? 'dark' : 'light'
}

export function onPreferencesChange(callback: (prefs: UserPreferences) => void): () => void {
  prefsListeners.push(callback)
  return () => {
    const idx = prefsListeners.indexOf(callback)
    if (idx !== -1) prefsListeners.splice(idx, 1)
  }
}

export function onThemeChange(callback: (theme: 'light' | 'dark') => void): () => void {
  themeListeners.push(callback)
  return () => {
    const idx = themeListeners.indexOf(callback)
    if (idx !== -1) themeListeners.splice(idx, 1)
  }
}
