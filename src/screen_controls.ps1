# Reads control names, types and screen-pixel bounds of a window (or the focused
# window) through Windows UI Automation. Prints one JSON object on stdout.
# Passwords are never read: only the Name property is used, and password fields
# are replaced by a placeholder. Independent code written for this project.
param([long]$Hwnd = 0, [int]$Max = 140)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class KestrelDpi { [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); }
"@
[void][KestrelDpi]::SetProcessDPIAware()
try {
  $root = $null
  if ($Hwnd -ne 0) {
    try { $root = [System.Windows.Automation.AutomationElement]::FromHandle([IntPtr]$Hwnd) } catch { $root = $null }
  }
  if ($root -eq $null) {
    $el = [System.Windows.Automation.AutomationElement]::FocusedElement
    $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
    $guard = 0
    while ($el -ne $null -and $guard -lt 40) {
      $p = $walker.GetParent($el)
      if ($p -eq $null -or $p -eq [System.Windows.Automation.AutomationElement]::RootElement) { break }
      if ($el.Current.ControlType -eq [System.Windows.Automation.ControlType]::Window) { break }
      $el = $p; $guard++
    }
    $root = $el
  }
  if ($root -eq $null) { $root = [System.Windows.Automation.AutomationElement]::FocusedElement }
  if ($root -eq $null) { '{"ok":false,"error":"no focused element"}'; exit 0 }
  $all = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
  $total = $all.Count
  $controls = New-Object System.Collections.ArrayList
  for ($i = 0; $i -lt $total -and $controls.Count -lt $Max; $i++) {
    try {
      $e = $all.Item($i)
      $c = $e.Current
      if ($c.IsOffscreen) { continue }
      $r = $c.BoundingRectangle
      if ($r.Width -le 0 -or $r.Height -le 0) { continue }
      $name = ''
      if ($c.IsPassword) { $name = '[password field]' } else { $name = [string]$c.Name }
      if ($name.Length -gt 100) { $name = $name.Substring(0, 100) }
      $type = ([string]$c.ControlType.ProgrammaticName).Replace('ControlType.', '')
      $runtimeId = ''
      if ($type -in @('Button','Hyperlink','MenuItem','CheckBox','RadioButton','TabItem','ListItem','Edit','ComboBox','TreeItem')) {
        try { $runtimeId = $e.GetRuntimeId() -join ',' } catch {}
      }
      [void]$controls.Add(@{
        runtimeId = $runtimeId;
        type = $type; name = $name; automationId = [string]$c.AutomationId; enabled = [bool]$c.IsEnabled; focused = [bool]$c.HasKeyboardFocus;
        x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height
      })
    } catch { }
  }
  $out = @{
    ok = $true; hwnd = $root.Current.NativeWindowHandle; title = [string]$root.Current.Name; process = [string]$root.Current.ClassName;
    totalFound = $total; truncated = ($total -gt $Max); controls = @($controls)
  }
  $out | ConvertTo-Json -Compress -Depth 6
} catch {
  @{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress -Depth 4
}
