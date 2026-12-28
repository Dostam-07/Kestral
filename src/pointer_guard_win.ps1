# Lightweight Windows global pointer guard helper for Kestrel mouse-wiggle trigger.
# Streams one JSON line per tick: {"x":123,"y":456,"btn":false,"fs":false}
# Exits cleanly when stdin closes or the parent terminates it.
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class KestrelPointerGuard {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT { public int X; public int Y; }

  [DllImport("user32.dll")]
  public static extern bool GetCursorPos(out POINT lpPoint);

  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int vKey);

  [DllImport("shell32.dll")]
  public static extern int SHQueryUserNotificationState(out int pquns);

  public static bool AnyMouseButtonDown() {
    // VK_LBUTTON=0x01, VK_RBUTTON=0x02, VK_MBUTTON=0x04
    return ((GetAsyncKeyState(0x01) & 0x8000) != 0)
        || ((GetAsyncKeyState(0x02) & 0x8000) != 0)
        || ((GetAsyncKeyState(0x04) & 0x8000) != 0);
  }

  public static bool EscDown() {
    return (GetAsyncKeyState(0x1B) & 0x8000) != 0;
  }

  public static bool IsFullscreenBusy() {
    int state = 0;
    if (SHQueryUserNotificationState(out state) == 0) {
      // 2 = QUNS_BUSY (fullscreen), 3 = QUNS_RUNNING_D3D_FULL_SCREEN, 4 = QUNS_PRESENTATION_MODE
      if (state == 2 || state == 3 || state == 4) return true;
    }
    return false;
  }
}
"@

$ErrorActionPreference = 'SilentlyContinue'
$tick = 0
$fs = $false
while ($true) {
  $pt = New-Object KestrelPointerGuard+POINT
  [void][KestrelPointerGuard]::GetCursorPos([ref]$pt)
  $btn = [KestrelPointerGuard]::AnyMouseButtonDown()
  $esc = [KestrelPointerGuard]::EscDown()
  if (($tick % 8) -eq 0) {
    $fs = [KestrelPointerGuard]::IsFullscreenBusy()
  }
  $tick++
  [Console]::Out.WriteLine("{`"x`":$($pt.X),`"y`":$($pt.Y),`"btn`":$($btn.ToString().ToLower()),`"fs`":$($fs.ToString().ToLower()),`"esc`":$($esc.ToString().ToLower())}")
  [Console]::Out.Flush()
  Start-Sleep -Milliseconds 50
}
