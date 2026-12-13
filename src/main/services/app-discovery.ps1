param(
    [Parameter(Mandatory = $true)]
    [string]$CacheDir
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$iconsDir = Join-Path $CacheDir 'icons'
New-Item -ItemType Directory -Path $CacheDir -Force | Out-Null
New-Item -ItemType Directory -Path $iconsDir -Force | Out-Null

Add-Type -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;

public static class NativeAppIconExtractor {
    [ComImport]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    [Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b")]
    public interface IShellItemImageFactory {
        [PreserveSig]
        int GetImage([In, MarshalAs(UnmanagedType.Struct)] SIZE size, [In] int flags, [Out] out IntPtr phbm);
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct SIZE {
        public int cx;
        public int cy;
        public SIZE(int cx, int cy) { this.cx = cx; this.cy = cy; }
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAP {
        public int bmType;
        public int bmWidth;
        public int bmHeight;
        public int bmWidthBytes;
        public ushort bmPlanes;
        public ushort bmBitsPixel;
        public IntPtr bmBits;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFOHEADER {
        public uint biSize;
        public int biWidth;
        public int biHeight;
        public ushort biPlanes;
        public ushort biBitCount;
        public uint biCompression;
        public uint biSizeImage;
        public int biXPelsPerMeter;
        public int biYPelsPerMeter;
        public uint biClrUsed;
        public uint biClrImportant;
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHCreateItemFromParsingName(
        [In, MarshalAs(UnmanagedType.LPWStr)] string pszPath,
        IntPtr pbc,
        [In, MarshalAs(UnmanagedType.LPStruct)] Guid riid,
        [Out, MarshalAs(UnmanagedType.Interface)] out IShellItemImageFactory ppv
    );

    [DllImport("gdi32.dll")]
    private static extern bool DeleteObject(IntPtr hObject);

    [DllImport("gdi32.dll")]
    private static extern int GetObject(IntPtr hObject, int nCount, out BITMAP lpObject);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateCompatibleDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    private static extern bool DeleteDC(IntPtr hdc);

    [DllImport("gdi32.dll")]
    private static extern int GetDIBits(
        IntPtr hdc, IntPtr hbmp, uint uStartScan, uint cScanLines,
        byte[] lpvBits, ref BITMAPINFOHEADER lpbmi, uint uUsage
    );

    private static byte[] HBitmapToPngBytes(IntPtr hBitmap) {
        BITMAP bm;
        if (GetObject(hBitmap, Marshal.SizeOf(typeof(BITMAP)), out bm) == 0 || bm.bmWidth <= 0 || bm.bmHeight <= 0) {
            return null;
        }
        int w = bm.bmWidth;
        int h = bm.bmHeight;
        BITMAPINFOHEADER bmi = new BITMAPINFOHEADER();
        bmi.biSize = (uint)Marshal.SizeOf(typeof(BITMAPINFOHEADER));
        bmi.biWidth = w;
        bmi.biHeight = -h; // top-down
        bmi.biPlanes = 1;
        bmi.biBitCount = 32;
        bmi.biCompression = 0; // BI_RGB

        byte[] pixels = new byte[w * h * 4];
        IntPtr dc = CreateCompatibleDC(IntPtr.Zero);
        if (dc == IntPtr.Zero) return null;
        try {
            int lines = GetDIBits(dc, hBitmap, 0, (uint)h, pixels, ref bmi, 0);
            if (lines <= 0) return null;
        } finally {
            DeleteDC(dc);
        }

        // Check if any pixel carries alpha; some legacy Win32 icons use 0 alpha everywhere
        bool hasAlpha = false;
        for (int i = 3; i < pixels.Length; i += 4) {
            if (pixels[i] != 0) { hasAlpha = true; break; }
        }
        if (!hasAlpha) {
            for (int i = 3; i < pixels.Length; i += 4) pixels[i] = 255;
        }

        using (Bitmap bmp = new Bitmap(w, h, PixelFormat.Format32bppArgb)) {
            BitmapData bd = bmp.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
            try {
                int stride = w * 4;
                for (int y = 0; y < h; y++) {
                    Marshal.Copy(pixels, y * stride, IntPtr.Add(bd.Scan0, y * bd.Stride), stride);
                }
            } finally {
                bmp.UnlockBits(bd);
            }
            using (MemoryStream ms = new MemoryStream()) {
                bmp.Save(ms, ImageFormat.Png);
                return ms.ToArray();
            }
        }
    }

    public static bool ExtractShellItemPng(string parsingName, string outPngPath, int size) {
        if (string.IsNullOrEmpty(parsingName)) return false;
        Guid iid = new Guid("bcc18b79-ba16-442f-80c4-8a59c30c463b");
        IShellItemImageFactory factory = null;
        int hr = SHCreateItemFromParsingName(parsingName, IntPtr.Zero, iid, out factory);
        if (hr != 0 || factory == null) return false;
        IntPtr hBitmap = IntPtr.Zero;
        try {
            // SIIGBF_RESIZETOFIT (0x00) | SIIGBF_ICONONLY (0x04) fails for some Store tiles, so try 0x00 first
            hr = factory.GetImage(new SIZE(size, size), 0x00, out hBitmap);
            if (hr != 0 || hBitmap == IntPtr.Zero) return false;
            byte[] png = HBitmapToPngBytes(hBitmap);
            if (png == null || png.Length < 40) return false;
            File.WriteAllBytes(outPngPath, png);
            return true;
        } catch {
            return false;
        } finally {
            if (hBitmap != IntPtr.Zero) DeleteObject(hBitmap);
            Marshal.ReleaseComObject(factory);
        }
    }

    public static bool ExtractExePng(string filePath, string outPngPath) {
        if (string.IsNullOrEmpty(filePath) || !File.Exists(filePath)) return false;
        try {
            using (Icon ico = Icon.ExtractAssociatedIcon(filePath)) {
                if (ico == null) return false;
                using (Bitmap bmp = ico.ToBitmap())
                using (MemoryStream ms = new MemoryStream()) {
                    bmp.Save(ms, ImageFormat.Png);
                    byte[] png = ms.ToArray();
                    if (png.Length < 40) return false;
                    File.WriteAllBytes(outPngPath, png);
                    return true;
                }
            }
        } catch {
            return false;
        }
    }
}
'@ -ReferencedAssemblies System.Drawing

function Get-ShaShort([string]$inputStr) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = $sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($inputStr.ToLowerInvariant()))
        $sb = New-Object System.Text.StringBuilder
        for ($i = 0; $i -lt 10; $i++) { [void]$sb.AppendFormat("{0:x2}", $bytes[$i]) }
        return $sb.ToString()
    } finally {
        $sha.Dispose()
    }
}

function Invoke-Rot13([string]$s) {
    $chars = $s.ToCharArray()
    for ($i = 0; $i -lt $chars.Length; $i++) {
        $c = [int]$chars[$i]
        if ($c -ge 65 -and $c -le 90) { $chars[$i] = [char](65 + (($c - 65 + 13) % 26)) }
        elseif ($c -ge 97 -and $c -le 122) { $chars[$i] = [char](97 + (($c - 97 + 13) % 26)) }
    }
    return -join $chars
}

function Normalize-Name([string]$name) {
    if (-not $name) { return '' }
    return ($name.Trim().ToLowerInvariant() -replace '\s+', ' ')
}

function Test-IsNoiseEntry([string]$name, [string]$target) {
    $n = if ($name) { $name.Trim() } else { '' }
    $t = if ($target) { $target.Trim() } else { '' }
    if (-not $n) { return $true }
    if ($n -match '^(?:uninstall|uninst|repair|modify|remove\s+|help\b|readme|release notes|manual\b|documentation|license|eula|check for .*updates|adobe offers)') {
        return $true
    }
    if ($n -match '(?:uninstall|uninstaller|documentation|manual|release notes|readme)$') {
        return $true
    }
    if ($t -match '\.(?:txt|chm|hlp|pdf|htm|html|url|md|rtf)$') {
        return $true
    }
    if ($t -match '(?:unins\d+\.exe|uninstall\.exe|uninst\.exe|setup\.exe|updater\.exe|update\.exe|maintenance.*service|wintoast\.exe|crashpad|createdump\.exe|iediag.*\.exe|_agent\.exe|agent\.exe)$') {
        return $true
    }
    return $false
}

function Clean-PathCandidate([string]$raw) {
    if (-not $raw) { return '' }
    $p = [System.Environment]::ExpandEnvironmentVariables($raw.Trim())
    if ($p.StartsWith('"')) {
        $endQ = $p.IndexOf('"', 1)
        if ($endQ -gt 1) { $p = $p.Substring(1, $endQ - 1) }
    } else {
        $commaIdx = $p.LastIndexOf(',')
        if ($commaIdx -gt 2 -and $p.Substring($commaIdx + 1) -match '^-?\d+$') {
            $p = $p.Substring(0, $commaIdx)
        }
    }
    $p = $p.Replace('/', '\').Trim().Trim('"')
    return $p
}

# Resolve common KnownFolder GUIDs used by Get-StartApps AppIDs
$knownFolders = @{
    '{6D809377-6AF0-444B-8957-A3773F02200E}' = $env:ProgramFiles
    '{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}' = ${env:ProgramFiles(x86)}
    '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}' = (Join-Path $env:SystemRoot 'System32')
    '{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}' = (Join-Path $env:SystemRoot 'SysWOW64')
    '{F38BF404-1D43-42F2-9305-67DE0B28FC23}' = $env:SystemRoot
}

function Resolve-KnownFolderPath([string]$appId) {
    if (-not $appId) { return '' }
    if ($appId -match '^(\{[0-9A-Fa-f\-]+\})\\(.+)$') {
        $guid = $Matches[1].ToUpperInvariant()
        $rel = $Matches[2]
        if ($knownFolders.ContainsKey($guid) -and $knownFolders[$guid]) {
            return (Join-Path $knownFolders[$guid] $rel)
        }
    }
    if ($appId -match '^[A-Za-z]:\\') { return $appId }
    return ''
}

# 1. Read genuine Windows UserAssist usage counts + timestamps
$usageByKey = @{}
$uaGuids = @('{CEBFF5CD-ACE2-4F4F-9178-9926F41749EA}', '{F4E57C4B-2036-45F0-A9AB-443BCFE33D9F}')
foreach ($g in $uaGuids) {
    $regPath = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist\$g\Count"
    if (-not (Test-Path $regPath)) { continue }
    $props = (Get-ItemProperty $regPath).PSObject.Properties | Where-Object { $_.Name -notmatch '^PS' }
    foreach ($p in $props) {
        $bytes = $p.Value -as [byte[]]
        if ($null -eq $bytes -or $bytes.Length -lt 68) { continue }
        $decoded = Invoke-Rot13 $p.Name
        if (-not $decoded -or $decoded -match 'UEME_CTLSESSION') { continue }
        $cnt = [BitConverter]::ToInt32($bytes, 4)
        $ft = [BitConverter]::ToInt64($bytes, 60)
        if ($cnt -le 0) { continue }
        $tsMs = if ($ft -gt 0) { [DateTimeOffset]::FromFileTime($ft).ToUnixTimeMilliseconds() } else { 0 }

        # Expand leading GUID if present
        $resolved = Resolve-KnownFolderPath $decoded
        $norm = $decoded.ToLowerInvariant()
        $keysToAdd = @($norm)
        if ($resolved) { $keysToAdd += $resolved.ToLowerInvariant() }
        $leaf = [System.IO.Path]::GetFileName($decoded).ToLowerInvariant()
        if ($leaf) { $keysToAdd += $leaf }

        foreach ($k in $keysToAdd) {
            if (-not $usageByKey.ContainsKey($k)) {
                $usageByKey[$k] = @{ count = $cnt; lastUsedAt = $tsMs }
            } else {
                if ($cnt -gt $usageByKey[$k].count) { $usageByKey[$k].count = $cnt }
                if ($tsMs -gt $usageByKey[$k].lastUsedAt) { $usageByKey[$k].lastUsedAt = $tsMs }
            }
        }
    }
}

function Match-Usage([string]$appId, [string]$exePath, [string]$exeName, [string]$lnkPath) {
    $bestCount = 0
    $bestTs = 0
    $candidates = @()
    if ($appId) { $candidates += $appId.ToLowerInvariant() }
    if ($exePath) { $candidates += $exePath.ToLowerInvariant() }
    if ($exeName) { $candidates += $exeName.ToLowerInvariant() }
    if ($lnkPath) { $candidates += ([System.IO.Path]::GetFileName($lnkPath)).ToLowerInvariant() }

    foreach ($c in $candidates) {
        if ($usageByKey.ContainsKey($c)) {
            $u = $usageByKey[$c]
            if ($u.count -gt $bestCount) { $bestCount = $u.count }
            if ($u.lastUsedAt -gt $bestTs) { $bestTs = $u.lastUsedAt }
        }
    }
    return @{ count = $bestCount; lastUsedAt = $bestTs }
}

# Master deduplication map keyed by normalized name or normalized target
$appsByName = @{}
$seenTargets = @{}
$summary = @{
    startMenuCount = 0
    storeCount = 0
    appPathsCount = 0
    registryCount = 0
    indexedExeCount = 0
}

function Add-OrMergeApp($entry) {
    $normName = Normalize-Name $entry.name
    if (-not $normName) { return }
    $targetKey = if ($entry.exePath) { $entry.exePath.ToLowerInvariant() } elseif ($entry.appId) { $entry.appId.ToLowerInvariant() } else { $entry.target.ToLowerInvariant() }

    if ($appsByName.ContainsKey($normName)) {
        $existing = $appsByName[$normName]
        # Prefer richer exePath / arguments / store kind / icon
        if (-not $existing.exePath -and $entry.exePath) { $existing.exePath = $entry.exePath; $existing.exeName = $entry.exeName }
        if (-not $existing.appId -and $entry.appId) { $existing.appId = $entry.appId }
        if (-not $existing.publisher -and $entry.publisher) { $existing.publisher = $entry.publisher }
        if (-not $existing.installLocation -and $entry.installLocation) { $existing.installLocation = $entry.installLocation }
        if ($existing.launchType -ne 'shortcut' -and $entry.launchType -eq 'shortcut' -and $entry.exePath) {
            $existing.target = $entry.target
            $existing.launchType = 'shortcut'
            $existing.arguments = $entry.arguments
            $existing.workingDirectory = $entry.workingDirectory
        }
        if ($entry.aliases) {
            foreach ($al in $entry.aliases) {
                if ($al -and ($existing.aliases -notcontains $al)) { $existing.aliases += $al }
            }
        }
        if ($entry.launchCount -gt $existing.launchCount) { $existing.launchCount = $entry.launchCount }
        if ($entry.lastUsedAt -gt $existing.lastUsedAt) { $existing.lastUsedAt = $entry.lastUsedAt }
        if ($entry.isStandaloneExe -eq $false) { $existing.isStandaloneExe = $false }
        return
    }

    if ($targetKey -and $seenTargets.ContainsKey($targetKey)) {
        $existingRef = $seenTargets[$targetKey]
        if ($entry.aliases) {
            foreach ($al in $entry.aliases) {
                if ($al -and ($existingRef.aliases -notcontains $al)) { $existingRef.aliases += $al }
            }
        }
        return
    }

    $appsByName[$normName] = $entry
    if ($targetKey) { $seenTargets[$targetKey] = $entry }
}

# 2. Scan User & All-Users Start Menu .lnk shortcuts
$shell = New-Object -ComObject WScript.Shell
$startMenuDirs = @(
    (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'),
    (Join-Path $env:ProgramData 'Microsoft\Windows\Start Menu\Programs')
)
foreach ($dir in $startMenuDirs) {
    if (-not (Test-Path $dir)) { continue }
    Get-ChildItem -Path $dir -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
        try {
            $lnk = $_
            $sc = $shell.CreateShortcut($lnk.FullName)
            $name = $lnk.BaseName.Trim()
            $targetPath = Clean-PathCandidate $sc.TargetPath
            if (Test-IsNoiseEntry $name $targetPath) { return }

            if ($targetPath -and (Test-Path -LiteralPath $targetPath)) {
                $ext = [System.IO.Path]::GetExtension($targetPath).ToLowerInvariant()
                if ($ext -ne '.exe' -and $ext -ne '.msc') { return }
                $exeName = [System.IO.Path]::GetFileName($targetPath)
                $exeStem = [System.IO.Path]::GetFileNameWithoutExtension($targetPath)
                $usage = Match-Usage '' $targetPath $exeName $lnk.FullName
                $aliases = @()
                if ($exeStem -and ($exeStem.ToLowerInvariant() -ne $name.ToLowerInvariant())) { $aliases += $exeStem.ToLowerInvariant() }
                $iconHint = Clean-PathCandidate $sc.IconLocation

                $entry = @{
                    id = 'app-' + (Get-ShaShort ("lnk:" + $targetPath + ":" + $name))
                    name = $name
                    kind = if ($targetPath -match '\\Windows\\System32\\') { 'system' } else { 'desktop' }
                    source = 'start-menu'
                    target = $lnk.FullName
                    launchType = 'shortcut'
                    arguments = $sc.Arguments
                    workingDirectory = $sc.WorkingDirectory
                    exePath = $targetPath
                    exeName = $exeName
                    appId = ''
                    iconHint = if ($iconHint -and (Test-Path -LiteralPath $iconHint)) { $iconHint } else { $targetPath }
                    aliases = $aliases
                    publisher = ''
                    installLocation = [System.IO.Path]::GetDirectoryName($targetPath)
                    launchCount = $usage.count
                    lastUsedAt = $usage.lastUsedAt
                    isStandaloneExe = $false
                }
                Add-OrMergeApp $entry
                $summary.startMenuCount++
            }
        } catch {}
    }
}

# 3. Scan Get-StartApps (Microsoft Store UWP + Win32 AUMIDs)
Get-StartApps | ForEach-Object {
    try {
        $name = if ($_.Name) { $_.Name.Trim() } else { '' }
        $appId = if ($_.AppID) { $_.AppID.Trim() } else { '' }
        if (-not $name -or -not $appId) { return }
        if ($appId -match '^Microsoft\.AutoGenerated\.') { return }

        $resolvedPath = Resolve-KnownFolderPath $appId
        if (Test-IsNoiseEntry $name ($resolvedPath + ' ' + $appId)) { return }

        # If AUMID resolves to a concrete path, verify it exists (filter dead entries)
        if ($resolvedPath) {
            if (-not (Test-Path -LiteralPath $resolvedPath)) { return }
            $ext = [System.IO.Path]::GetExtension($resolvedPath).ToLowerInvariant()
            if ($ext -ne '.exe' -and $ext -ne '.msc') { return }
        }

        $isStore = ($appId -match '!')
        $exePath = if ($resolvedPath -and $resolvedPath.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) { $resolvedPath } else { '' }
        $exeName = if ($exePath) { [System.IO.Path]::GetFileName($exePath) } else { '' }
        $usage = Match-Usage $appId $exePath $exeName ''
        $aliases = @()
        if ($exeName) { $aliases += ([System.IO.Path]::GetFileNameWithoutExtension($exeName)).ToLowerInvariant() }
        if ($appId -match '^Microsoft\.VisualStudioCode') { $aliases += 'code'; $aliases += 'vscode' }
        if ($appId -match 'WindowsTerminal') { $aliases += 'wt'; $aliases += 'terminal' }
        if ($appId -match 'WindowsCalculator') { $aliases += 'calc' }
        if ($appId -match 'WindowsNotepad') { $aliases += 'notepad' }
        if ($appId -match 'ScreenSketch') { $aliases += 'snippingtool'; $aliases += 'snip' }
        if ($appId -match 'Microsoft\.Windows\.Explorer') { $aliases += 'explorer' }

        $entry = @{
            id = 'app-' + (Get-ShaShort ("startapp:" + $appId))
            name = $name
            kind = if ($isStore) { 'store' } elseif ($resolvedPath -match '\\Windows\\System32\\') { 'system' } else { 'desktop' }
            source = 'start-apps'
            target = $appId
            launchType = 'aumid'
            arguments = ''
            workingDirectory = ''
            exePath = $exePath
            exeName = $exeName
            appId = $appId
            iconHint = ''
            aliases = $aliases
            publisher = ''
            installLocation = if ($exePath) { [System.IO.Path]::GetDirectoryName($exePath) } else { '' }
            launchCount = $usage.count
            lastUsedAt = $usage.lastUsedAt
            isStandaloneExe = $false
        }
        Add-OrMergeApp $entry
        $summary.storeCount++
    } catch {}
}

# 4. Registry App Paths (adds aliases like chrome, excel, msedge, and validates real executables)
$appPathsKeys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\*'
)
Get-ItemProperty $appPathsKeys -ErrorAction SilentlyContinue | ForEach-Object {
    try {
        $aliasExe = $_.PSChildName
        $rawTarget = $_.'(default)'
        $exePath = Clean-PathCandidate $rawTarget
        if (-not $exePath -or -not (Test-Path -LiteralPath $exePath)) { return }
        if (-not $exePath.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) { return }
        if (Test-IsNoiseEntry $aliasExe $exePath) { return }

        $exeName = [System.IO.Path]::GetFileName($exePath)
        $aliasStem = [System.IO.Path]::GetFileNameWithoutExtension($aliasExe).ToLowerInvariant()
        $exeStem = [System.IO.Path]::GetFileNameWithoutExtension($exeName)

        # Avoid raw obscure COM/internal binaries or duplicating an already-aliased app (e.g. SnippingTool vs Snipping Tool)
        $existingKey = $seenTargets[$exePath.ToLowerInvariant()]
        if (-not $existingKey) {
            $existingKey = $appsByName.Values | Where-Object { $_.aliases -contains $aliasStem } | Select-Object -First 1
        }
        if ($existingKey) {
            if (-not $existingKey.exePath) { $existingKey.exePath = $exePath; $existingKey.exeName = $exeName }
            if ($aliasStem -and ($existingKey.aliases -notcontains $aliasStem)) {
                $existingKey.aliases += $aliasStem
            }
            $summary.appPathsCount++
        } elseif ($aliasStem -notmatch '^(?:cmmgr32|fsquirt|iediag|licensemanager|mso|odr|pbrush)') {
            $usage = Match-Usage '' $exePath $exeName ''
            $entry = @{
                id = 'app-' + (Get-ShaShort ("apppath:" + $exePath))
                name = (Get-Culture).TextInfo.ToTitleCase($exeStem.Replace('_', ' '))
                kind = 'desktop'
                source = 'app-paths'
                target = $exePath
                launchType = 'exe'
                arguments = ''
                workingDirectory = [System.IO.Path]::GetDirectoryName($exePath)
                exePath = $exePath
                exeName = $exeName
                appId = ''
                iconHint = $exePath
                aliases = @($aliasStem)
                publisher = ''
                installLocation = [System.IO.Path]::GetDirectoryName($exePath)
                launchCount = $usage.count
                lastUsedAt = $usage.lastUsedAt
                isStandaloneExe = $false
            }
            Add-OrMergeApp $entry
            $summary.appPathsCount++
        }
    } catch {}
}

# 5. Registry Uninstall entries (enrich publisher/installLocation & discover Win32 apps missing Start Menu shortcuts)
$uninstKeys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
Get-ItemProperty $uninstKeys -ErrorAction SilentlyContinue | ForEach-Object {
    try {
        if ($_.SystemComponent -eq 1 -or $_.ParentKeyName) { return }
        $name = if ($_.DisplayName) { $_.DisplayName.Trim() } else { '' }
        if (-not $name) { return }
        if ($name -match '(?:Redistributable|Runtime|SDK|Driver|Update|Hotfix|Compatibility|Language Pack|Service|Connector|Package|Tools for )') { return }
        if (Test-IsNoiseEntry $name '') { return }

        $normName = Normalize-Name $name
        $publisher = if ($_.Publisher) { $_.Publisher.Trim() } else { '' }
        $loc = Clean-PathCandidate $_.InstallLocation
        $iconExe = Clean-PathCandidate $_.DisplayIcon

        if ($appsByName.ContainsKey($normName)) {
            $ex = $appsByName[$normName]
            if (-not $ex.publisher -and $publisher) { $ex.publisher = $publisher }
            if (-not $ex.installLocation -and $loc -and (Test-Path -LiteralPath $loc)) { $ex.installLocation = $loc }
            $summary.registryCount++
            return
        }

        $candidateExe = ''
        if ($iconExe -and $iconExe.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase) -and (Test-Path -LiteralPath $iconExe) -and -not (Test-IsNoiseEntry $name $iconExe)) {
            $candidateExe = $iconExe
        } elseif ($loc -and (Test-Path -LiteralPath $loc)) {
            $topExe = Get-ChildItem -Path $loc -Filter '*.exe' -File -ErrorAction SilentlyContinue | Where-Object {
                -not (Test-IsNoiseEntry $_.BaseName $_.FullName)
            } | Select-Object -First 1
            if ($topExe) { $candidateExe = $topExe.FullName }
        }

        if ($candidateExe) {
            $exeName = [System.IO.Path]::GetFileName($candidateExe)
            $exeStem = [System.IO.Path]::GetFileNameWithoutExtension($exeName).ToLowerInvariant()
            $usage = Match-Usage '' $candidateExe $exeName ''
            $entry = @{
                id = 'app-' + (Get-ShaShort ("reg:" + $candidateExe))
                name = $name
                kind = 'desktop'
                source = 'uninstall-registry'
                target = $candidateExe
                launchType = 'exe'
                arguments = ''
                workingDirectory = [System.IO.Path]::GetDirectoryName($candidateExe)
                exePath = $candidateExe
                exeName = $exeName
                appId = ''
                iconHint = $candidateExe
                aliases = @($exeStem)
                publisher = $publisher
                installLocation = if ($loc) { $loc } else { [System.IO.Path]::GetDirectoryName($candidateExe) }
                launchCount = $usage.count
                lastUsedAt = $usage.lastUsedAt
                isStandaloneExe = $false
            }
            Add-OrMergeApp $entry
            $summary.registryCount++
        }
    } catch {}
}

# 6. Controlled indexing of %LOCALAPPDATA%\Programs standalone executables (depth 1, validated, never raw C:\ scan)
$userProgramsDir = Join-Path $env:LOCALAPPDATA 'Programs'
if (Test-Path $userProgramsDir) {
    Get-ChildItem -Path $userProgramsDir -Directory -ErrorAction SilentlyContinue | ForEach-Object {
        $sub = $_.FullName
        Get-ChildItem -Path $sub -Filter '*.exe' -File -ErrorAction SilentlyContinue | ForEach-Object {
            $exePath = $_.FullName
            if ($seenTargets.ContainsKey($exePath.ToLowerInvariant())) { return }
            $exeName = $_.Name
            $stem = $_.BaseName
            if (Test-IsNoiseEntry $stem $exePath) { return }
            $usage = Match-Usage '' $exePath $exeName ''
            $entry = @{
                id = 'app-' + (Get-ShaShort ("exe:" + $exePath))
                name = $stem
                kind = 'executable'
                source = 'indexed-exe'
                target = $exePath
                launchType = 'exe'
                arguments = ''
                workingDirectory = $sub
                exePath = $exePath
                exeName = $exeName
                appId = ''
                iconHint = $exePath
                aliases = @($stem.ToLowerInvariant())
                publisher = ''
                installLocation = $sub
                launchCount = $usage.count
                lastUsedAt = $usage.lastUsedAt
                isStandaloneExe = $true
            }
            Add-OrMergeApp $entry
            $summary.indexedExeCount++
        }
    }
}

# 7. Extract & cache PNG icons cleanly (reuse cached icon PNG if already generated)
$finalApps = @($appsByName.Values | Sort-Object @{ Expression = { $_.name } })
foreach ($a in $finalApps) {
    $iconKey = Get-ShaShort $a.id
    $iconFile = Join-Path $iconsDir ($iconKey + '.png')
    if (-not (Test-Path -LiteralPath $iconFile)) {
        $extracted = $false
        if ($a.appId) {
            $extracted = [NativeAppIconExtractor]::ExtractShellItemPng(('shell:AppsFolder\' + $a.appId), $iconFile, 32)
        }
        if (-not $extracted -and $a.iconHint -and $a.iconHint.EndsWith('.exe', [StringComparison]::OrdinalIgnoreCase)) {
            $extracted = [NativeAppIconExtractor]::ExtractExePng($a.iconHint, $iconFile)
        }
        if (-not $extracted -and $a.exePath) {
            $extracted = [NativeAppIconExtractor]::ExtractExePng($a.exePath, $iconFile)
        }
        if (-not $extracted -and $a.launchType -eq 'shortcut' -and $a.target) {
            $extracted = [NativeAppIconExtractor]::ExtractShellItemPng($a.target, $iconFile, 32)
        }
    }
    if (Test-Path -LiteralPath $iconFile) {
        $iconBytes = [System.IO.File]::ReadAllBytes($iconFile)
        $a.iconDataUrl = 'data:image/png;base64,' + [Convert]::ToBase64String($iconBytes)
    } else {
        $a.iconDataUrl = ''
    }
    $a.Remove('iconHint') | Out-Null
}

$out = @{
    apps = $finalApps
    sourcesSummary = $summary
    generatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}
$out | ConvertTo-Json -Depth 6 -Compress
