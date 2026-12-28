param([ValidateSet("left","right")]$Side,[string]$Name,[string]$Caption)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class KestrelLayout {
 [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h,IntPtr after,int x,int y,int w,int height,uint flags);
 [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
 [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
 [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h,out uint id);
}
"@
$targets=@(Get-Process | Where-Object { $_.ProcessName -eq $Name -and $_.MainWindowHandle -ne 0 -and (!$Caption -or $_.MainWindowTitle -ceq $Caption) })
if ($targets.Count -ne 1) {throw 'Choose exactly one app window.'}
$target=$targets[0]
$handle=$target.MainWindowHandle
if ([KestrelLayout]::IsIconic($handle) -or [KestrelLayout]::IsZoomed($handle)) {throw 'Restore the window first.'}
$area=[System.Windows.Forms.Screen]::FromHandle($handle).WorkingArea
$width=[int]($area.Width/2)
$x=if($Side -eq 'left'){$area.X}else{$area.Right-$width}
$owner=[uint32]0
[void][KestrelLayout]::GetWindowThreadProcessId($handle,[ref]$owner)
if($owner -ne $target.Id -or ($Caption -and $target.MainWindowTitle -cne $Caption)) {throw 'Window changed.'}
if(![KestrelLayout]::SetWindowPos($handle,[IntPtr]::Zero,$x,$area.Y,$width,$area.Height,20)){throw 'Layout failed.'}
