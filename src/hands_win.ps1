# Cross-action Windows mouse/keyboard executor.
# Reads ONE JSON operation object from stdin (never shell string interpolation).
# Prints ONE JSON result object: { ok: true, op } or { ok: false, refused/error }.
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [System.Text.Encoding]::UTF8
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$raw = [Console]::In.ReadToEnd()
if (-not $raw) { '{"ok":false,"error":"empty op"}'; exit 1 }
$op = $raw | ConvertFrom-Json

Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WinHands {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, int dx, int dy, int dwData, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
  [DllImport("user32.dll")] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public InputUnion U; }
  [StructLayout(LayoutKind.Explicit)] public struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT {
    public int dx, dy; public uint mouseData, dwFlags, time; public UIntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT {
    public ushort wVk, wScan; public uint dwFlags, time; public UIntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int x, y; }
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT point);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT point);
  public static void CheckPoint(int x, int y, long expected, bool checkCursor) {
    POINT point = new POINT { x = x, y = y };
    if (expected != 0 && (GetForegroundWindow().ToInt64() != expected ||
        GetAncestor(WindowFromPoint(point), 2).ToInt64() != expected))
      throw new InvalidOperationException("Target is covered or no longer in front. No click sent.");
    POINT cursor;
    if (checkCursor && (!GetCursorPos(out cursor) || cursor.x != x || cursor.y != y))
      throw new InvalidOperationException("Pointer moved. Click cancelled.");
  }
  public static void Click(uint down, uint up) {
    INPUT[] inputs = new INPUT[2];
    inputs[0].U.mi.dwFlags = down;
    inputs[1].U.mi.dwFlags = up;
    if (SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT))) != 2)
      throw new InvalidOperationException("Windows did not accept both mouse events.");
  }

  public const uint INPUT_KEYBOARD = 1;
  public const uint KEYEVENTF_EXTENDEDKEY = 0x0001;
  public const uint KEYEVENTF_KEYUP = 0x0002;
  public const uint KEYEVENTF_UNICODE = 0x0004;

  public static void TypeUnicodeText(string text) {
    if (string.IsNullOrEmpty(text)) return;
    int sz = Marshal.SizeOf(typeof(INPUT));
    foreach (char ch in text) {
      if (ch == '\r') continue;
      if (ch == '\n') {
        keybd_event(0x0D, 0, 0, UIntPtr.Zero);
        keybd_event(0x0D, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
      } else if (ch == '\t') {
        keybd_event(0x09, 0, 0, UIntPtr.Zero);
        keybd_event(0x09, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
      } else {
        INPUT[] inputs = new INPUT[2];
        inputs[0].type = INPUT_KEYBOARD;
        inputs[0].U.ki.wVk = 0;
        inputs[0].U.ki.wScan = ch;
        inputs[0].U.ki.dwFlags = KEYEVENTF_UNICODE;
        inputs[1].type = INPUT_KEYBOARD;
        inputs[1].U.ki.wVk = 0;
        inputs[1].U.ki.wScan = ch;
        inputs[1].U.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        uint sent = SendInput(2, inputs, sz);
        if (sent == 0) throw new InvalidOperationException("SendInput blocked (target window may be elevated)");
      }
    }
  }
}
"@
[void][WinHands]::SetProcessDPIAware()

function Escape-SendKeys([string]$s) {
  $out = New-Object System.Text.StringBuilder
  foreach ($ch in $s.ToCharArray()) {
    switch ($ch) {
      '+' { [void]$out.Append('{+}') }
      '^' { [void]$out.Append('{^}') }
      '%' { [void]$out.Append('{%}') }
      '~' { [void]$out.Append('{~}') }
      '(' { [void]$out.Append('{(}') }
      ')' { [void]$out.Append('{)}') }
      '{' { [void]$out.Append('{{}') }
      '}' { [void]$out.Append('{}}') }
      '[' { [void]$out.Append('{[}') }
      ']' { [void]$out.Append('{]}') }
      "`r" { }
      "`n" { [void]$out.Append('{ENTER}') }
      "`t" { [void]$out.Append('{TAB}') }
      default { [void]$out.Append($ch) }
    }
  }
  return $out.ToString()
}

function KeyCode([string]$name) {
  $map = @{
    ctrl=0x11; control=0x11; alt=0x12; shift=0x10; win=0x5B; meta=0x5B; cmd=0x5B;
    enter=0x0D; return=0x0D; tab=0x09; esc=0x1B; escape=0x1B; space=0x20;
    backspace=0x08; delete=0x2E; del=0x2E; insert=0x2D; home=0x24; end=0x23;
    pgup=0x21; pageup=0x21; pgdn=0x22; pagedown=0x22;
    left=0x25; up=0x26; right=0x27; down=0x28; playpause=0xB3;
    comma=0xBC; period=0xBE; dot=0xBE; slash=0xBF; minus=0xBD; plus=0xBB; equal=0xBB; equals=0xBB;
    backtick=0xC0; tilde=0xC0; semicolon=0xBA; quote=0xDE;
    f1=0x70; f2=0x71; f3=0x72; f4=0x73; f5=0x74; f6=0x75;
    f7=0x76; f8=0x77; f9=0x78; f10=0x79; f11=0x7A; f12=0x7B
  }
  $k = $name.ToLowerInvariant()
  if ($map.ContainsKey($k)) { return [byte]$map[$k] }
  if ($k.Length -eq 1) {
    $c = [int][char]$k.ToUpperInvariant()
    if (($c -ge 0x30 -and $c -le 0x39) -or ($c -ge 0x41 -and $c -le 0x5A)) { return [byte]$c }
  }
  return [byte]0
}

function IsExtendedVk([byte]$vk) {
  return $vk -in @(0x21, 0x22, 0x23, 0x24, 0x25, 0x26, 0x27, 0x28, 0x2D, 0x2E, 0x5B, 0x5C, 0xB3)
}

try {
  if ($op.expectedField) {
    Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes
    $focus = [System.Windows.Automation.AutomationElement]::FocusedElement
    if (!$focus -or $focus.Current.IsPassword -or ($focus.GetRuntimeId() -join ',') -ne $op.expectedField) {
      throw 'The approved field changed. Nothing sent.'
    }
  }
  if ($op.expectedHwnd -and [WinHands]::GetForegroundWindow().ToInt64() -ne [long]$op.expectedHwnd) {
    throw "The target window changed before input."
  }
  switch ([string]$op.op) {
    'mouse.move' {
      if (-not [WinHands]::SetCursorPos([int]$op.x, [int]$op.y)) { throw "SetCursorPos failed (target may be elevated or off-screen)" }
    }
    'mouse.click' {
      [WinHands]::CheckPoint($op.x,$op.y,$op.expectedHwnd,$false)
      if ($op.expectedLabel) {
        Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase
        $point = New-Object System.Windows.Point([double]$op.x,[double]$op.y)
        $el = [System.Windows.Automation.AutomationElement]::FromPoint($point)
        $found = $false
        for ($i=0; $i -lt 5 -and $null -ne $el; $i++) {
          $c = $el.Current
          if ($c.IsPassword -or -not $c.IsEnabled) { throw 'Protected or disabled control.' }
          if ($c.Name -ceq $op.expectedLabel -and
              (-not $op.invokeId -or (($el.GetRuntimeId() -join ',') -eq $op.invokeId))) {
            $found = $true
            break
          }
          $el = [System.Windows.Automation.TreeWalker]::ControlViewWalker.GetParent($el)
        }
        if (-not $found) { throw 'The target label changed. Please name the control again.' }
        if ($op.invokeId) {
          $type = $c.ControlType.ProgrammaticName.Replace('ControlType.', '')
          if ($c.IsOffscreen -or $type -ne $op.invokeType) { throw 'The control changed.' }
          $uia = switch ($type) {
            { $_ -in 'Button','Hyperlink','MenuItem' } { [System.Windows.Automation.InvokePattern]::Pattern }
            'CheckBox' { [System.Windows.Automation.TogglePattern]::Pattern }
            { $_ -in 'RadioButton','TabItem','ListItem','TreeItem' } { [System.Windows.Automation.SelectionItemPattern]::Pattern }
            'ComboBox' { [System.Windows.Automation.ExpandCollapsePattern]::Pattern }
          }
          $pattern = $null
          if (($type -eq 'Edit' -and $c.IsKeyboardFocusable) -or
              ($uia -and $el.TryGetCurrentPattern($uia, [ref]$pattern))) {
            # Never retry an attempted accessibility action as a physical click.
            [WinHands]::CheckPoint($op.x,$op.y,$op.expectedHwnd,$false)
            switch ($type) {
              'Edit' { $el.SetFocus() }
              'CheckBox' { $pattern.Toggle() }
              'ComboBox' {
                if ($pattern.Current.ExpandCollapseState -eq 'Expanded') { $pattern.Collapse() }
                else { $pattern.Expand() }
              }
              { $_ -in 'RadioButton','TabItem','ListItem','TreeItem' } { $pattern.Select() }
              default { $pattern.Invoke() }
            }
            @{ ok = $true; op = 'mouse.click'; method = 'invoke' } | ConvertTo-Json -Compress
            exit 0
          }
        }
      }
      if ($op.independent) { throw 'This control does not support the independent cursor. No click sent.' }
      if (-not [WinHands]::SetCursorPos([int]$op.x, [int]$op.y)) { throw "SetCursorPos failed (target may be elevated or off-screen)" }
      Start-Sleep -Milliseconds 25
      $btn = if ($op.button) { [string]$op.button } else { 'left' }
      $down = if ($btn -eq 'right') { 0x0008 } elseif ($btn -eq 'middle') { 0x0020 } else { 0x0002 }
      $up   = if ($btn -eq 'right') { 0x0010 } elseif ($btn -eq 'middle') { 0x0040 } else { 0x0004 }
      $count = if ($op.double) { 2 } else { 1 }
      for ($i = 0; $i -lt $count; $i++) {
        [WinHands]::CheckPoint($op.x,$op.y,$op.expectedHwnd,$true)
        [WinHands]::Click($down,$up)
        if ($count -gt 1 -and $i -eq 0) { Start-Sleep -Milliseconds 60 }
      }
    }
    'mouse.scroll' {
      if ($null -ne $op.x -and $null -ne $op.y) { [void][WinHands]::SetCursorPos([int]$op.x, [int]$op.y) }
      $delta = [int]$op.deltaY
      [WinHands]::mouse_event(0x0800, 0, 0, $delta, [UIntPtr]::Zero)
    }
    'mouse.drag' {
      if (-not [WinHands]::SetCursorPos([int]$op.fromX, [int]$op.fromY)) { throw "SetCursorPos failed (target may be elevated or off-screen)" }
      Start-Sleep -Milliseconds 30
      [WinHands]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
      Start-Sleep -Milliseconds 40
      $steps = 10
      for ($i = 1; $i -le $steps; $i++) {
        $nx = [int]($op.fromX + ($op.toX - $op.fromX) * ($i / $steps))
        $ny = [int]($op.fromY + ($op.toY - $op.fromY) * ($i / $steps))
        [void][WinHands]::SetCursorPos($nx, $ny)
        Start-Sleep -Milliseconds 15
      }
      [WinHands]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    }
    'keys.text' {
      [WinHands]::TypeUnicodeText([string]$op.text)
    }
    'keys.slow' {
      $delay = if ($op.delayMs) { [Math]::Max(5, [Math]::Min(120, [int]$op.delayMs)) } else { 18 }
      foreach ($ch in ([string]$op.text).ToCharArray()) {
        [WinHands]::TypeUnicodeText([string]$ch)
        Start-Sleep -Milliseconds $delay
      }
    }
    'keys.press' {
      $vk = KeyCode ([string]$op.key)
      if ($vk -eq 0) { throw "unsupported key: $($op.key)" }
      $ext = if (IsExtendedVk $vk) { [uint32]1 } else { [uint32]0 }
      [WinHands]::keybd_event($vk, 0, $ext, [UIntPtr]::Zero)
      [WinHands]::keybd_event($vk, 0, ($ext -bor 2), [UIntPtr]::Zero)
    }
    'keys.chord' {
      $keys = @($op.keys)
      $codes = @()
      foreach ($k in $keys) {
        $vk = KeyCode ([string]$k)
        if ($vk -eq 0) { throw "unsupported chord key: $k" }
        $codes += $vk
      }
      foreach ($vk in $codes) {
        $ext = if (IsExtendedVk $vk) { [uint32]1 } else { [uint32]0 }
        [WinHands]::keybd_event($vk, 0, $ext, [UIntPtr]::Zero)
      }
      Start-Sleep -Milliseconds 20
      for ($i = $codes.Count - 1; $i -ge 0; $i--) {
        $vk = $codes[$i]
        $ext = if (IsExtendedVk $vk) { [uint32]1 } else { [uint32]0 }
        [WinHands]::keybd_event($vk, 0, ($ext -bor 2), [UIntPtr]::Zero)
      }
    }
    'keys.copy' {
      [System.Windows.Forms.Clipboard]::SetText([string]$op.text)
    }
    'win.focus' {
      $h = [IntPtr]([long]$op.hwnd)
      if ([WinHands]::IsIconic($h)) { [void][WinHands]::ShowWindow($h, 9) }
      if (-not [WinHands]::SetForegroundWindow($h)) { throw "could not focus window" }
    }
    default {
      @{ ok = $false; refused = $true; error = "unknown op: $($op.op)" } | ConvertTo-Json -Compress
      exit 1
    }
  }
  @{ ok = $true; op = [string]$op.op } | ConvertTo-Json -Compress
} catch {
  @{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress
  exit 1
}
