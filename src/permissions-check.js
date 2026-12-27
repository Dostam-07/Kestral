'use strict';
// "Check my permissions" diagnostics: tests each capability for real and gives
// the exact fix when it fails. Every check is dependency-injected so tests can
// cover pass/fail/fix text without touching real hardware.
const path = require('path');

const SAFE_TEST_APP = { win32: 'notepad', darwin: 'TextEdit', linux: 'gedit' };

function platformFix(platform, cap) {
  if (platform === 'darwin') {
    const map = {
      microphone: 'Open System Settings > Privacy & Security > Microphone and turn Kestrel on.',
      screenCapture: 'Open System Settings > Privacy & Security > Screen & System Audio Recording and turn Kestrel on. Quit and reopen Kestrel after granting.',
      windowListing: 'Open System Settings > Privacy & Security > Accessibility and turn Kestrel on.',
      appLaunch: 'Check that the app opens normally. If macOS blocked it, allow Kestrel in System Settings > Privacy & Security.',
      keyboard: 'Open System Settings > Privacy & Security > Accessibility and turn Kestrel on.',
      mouse: 'Open System Settings > Privacy & Security > Accessibility and turn Kestrel on.'
    };
    return map[cap] || 'Open System Settings > Privacy & Security and check Kestrel permissions.';
  }
  if (platform === 'linux') {
    const map = {
      microphone: 'Install arecord or pactl and check a microphone is connected (Settings > Sound).',
      screenCapture: 'Screen capture works on X11; on Wayland, screen recording may need the portal permission or an X11 session.',
      windowListing: 'Install wmctrl (X11). Wayland does not expose window titles to normal apps.',
      appLaunch: 'Install the app with a .desktop launcher, or install gtk-launch.',
      keyboard: 'Install xdotool and use an X11 session (Wayland blocks synthetic keyboard input).',
      mouse: 'Install xdotool and use an X11 session (Wayland blocks synthetic mouse input).'
    };
    return map[cap] || 'Check your display session (X11) and install xdotool/wmctrl.';
  }
  // Windows
  if (cap === 'microphone') return 'Plug in or enable a microphone, then open Settings > Privacy & security > Microphone and let desktop apps access it.';
  if (cap === 'screenCapture') return 'Update your graphics driver and make sure Kestrel is running in your desktop session.';
  if (cap === 'windowListing') return 'Install a normal desktop session and retry. Apps running as administrator cannot be controlled by a normal process [VERIFY]: run Kestrel as administrator or run the app normally.';
  if (cap === 'appLaunch') return 'Check the app is installed and in the Start Menu. Apps running as administrator cannot be controlled by a normal process [VERIFY].';
  if (cap === 'keyboard') return 'Make sure a window is not blocking input. Apps running as administrator cannot be controlled by a normal process [VERIFY]: run Kestrel as administrator or run the app normally.';
  if (cap === 'mouse') return 'Move the mouse once and retry. Apps running as administrator cannot be controlled by a normal process [VERIFY].';
  return 'Check Windows Settings > Privacy & security.';
}

function createPermissionsChecker({
  platform = process.platform,
  adapter = null,
  hands = null,
  systemPreferences = null,
  captureScreen = null,
  getCursorPos = null,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms))
} = {}) {
  const notes = [];
  if (platform === 'win32') {
    notes.push('Apps running as administrator cannot be controlled by a normal process [VERIFY]. Run Kestrel as administrator or run the app normally.');
  }
  if (platform === 'darwin') {
    notes.push('macOS needs Accessibility for window control/keyboard/mouse and Screen Recording for screen capture.');
  }

  function result(id, label, ok, detail, fix) {
    return { id, label, ok: !!ok, detail: String(detail || ''), fix: ok ? '' : (fix || platformFix(platform, id)) };
  }

  async function checkMicrophone() {
    try {
      if (platform === 'darwin' && systemPreferences) {
        const before = systemPreferences.getMediaAccessStatus ? systemPreferences.getMediaAccessStatus('microphone') : 'unknown';
        if (before === 'granted') return result('microphone', 'Microphone', true, 'Microphone permission is granted.');
        if (before === 'not-determined' && systemPreferences.askForMediaAccess) {
          const granted = await systemPreferences.askForMediaAccess('microphone');
          if (granted) return result('microphone', 'Microphone', true, 'Microphone permission granted.');
        }
        return result('microphone', 'Microphone', false, 'Microphone access status: ' + before + '.');
      }
      if (!adapter || typeof adapter.audioInputDevices !== 'function') return result('microphone', 'Microphone', false, 'Audio device query is unavailable.');
      const r = await adapter.audioInputDevices();
      const devices = Array.isArray(r && r.devices) ? r.devices.map(String) : [];
      const inputs = devices.filter((d) => /mic|microphone|input|capture|headset|voice|recording/i.test(d));
      if (r && r.ok && inputs.length) return result('microphone', 'Microphone', true, 'Found input device: ' + inputs[0].slice(0, 80) + '.');
      if (r && r.ok && devices.length && platform !== 'win32') return result('microphone', 'Microphone', true, 'Found audio device: ' + devices[0].slice(0, 80) + '.');
      return result('microphone', 'Microphone', false, (r && r.error) || 'No microphone input device was found.');
    } catch (e) {
      return result('microphone', 'Microphone', false, String((e && e.message) || e));
    }
  }

  async function checkScreenCapture() {
    try {
      if (platform === 'darwin' && systemPreferences && systemPreferences.getMediaAccessStatus) {
        const status = systemPreferences.getMediaAccessStatus('screen');
        if (status !== 'granted') return result('screenCapture', 'Screen capture', false, 'Screen Recording permission status: ' + status + '.');
      }
      if (typeof captureScreen !== 'function') return result('screenCapture', 'Screen capture', false, 'Screen capture test is unavailable.');
      const cap = await captureScreen();
      const ok = !!(cap && (cap.ok !== false) && (cap.hash || cap.bytes || cap.width || cap.file));
      return result('screenCapture', 'Screen capture', ok, ok ? 'Captured a test frame from your screen.' : 'Screen capture returned no image.');
    } catch (e) {
      return result('screenCapture', 'Screen capture', false, String((e && e.message) || e));
    }
  }

  async function checkWindowListing() {
    try {
      if (!adapter || typeof adapter.getWindows !== 'function') return result('windowListing', 'Window listing', false, 'Window listing is unavailable.');
      const r = await adapter.getWindows({ timeoutMs: 8000 });
      if (r && r.ok && (r.windows || []).length) {
        const fg = r.foreground && r.foreground.title ? (' Foreground: ' + String(r.foreground.title).slice(0, 60) + '.') : '';
        return result('windowListing', 'Window listing', true, 'Found ' + r.windows.length + ' open window(s).' + fg);
      }
      return result('windowListing', 'Window listing', false, (r && r.error) || 'No open windows were listed.');
    } catch (e) {
      return result('windowListing', 'Window listing', false, String((e && e.message) || e));
    }
  }

  async function checkAppLaunch() {
    const appName = SAFE_TEST_APP[platform] || 'calculator';
    try {
      if (!adapter || typeof adapter.openApp !== 'function') return result('appLaunch', 'App launch', false, 'App launching is unavailable.');
      await adapter.openApp(appName);
      let found = null;
      for (let i = 0; i < 12; i++) {
        await sleep(250);
        const w = await adapter.getWindows({ timeoutMs: 4000 }).catch(() => null);
        if (w && w.ok) {
          const low = appName.toLowerCase();
          found = (w.windows || []).find((win) => String([win.process, win.title].join(' ')).toLowerCase().includes(low));
          if (found) break;
        }
      }
      try { if (typeof adapter.closeApp === 'function') await adapter.closeApp(appName); } catch { /* best effort */ }
      if (found) return result('appLaunch', 'App launch', true, 'Launched ' + appName + ' and saw its window (' + String(found.title || found.process || '').slice(0, 60) + ').');
      return result('appLaunch', 'App launch', false, 'Launched ' + appName + ', but no window appeared.');
    } catch (e) {
      return result('appLaunch', 'App launch', false, String((e && e.message) || e));
    }
  }

  async function checkKeyboard() {
    const appName = SAFE_TEST_APP[platform] || 'notepad';
    const marker = 'kestrel' + String(Date.now()).slice(-4);
    try {
      if (!hands || typeof hands.execute !== 'function') return result('keyboard', 'Keyboard', false, 'Keyboard automation is unavailable.');
      if (adapter && typeof adapter.openApp === 'function') {
        try { await adapter.openApp(appName); } catch { /* continue */ }
        for (let i = 0; i < 10; i++) {
          await sleep(250);
          const w = await adapter.getWindows({ timeoutMs: 3000 }).catch(() => null);
          if (w && w.ok && (w.windows || []).some((win) => String([win.process, win.title].join(' ')).toLowerCase().includes(appName.toLowerCase()))) break;
        }
        await sleep(300);
      }
      const res = await hands.execute({ op: 'keys.text', text: marker });
      let verified = false;
      let detail = '';
      if (res && res.ok) {
        await sleep(200);
        if (adapter && typeof adapter.getFocusedControl === 'function') {
          const fc = await adapter.getFocusedControl().catch(() => null);
          if (fc && fc.ok && typeof fc.value === 'string' && fc.value.includes(marker.slice(0, 8))) { verified = true; detail = 'Typed and verified "' + marker + '" in the test app.'; }
        }
        if (!verified) detail = 'Keyboard input executed through the OS (text value not readable on this platform).';
      }
      try { if (adapter && typeof adapter.closeApp === 'function') await adapter.closeApp(appName); } catch { /* best effort */ }
      if (res && res.ok) return result('keyboard', 'Keyboard', true, detail);
      return result('keyboard', 'Keyboard', false, (res && (res.error || res.reason)) || 'Keyboard input was refused.');
    } catch (e) {
      return result('keyboard', 'Keyboard', false, String((e && e.message) || e));
    }
  }

  async function checkMouse() {
    try {
      if (!hands || typeof hands.execute !== 'function') return result('mouse', 'Mouse', false, 'Mouse automation is unavailable.');
      let before = null;
      if (typeof getCursorPos === 'function') {
        try { before = getCursorPos(); } catch { before = null; }
      }
      const tx = before ? Math.round(before.x + 40) : 200;
      const ty = before ? Math.round(before.y + 40) : 200;
      const res = await hands.execute({ op: 'mouse.move', x: tx, y: ty });
      if (!res || !res.ok) return result('mouse', 'Mouse', false, (res && (res.error || res.reason)) || 'Mouse move failed.');
      let moved = null;
      if (before && typeof getCursorPos === 'function') {
        await sleep(200);
        const after = getCursorPos();
        moved = after && (Math.abs(after.x - before.x) >= 8 || Math.abs(after.y - before.y) >= 8);
        // Move the pointer back to where it was.
        await hands.execute({ op: 'mouse.move', x: before.x, y: before.y });
      }
      if (moved === false) return result('mouse', 'Mouse', false, 'Mouse moved, but the cursor did not reach the target position.');
      return result('mouse', 'Mouse', true, moved ? 'Moved the mouse pointer and verified the new position.' : 'Mouse move executed through the OS.');
    } catch (e) {
      return result('mouse', 'Mouse', false, String((e && e.message) || e));
    }
  }

  async function run() {
    const results = [];
    for (const fn of [checkMicrophone, checkScreenCapture, checkWindowListing, checkAppLaunch, checkKeyboard, checkMouse]) {
      try { results.push(await fn()); }
      catch (e) { results.push({ id: 'unknown', label: 'Check', ok: false, detail: String((e && e.message) || e), fix: 'Retry the permissions check.' }); }
    }
    return {
      ok: results.every((r) => r.ok),
      platform,
      notes,
      results,
      checkedAt: new Date().toISOString()
    };
  }

  return { run, checkMicrophone, checkScreenCapture, checkWindowListing, checkAppLaunch, checkKeyboard, checkMouse, notes };
}

module.exports = { createPermissionsChecker };
