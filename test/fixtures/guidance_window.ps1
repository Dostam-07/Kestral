# Test fixture: a real Windows Forms window with a known title and controls.
# Writes its window handle to $HwndFile, then stays open until the test kills
# this process. Used by unit and end-to-end tests of screen guidance.
param([Parameter(Mandatory = $true)][string]$HwndFile)
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NusFixtureFg {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
}
"@
$form = New-Object System.Windows.Forms.Form
$form.Text = 'Kestrel Guidance Fixture'
$form.Width = 520
$form.Height = 300
$form.StartPosition = 'Manual'
$form.Left = 60
$form.Top = 60
$form.TopMost = $true
$btn = New-Object System.Windows.Forms.Button
$btn.Text = 'Save Settings'
$btn.Left = 30
$btn.Top = 24
$btn.Width = 170
$btn.Height = 40
$tb = New-Object System.Windows.Forms.TextBox
$tb.Name = 'fixtureInput'
$tb.Text = 'draft note'
$tb.Left = 30
$tb.Top = 92
$tb.Width = 240
$form.Controls.Add($btn)
$form.Controls.Add($tb)
$form.Show()
$form.Activate()
[void][NusFixtureFg]::SetForegroundWindow($form.Handle)
[System.Windows.Forms.Application]::DoEvents()
[System.IO.File]::WriteAllText($HwndFile, $form.Handle.ToInt64().ToString())
while ($true) {
  [System.Windows.Forms.Application]::DoEvents()
  Start-Sleep -Milliseconds 40
}
