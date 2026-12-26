param([Parameter(Mandatory = $true)][ValidateSet('volume_up', 'volume_down', 'mute', 'lock', 'play_pause', 'snap_left', 'snap_right', 'maximize', 'minimize', 'new_tab', 'close_tab', 'next_tab', 'new_item')][string]$Action)
# Local system & window actions for Windows (no shell interpolation).
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinSysAction {
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool LockWorkStation();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  public static void Tap(byte vk) {
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
  }
  public static void Chord(byte mod, byte vk) {
    keybd_event(mod, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 0, UIntPtr.Zero);
    keybd_event(vk, 0, 2, UIntPtr.Zero);
    keybd_event(mod, 0, 2, UIntPtr.Zero);
  }
}
"@
switch ($Action) {
  'lock'       { if (-not [WinSysAction]::LockWorkStation()) { exit 1 } }
  'volume_up'  { [WinSysAction]::Tap(0xAF) }
  'volume_down'{ [WinSysAction]::Tap(0xAE) }
  'mute'       { [WinSysAction]::Tap(0xAD) }
  'play_pause' { [WinSysAction]::Tap(0xB3) }
  'maximize'   { [void][WinSysAction]::ShowWindow([WinSysAction]::GetForegroundWindow(), 3) }
  'minimize'   { [void][WinSysAction]::ShowWindow([WinSysAction]::GetForegroundWindow(), 6) }
  'snap_left'  { [WinSysAction]::Chord(0x5B, 0x25) } # Win+Left
  'snap_right' { [WinSysAction]::Chord(0x5B, 0x27) } # Win+Right
  'new_tab'    { [WinSysAction]::Chord(0x11, 0x54) } # Ctrl+T
  'close_tab'  { [WinSysAction]::Chord(0x11, 0x57) } # Ctrl+W
  'next_tab'   { [WinSysAction]::Chord(0x11, 0x09) } # Ctrl+Tab
  'new_item'   { [WinSysAction]::Chord(0x11, 0x4E) } # Ctrl+N
}
exit 0
