param(
    [Parameter(Mandatory = $true)]
    [ValidateSet('list', 'close')]
    [string]$Mode,

    [string]$ExcludePidsCsv = '',
    [string]$TargetPidsCsv = ''
)

$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public class WindowInfoItem {
    public IntPtr Hwnd;
    public int Pid;
    public string Title;
    public string ClassName;
}

public static class SafeWindowManager {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    private const int GWL_EXSTYLE = -20;
    private const long WS_EX_TOOLWINDOW = 0x00000080L;
    private const long WS_EX_NOACTIVATE = 0x08000000L;
    private const int DWMWA_CLOAKED = 14;
    private const uint WM_CLOSE = 0x0010;
    private const uint GA_ROOT = 2;

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern IntPtr GetShellWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out int lpdwProcessId);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")]
    private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")]
    private static extern int GetWindowLong32(IntPtr hWnd, int nIndex);

    private static long GetExStyle(IntPtr hWnd) {
        if (IntPtr.Size == 8) return GetWindowLongPtr64(hWnd, GWL_EXSTYLE).ToInt64();
        return GetWindowLong32(hWnd, GWL_EXSTYLE);
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hWnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool IsWindow(IntPtr hWnd);

    public static List<WindowInfoItem> EnumerateUserWindows() {
        List<WindowInfoItem> list = new List<WindowInfoItem>();
        IntPtr shellWin = GetShellWindow();

        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam) {
            if (hWnd == IntPtr.Zero || hWnd == shellWin) return true;
            if (!IsWindowVisible(hWnd)) return true;
            if (GetAncestor(hWnd, GA_ROOT) != hWnd) return true;

            int len = GetWindowTextLength(hWnd);
            if (len <= 0) return true;

            long exStyle = GetExStyle(hWnd);
            if ((exStyle & WS_EX_TOOLWINDOW) != 0) return true;
            if ((exStyle & WS_EX_NOACTIVATE) != 0) return true;

            int cloaked = 0;
            if (DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0) {
                return true;
            }

            StringBuilder sbTitle = new StringBuilder(len + 1);
            GetWindowText(hWnd, sbTitle, sbTitle.Capacity);
            string title = sbTitle.ToString().Trim();
            if (string.IsNullOrEmpty(title)) return true;

            StringBuilder sbCls = new StringBuilder(128);
            GetClassName(hWnd, sbCls, sbCls.Capacity);
            string cls = sbCls.ToString();
            // Skip core desktop & IME/shell system classes
            if (cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd" || cls == "Progman" || cls == "WorkerW" || cls == "Windows.UI.Core.CoreWindow") {
                return true;
            }

            int pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid <= 4) return true;

            WindowInfoItem item = new WindowInfoItem();
            item.Hwnd = hWnd;
            item.Pid = pid;
            item.Title = title;
            item.ClassName = cls;
            list.Add(item);
            return true;
        }, IntPtr.Zero);

        return list;
    }

    public static bool SendGracefulClose(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero || !IsWindow(hWnd)) return false;
        return PostMessage(hWnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
    }

    public static bool IsWindowStillOpen(IntPtr hWnd) {
        return hWnd != IntPtr.Zero && IsWindow(hWnd) && IsWindowVisible(hWnd);
    }
}
'@

$protectedNames = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)
@(
    'explorer',
    'shellexperiencehost',
    'startmenuexperiencehost',
    'searchhost',
    'searchapp',
    'textinputhost',
    'lockapp',
    'sihost',
    'ctfmon',
    'taskhostw',
    'runtimebroker',
    'dllhost',
    'dwm',
    'csrss',
    'wininit',
    'winlogon',
    'services',
    'lsass',
    'smss',
    'svchost',
    'conhost',
    'fontdrvhost',
    'audiodg',
    'spoolsv',
    'widgetservice',
    'widgets',
    'securityhealthsystray',
    'is-delulu',
    'systemsettings',
    'taskmgr'
) | ForEach-Object { [void]$protectedNames.Add($_) }

$excludeSet = [System.Collections.Generic.HashSet[int]]::new()
$excludeSet.Add([System.Diagnostics.Process]::GetCurrentProcess().Id) | Out-Null
if ($ExcludePidsCsv) {
    foreach ($tok in $ExcludePidsCsv.Split(',')) {
        $parsed = 0
        if ([int]::TryParse($tok.Trim(), [ref]$parsed) -and $parsed -gt 0) {
            [void]$excludeSet.Add($parsed)
        }
    }
}

$targetSet = $null
if ($TargetPidsCsv) {
    $targetSet = [System.Collections.Generic.HashSet[int]]::new()
    foreach ($tok in $TargetPidsCsv.Split(',')) {
        $parsed = 0
        if ([int]::TryParse($tok.Trim(), [ref]$parsed) -and $parsed -gt 0) {
            [void]$targetSet.Add($parsed)
        }
    }
}

$currentSessionId = [System.Diagnostics.Process]::GetCurrentProcess().SessionId

function Get-EligibleWindows {
    $rawWindows = [SafeWindowManager]::EnumerateUserWindows()
    $byPid = @{}

    foreach ($w in $rawWindows) {
        if ($excludeSet.Contains($w.Pid)) { continue }
        if ($null -ne $targetSet -and -not $targetSet.Contains($w.Pid)) { continue }

        $proc = $null
        try {
            $proc = [System.Diagnostics.Process]::GetProcessById($w.Pid)
        } catch {
            continue
        }
        if ($null -eq $proc -or $proc.SessionId -ne $currentSessionId) { continue }

        $pname = $proc.ProcessName
        if ($protectedNames.Contains($pname)) { continue }

        # Skip system-owned Windows core services running from System32 unless ordinary desktop apps like Notepad/Paint/SnippingTool/CMD/PowerShell
        $exePath = ''
        try { $exePath = $proc.MainModule.FileName } catch {}

        # Skip any Electron instance hosting is-delulu itself
        if ($w.Title -match '^is-delulu') { continue }

        if (-not $byPid.ContainsKey($w.Pid)) {
            $byPid[$w.Pid] = @{
                pid = $w.Pid
                processName = $pname
                title = $w.Title
                exePath = $exePath
                hwnds = [System.Collections.Generic.List[IntPtr]]::new()
            }
        }
        $byPid[$w.Pid].hwnds.Add($w.Hwnd)
    }
    return $byPid
}

$eligible = Get-EligibleWindows

if ($Mode -eq 'list') {
    $out = @()
    foreach ($entry in $eligible.Values) {
        $out += @{
            pid = $entry.pid
            processName = $entry.processName
            title = $entry.title
            exePath = $entry.exePath
            hwndCount = $entry.hwnds.Count
        }
    }
    $out = @($out | Sort-Object { $_.title })
    @{ windows = $out } | ConvertTo-Json -Depth 4 -Compress
    exit 0
}

# Mode: close -> send WM_CLOSE gracefully to each window (allowing unsaved-work dialogs to stay open cleanly)
if ($eligible.Count -eq 0) {
    @{
        requestedCount = 0
        closedCount = 0
        remainingCount = 0
        closed = @()
        remainedOpen = @()
    } | ConvertTo-Json -Depth 4 -Compress
    exit 0
}

$entries = @($eligible.Values)
foreach ($entry in $entries) {
    foreach ($hwnd in $entry.hwnds) {
        [void][SafeWindowManager]::SendGracefulClose($hwnd)
    }
}

# Poll gently up to ~2.4s to check which windows closed vs remained open (e.g., Save changes prompt)
$deadline = [DateTime]::UtcNow.AddMilliseconds(2400)
while ([DateTime]::UtcNow -lt $deadline) {
    $anyPending = $false
    foreach ($entry in $entries) {
        $stillVisible = $false
        foreach ($hwnd in $entry.hwnds) {
            if ([SafeWindowManager]::IsWindowStillOpen($hwnd)) {
                $stillVisible = $true
                break
            }
        }
        if ($stillVisible) {
            $anyPending = $true
            break
        }
    }
    if (-not $anyPending) { break }
    Start-Sleep -Milliseconds 200
}

$closedList = @()
$remainingList = @()

foreach ($entry in $entries) {
    $stillVisible = $false
    foreach ($hwnd in $entry.hwnds) {
        if ([SafeWindowManager]::IsWindowStillOpen($hwnd)) {
            $stillVisible = $true
            break
        }
    }
    $summaryItem = @{
        pid = $entry.pid
        processName = $entry.processName
        title = $entry.title
    }
    if ($stillVisible) {
        $remainingList += $summaryItem
    } else {
        $closedList += $summaryItem
    }
}

@{
    requestedCount = $entries.Count
    closedCount = $closedList.Count
    remainingCount = $remainingList.Count
    closed = $closedList
    remainedOpen = $remainingList
} | ConvertTo-Json -Depth 4 -Compress
