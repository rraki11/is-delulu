export type IslandMode = 'hidden' | 'collapsed' | 'expanded'

export type ExpandedTab =
  | 'controls'
  | 'today'
  | 'stats'
  | 'clipboard'
  | 'apps'
  | 'wallpaper'
  | 'power'
  | 'music'
  | 'settings'
  | 'launcher'
  | 'calendar'
  | 'system'
  | 'media'
  | 'routines'

export type PowerAction = 'lock' | 'sleep' | 'restart' | 'shutdown'

export interface ClosableAppWindow {
  pid: number
  processName: string
  title: string
  exePath?: string
  hwndCount: number
}

export interface CloseAllAppsResult {
  success: boolean
  requestedCount: number
  closedCount: number
  remainingCount: number
  closed: { pid: number; processName: string; title: string }[]
  remainedOpen: { pid: number; processName: string; title: string }[]
  message: string
}

export type AppGroupIconId =
  | 'layers'
  | 'book'
  | 'code'
  | 'gamepad'
  | 'briefcase'
  | 'rocket'
  | 'music'
  | 'sparkles'

export interface AppGroupMember {
  appId: string
  name: string
  launchType: 'exe' | 'shortcut' | 'aumid'
  target: string
  exePath?: string
  exeName?: string
  appIdAumid?: string
  iconDataUrl?: string
  installed?: boolean
}

export interface AppGroupProfile {
  id: string
  name: string
  icon: AppGroupIconId
  apps: AppGroupMember[]
  allowDuplicates?: boolean
  createdAt: number
  updatedAt: number
  lastLaunchedAt?: number
}

export interface AppGroupLaunchItemResult {
  appId: string
  name: string
  status: 'launched' | 'already-running' | 'missing' | 'failed'
  message: string
}

export interface AppGroupLaunchProgress {
  profileId: string
  profileName: string
  current: number
  total: number
  appName: string
}

export interface AppGroupLaunchResult {
  success: boolean
  profileId: string
  profileName: string
  results: AppGroupLaunchItemResult[]
  launchedCount: number
  alreadyRunningCount: number
  missingCount: number
  failedCount: number
  message: string
}

export type QuickSettingTarget = 'wifi' | 'bluetooth' | 'audio' | 'energysaver' | 'darkmode'

export interface WifiState {
  enabled: boolean
  connected: boolean
  ssid: string | null
  signal: number
  status: 'Connected' | 'Disconnected' | 'Off' | 'Unavailable' | string
  hasAdapter: boolean
  internet?: boolean
  diagnosticSource?: string
}

export interface BluetoothState {
  enabled: boolean
  hasHardware: boolean
  status: 'On' | 'Off' | 'Unavailable' | string
  connectedDevice?: string | null
}

export interface AudioQuickState {
  defaultOutputName: string
  masterVolume: number
  isMuted: boolean
}

export interface DarkModeState {
  enabled: boolean
  appsUseLightTheme: number
  systemUsesLightTheme: number
}

export interface EnergySaverState {
  enabled: boolean
  supported: boolean
  batteryPercent: number
  isPluggedIn: boolean
}

export interface QuickSettingsState {
  wifi: WifiState
  bluetooth: BluetoothState
  audio: AudioQuickState
  darkMode: DarkModeState
  energySaver: EnergySaverState
  timestamp: number
}

export interface WifiNetworkItem {
  ssid: string
  signal: number
  auth: string
  isConnected?: boolean
}

export interface BluetoothDeviceItem {
  id: string
  name: string
  isConnected: boolean
}

export interface AudioOutputDeviceItem {
  id: string
  name: string
  isDefault: boolean
}

export interface CalendarEvent {
  id: string
  date: string // YYYY-MM-DD
  title: string
  time?: string // e.g. "14:30" or "02:30 PM"
  completed?: boolean
  createdAt: number
}

export type ClockFormat = '12h' | '24h'
export type AppearanceMode = 'system' | 'light' | 'dark'

export type AccentThemeMode = 'wallpaper' | 'manual' | 'default'

export interface AccentPalette {
  primary: string
  primaryLight: string
  secondary: string
  highlight: string
  glow: string
  subtle: string
  border: string
  text: string
  muted?: string
  foreground?: string
  sourceWallpaper?: string
}

export interface PerfMilestone {
  name: string
  timestamp: number
  elapsedSinceStartMs: number
  elapsedSincePrevMs: number
  metadata?: Record<string, unknown>
}

export interface AnimationMetrics {
  name: string
  durationMs: number
  totalFrames: number
  avgFps: number
  longFrames: number
  droppedFrames: number
  maxFrameDeltaMs: number
  p95FrameDeltaMs: number
  frameDeltas: number[]
}

export interface WallpaperItem {
  id: string
  name: string
  fileName: string
  filePath: string
  fileSize: number
  modifiedTime: number
  width?: number
  height?: number
  aspectRatio?: string
  thumbnailUrl?: string
}

export interface DesktopWallpaperState {
  filePath: string | null
  item: WallpaperItem | null
  source: string
}

export interface IntegrationsPreferences {
  wifi: boolean
  bluetooth: boolean
  audio: boolean
  media: boolean
  energySaver: boolean
  systemStats: boolean
  clipboard: boolean
  wallpaper: boolean
}

export interface ClipboardPrivacyPreferences {
  excludeSensitive: boolean
}

export interface UserPreferences {
  userName: string
  clockFormat: ClockFormat
  appearance: AppearanceMode
  isPinned: boolean
  accentMode: AccentThemeMode
  manualAccentColor: string
  wallpaperFolderPath?: string
  selectedWallpaperPath?: string
  setupCompleted?: boolean
  launchAtStartup?: boolean
  integrations?: IntegrationsPreferences
  clipboardPrivacy?: ClipboardPrivacyPreferences
}

export interface SetupCapabilityItem {
  id: keyof IntegrationsPreferences | 'launchAtStartup'
  title: string
  description: string
  supported: boolean
  enabled: boolean
  liveStatus?: string
  requiresConfig?: boolean
  limitationNotice?: string
}

export interface SetupState {
  preferences: UserPreferences
  capabilities: SetupCapabilityItem[]
  isFirstLaunch: boolean
}

export interface BatteryState {
  percent: number | null
  isCharging: boolean | null
  isFullyCharged: boolean | null
  isOnAC?: boolean | null
  /** Whether Windows Energy Saver is active */
  isEnergySaver?: boolean | null
  /** User-configured automatic Energy Saver threshold (e.g. 50), or null if not detected */
  energySaverThreshold?: number | null
  /** Minutes of discharge runtime remaining (only valid when discharging) */
  minutesRemaining: number | null
}

export interface TopAppItem {
  name: string
  ramPercent: number
  cpuPercent: number
  color?: string
  memFormatted?: string
}

export interface SystemStats {
  cpuUsage: number // 0 - 100
  memoryUsedGb: number
  memoryTotalGb: number
  memoryPercent: number // 0 - 100
  platform: string
  arch: string
  hostname: string
  uptimeFormatted: string
  cpuModel: string
  batteryPercent: number | null
  isCharging: boolean | null
  // Extended Hitodama metrics
  cpuFreqGhz?: number
  processCount?: number
  diskUsedGb?: number
  diskTotalGb?: number
  diskFreeGb?: number
  netDownloadKbps?: number
  netUploadKbps?: number
  topApps?: TopAppItem[]
  // GPU metrics
  gpuUsage?: number | null
  gpuModel?: string | null
  vramUsedGb?: number | null
  vramTotalGb?: number | null
}

export interface ClipboardItem {
  id: string
  text: string
  preview: string
  timestamp: number
  type: 'url' | 'code' | 'text' | 'image' | 'files'
  charCount: number
  imageDataUrl?: string
  thumbnailDataUrl?: string
  imagePath?: string
  imageWidth?: number
  imageHeight?: number
  imageBytes?: number
  sourceFormat?: string
  files?: string[]
  fileCount?: number
  totalBytes?: number
  sha256?: string
  pinned?: boolean
}

export type DiscoveredAppKind = 'desktop' | 'store' | 'shortcut' | 'executable' | 'system'

export interface DiscoveredApp {
  id: string
  name: string
  kind: DiscoveredAppKind
  source: string
  target: string
  launchType: 'exe' | 'shortcut' | 'aumid'
  arguments?: string
  workingDirectory?: string
  exePath?: string
  exeName?: string
  appId?: string
  aliases?: string[]
  publisher?: string
  installLocation?: string
  iconDataUrl?: string
  starred?: boolean
  launchCount: number
  localLaunchCount?: number
  lastUsedAt?: number
  isStandaloneExe?: boolean
}

export interface AppSearchMatch {
  app: DiscoveredApp
  score: number
  matchReason: string
  isBestMatch?: boolean
}

export interface AppsIndexResponse {
  apps: DiscoveredApp[]
  quickLaunchIds: string[]
  indexing: boolean
  lastRefreshedAt: number
  sourcesSummary?: {
    startMenuCount: number
    storeCount: number
    appPathsCount: number
    registryCount: number
    indexedExeCount: number
  }
}

export interface AppShortcut {
  id: string
  title: string
  category: 'system' | 'productivity' | 'dev' | 'media'
  icon: string
  description: string
  target: string
  isInstalledMock?: boolean
}

export interface CommandItem {
  id: string
  title: string
  category: 'action' | 'navigation' | 'setting'
  icon: string
  description: string
  keywords: string[]
  shortcut?: string
}

export interface MediaArtworkPalette {
  hash: string
  accent: string
  accentMuted: string
  backdropStart: string
  backdropEnd: string
  textOnAccent: string
  isNeutral: boolean
}

export type MediaControlAction =
  | 'toggle'
  | 'play'
  | 'pause'
  | 'next'
  | 'prev'
  | 'previous'
  | 'forward'
  | 'backward'
  | 'seek'
  | 'volume'
  | 'mute'
  | 'app-volume'
  | 'app-mute'
  | 'select-session'

export interface MediaSourceItem {
  id: string
  sourceType: 'media-session' | 'audio-session'
  appId: string
  appName: string
  title: string
  artist: string
  album?: string
  thumbnailUrl?: string
  artworkHash?: string
  artworkPalette?: MediaArtworkPalette
  status: 'Playing' | 'Paused' | 'Audible' | 'Audio Active' | 'Idle Audio' | 'Closed' | string
  isPlaying: boolean
  isAudioActive: boolean
  peakLevel: number
  positionSec: number
  durationSec: number
  canPlay: boolean
  canPause: boolean
  canNext: boolean
  canPrev: boolean
  canToggle: boolean
  canSeek: boolean
  canVolume: boolean
  appVolume?: number
  isAppMuted?: boolean
  processId?: number
  lastUpdated?: number
}

export interface MediaSessionItem {
  sessionId: string
  appId: string
  app: string
  title: string
  artist: string
  album?: string
  thumbnailUrl?: string
  artworkHash?: string
  artworkPalette?: MediaArtworkPalette
  status: 'Playing' | 'Paused' | 'Stopped' | 'Closed' | string
  isPlaying: boolean
  positionSec: number
  durationSec: number
  canPlay: boolean
  canPause: boolean
  canNext: boolean
  canPrev: boolean
  canToggle: boolean
  canSeek: boolean
  appVolume?: number
  isAppMuted?: boolean
  processId?: number
  lastUpdated?: number
}

export interface AudioOutputItem {
  processId: number
  name: string
  displayName?: string
  peakLevel: number
  volume?: number
  isMuted?: boolean
  isActive: boolean
}

export interface MediaState {
  hasSession: boolean
  sources: MediaSourceItem[]
  sessions: MediaSessionItem[]
  activeSessionId?: string
  // Output sources from Windows Core Audio
  audioOutputs: AudioOutputItem[]
  // Windows Master System Volume
  volume: number // 0 - 100
  isMuted: boolean
  // Legacy / primary session fields for backwards compatibility
  sessionId?: string
  isPlaying: boolean
  title: string
  artist: string
  album?: string
  thumbnailUrl?: string
  artworkHash?: string
  artworkPalette?: MediaArtworkPalette
  durationSec: number
  positionSec: number
  app?: string
  status?: string
  canPlay?: boolean
  canPause?: boolean
  canNext?: boolean
  canPrev?: boolean
  canToggle?: boolean
  canSeek?: boolean
}

export interface DesktopRoutine {
  id: string
  name: string
  description: string
  icon: string
  isActive: boolean
  tags: string[]
  steps: string[]
}

export interface ActionResult {
  success: boolean
  message: string
}

export interface WindowDimensions {
  width: number
  height: number
}

export interface SurfaceBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface IsDeluluAPI {
  // Window management
  setIslandMode: (mode: IslandMode) => Promise<void>
  setActiveTab?: (tab: string) => Promise<void>
  getIslandMode: () => Promise<IslandMode>
  onIslandModeChanged: (callback: (mode: IslandMode) => void) => () => void
  onIslandReveal: (callback: () => void) => () => void
  onIslandHoverState: (callback: (isHovered: boolean) => void) => () => void
  resetPosition: () => Promise<void>
  minimizeWindow: () => Promise<void>
  closeWindow: () => Promise<void>
  isAlwaysOnTop: () => Promise<boolean>
  setAlwaysOnTop: (enabled: boolean) => Promise<void>
  setIgnoreMouseEvents: (ignore: boolean, forward?: boolean) => Promise<void>
  updateSurfaceBounds?: (bounds: SurfaceBounds) => Promise<void>

  // System statistics
  getSystemStats: () => Promise<SystemStats>
  getExtendedStats?: () => Promise<SystemStats>
  onSystemStatsUpdate: (callback: (stats: SystemStats) => void) => () => void

  // Quick Controls & Power Actions
  executePowerAction?: (action: PowerAction) => Promise<ActionResult>
  getClosableApps?: () => Promise<ClosableAppWindow[]>
  closeAllUserApps?: (targetPids?: number[]) => Promise<CloseAllAppsResult>
  getAppGroups?: () => Promise<AppGroupProfile[]>
  saveAppGroup?: (
    profile: Omit<AppGroupProfile, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<AppGroupProfile[]>
  deleteAppGroup?: (profileId: string) => Promise<AppGroupProfile[]>
  launchAppGroup?: (profileId: string) => Promise<AppGroupLaunchResult>
  onAppGroupLaunchProgress?: (callback: (progress: AppGroupLaunchProgress) => void) => () => void
  openQuickSetting?: (target: QuickSettingTarget) => Promise<ActionResult>
  setMasterVolume?: (volume: number) => Promise<boolean>
  getQuickSettingsState?: () => Promise<QuickSettingsState>
  toggleQuickSettingAction?: (
    target: 'wifi' | 'bluetooth' | 'darkmode' | 'energysaver',
    value?: boolean
  ) => Promise<QuickSettingsState>
  getWifiNetworks?: () => Promise<WifiNetworkItem[]>
  connectWifi?: (ssid: string, password?: string) => Promise<{ success: boolean; message?: string }>
  disconnectWifi?: () => Promise<boolean>
  getBluetoothDevices?: () => Promise<BluetoothDeviceItem[]>
  getAudioOutputsList?: () => Promise<AudioOutputDeviceItem[]>
  setAudioOutputDevice?: (deviceId: string) => Promise<boolean>
  onQuickSettingsUpdate?: (callback: (state: QuickSettingsState) => void) => () => void

  // Clipboard operations
  getClipboardHistory: () => Promise<ClipboardItem[]>
  copyText: (text: string) => Promise<boolean>
  copyImage?: (dataUrl: string) => Promise<boolean>
  copyClipboardItem?: (id: string) => Promise<boolean>
  getClipboardImagePreview?: (id: string) => Promise<string | null>
  togglePinClipboardItem?: (id: string) => Promise<ClipboardItem[]>
  removeClipboardItem?: (id: string) => Promise<ClipboardItem[]>
  clearClipboard: () => Promise<boolean>
  onClipboardUpdate: (callback: (items: ClipboardItem[]) => void) => () => void

  // Launching & desktop integration
  launchShortcut: (shortcutId: string, target?: string) => Promise<ActionResult>
  runCommand: (commandId: string) => Promise<ActionResult>
  getInstalledApps?: (forceRefresh?: boolean) => Promise<AppsIndexResponse>
  searchInstalledApps?: (query: string) => Promise<AppSearchMatch[]>
  launchApp?: (appId: string) => Promise<ActionResult>
  toggleStarApp?: (appId: string) => Promise<AppsIndexResponse>
  onAppsIndexUpdate?: (callback: (data: AppsIndexResponse) => void) => () => void

  // Media
  getMediaState: () => Promise<MediaState>
  controlMedia: (
    action: MediaControlAction,
    value?: number | boolean,
    sessionId?: string,
    processId?: number
  ) => Promise<MediaState>
  selectMediaSource?: (sessionId: string) => Promise<MediaState>
  onMediaStateUpdate: (callback: (media: MediaState) => void) => () => void

  // Routines
  getRoutines: () => Promise<DesktopRoutine[]>
  toggleRoutine: (routineId: string) => Promise<DesktopRoutine[]>

  // Preferences & personalization
  getPreferences: () => Promise<UserPreferences>
  updatePreferences: (prefs: Partial<UserPreferences>) => Promise<UserPreferences>
  onPreferencesChanged: (callback: (prefs: UserPreferences) => void) => () => void
  getResolvedTheme: () => Promise<'light' | 'dark'>
  onThemeChanged: (callback: (theme: 'light' | 'dark') => void) => () => void

  // Dynamic Wallpaper & Accent Theme
  getAccentPalette: () => Promise<AccentPalette>
  onAccentPaletteChanged: (callback: (palette: AccentPalette) => void) => () => void

  // Wallpaper Gallery
  selectWallpaperFolder: () => Promise<{
    canceled: boolean
    folderPath?: string
    images?: WallpaperItem[]
    error?: string
  }>
  getWallpaperImages: (folderPath?: string) => Promise<{
    success: boolean
    folderPath: string | null
    images: WallpaperItem[]
    error?: string
  }>
  getWallpaperThumbnail: (filePath: string) => Promise<{
    dataUrl: string | null
  }>
  applyDesktopWallpaper: (filePath: string) => Promise<{
    success: boolean
    message?: string
  }>
  getCurrentDesktopWallpaper: () => Promise<string | null>
  getDesktopWallpaperState?: () => Promise<DesktopWallpaperState>
  getWallpaperImageMeta?: (
    filePath: string
  ) => Promise<{ width?: number; height?: number; aspectRatio?: string; exists: boolean }>
  onDesktopWallpaperChanged?: (callback: (state: DesktopWallpaperState) => void) => () => void
  onWallpaperFolderChanged?: (callback: (data: { folderPath: string }) => void) => () => void
  getWallpaperTransitionState?: () => Promise<string>

  // Battery & Notification System
  getBatteryState: () => Promise<BatteryState>
  onBatteryStateUpdate: (callback: (state: BatteryState) => void) => () => void
  onChargingTriggered?: (callback: (state: BatteryState) => void) => () => void
  onChargingPriority?: (callback: () => void) => () => void
  onEnergySaverChanged?: (
    callback: (data: { mode: 'on' | 'off'; threshold: number | null }) => void
  ) => () => void
  notifyChargingStarted?: () => Promise<void>
  notifyChargingEnded?: () => Promise<void>
  notifyNotificationStarted?: (type: 'charging' | 'energy_saver' | 'low_battery') => Promise<void>
  notifyNotificationEnded?: () => Promise<void>
  getWelcomeShown?: () => Promise<boolean>
  checkWelcome?: () => Promise<{ shouldWelcome: boolean }>
  markWelcomeShown?: () => Promise<void>
  onStartWelcome?: (callback: () => void) => () => void
  onLifecycleEvent?: (callback: (evt: { type: 'startup' | 'resume' }) => void) => () => void

  // Performance & Handshake
  notifyRendererReady?: () => Promise<void>
  getPerfMilestones?: () => Promise<PerfMilestone[]>
  getMainStartTime?: () => number
  recordAnimationMetrics?: (metrics: AnimationMetrics) => Promise<void>

  // Diagnostics & Debug
  simulateCursor?: (pt: { x: number; y: number } | null) => Promise<boolean>
  toggleForceVisibleDebug: () => Promise<boolean>
  getDebugStatus: () => Promise<DebugStatus>
  onForceVisibleChanged: (callback: (isForced: boolean) => void) => () => void

  // Setup & Onboarding Wizard
  getSetupState?: () => Promise<SetupState>
  completeSetup?: (prefs: Partial<UserPreferences>) => Promise<UserPreferences>
  skipSetup?: () => Promise<UserPreferences>
  openSetupWindow?: () => Promise<void>
  closeSetupWindow?: () => Promise<void>
  minimizeSetupWindow?: () => Promise<void>
  clearClipboardHistory?: () => Promise<boolean>
}

export interface DebugStatus {
  forceVisible: boolean
  mode: IslandMode
  bounds: { x: number; y: number; width: number; height: number }
  cursor: { x: number; y: number }
}
