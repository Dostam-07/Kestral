# Lists visible top-level windows with their screen-pixel bounds (Windows only).
# Prints one JSON object on stdout. Independent code written for this project.
param()
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class KestrelWinEnum {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern int GetWindowTextLength(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
"@
[void][KestrelWinEnum]::SetProcessDPIAware()
$fg = [KestrelWinEnum]::GetForegroundWindow()
$procMap = @{}
try { Get-Process | ForEach-Object { $procMap[[int]$_.Id] = [string]$_.ProcessName } } catch { }
$list = New-Object System.Collections.ArrayList
$cb = [KestrelWinEnum+EnumProc]{
  param($h, $l)
  try {
    if (-not [KestrelWinEnum]::IsWindowVisible($h)) { return $true }
    $len = [KestrelWinEnum]::GetWindowTextLength($h)
    if ($len -le 0) { return $true }
    $sb = New-Object System.Text.StringBuilder ($len + 2)
    [void][KestrelWinEnum]::GetWindowText($h, $sb, $sb.Capacity)
    $r = New-Object KestrelWinEnum+RECT
    if (-not [KestrelWinEnum]::GetWindowRect($h, [ref]$r)) { return $true }
    $w = $r.Right - $r.Left
    $hh = $r.Bottom - $r.Top
    if ($w -lt 40 -or $hh -lt 30) { return $true }
    $procId = [uint32]0
    [void][KestrelWinEnum]::GetWindowThreadProcessId($h, [ref]$procId)
    $proc = [string]$procMap[[int]$procId]
    [void]$list.Add(@{ hwnd = $h.ToInt64(); title = $sb.ToString(); process = $proc; x = $r.Left; y = $r.Top; width = $w; height = $hh; foreground = ($h -eq $fg) })
  } catch { }
  return $true
}
[void][KestrelWinEnum]::EnumWindows($cb, [IntPtr]::Zero)
$fgItem = $null
$others = New-Object System.Collections.ArrayList
foreach ($w in $list) { if ($w.foreground) { $fgItem = $w } else { [void]$others.Add($w) } }
# Foreground first, then larger windows first; capped at 40 entries.
$ordered = New-Object System.Collections.ArrayList
if ($fgItem) { [void]$ordered.Add($fgItem) }
foreach ($w in ($others | Sort-Object -Property @{ Expression = { $_.width * $_.height }; Descending = $true } | Select-Object -First 39)) { [void]$ordered.Add($w) }
$out = @{ ok = $true; foreground = $fgItem; windows = @($ordered) }
$out | ConvertTo-Json -Compress -Depth 6
