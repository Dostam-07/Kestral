'use strict';
// Cross-platform opt-in autostart adapter.
// Windows/macOS: Electron app.setLoginItemSettings.
// Linux: XDG autostart .desktop entry in ~/.config/autostart/.
const fs = require('fs');
const os = require('os');
const path = require('path');

function linuxDesktopPath(appId, homeDir = os.homedir()) {
  const safe = String(appId || 'desktop-assistant').replace(/[^a-zA-Z0-9._-]/g, '');
  return path.join(homeDir, '.config', 'autostart', safe + '.desktop');
}

function createAutostart({
  platform = process.platform,
  appId = 'kestrel-assistant',
  appName = 'Kestrel',
  execPath = process.execPath,
  electronApp = null,
  homeDir = os.homedir(),
  fsImpl = fs
} = {}) {
  function get() {
    if (platform === 'linux') {
      return fsImpl.existsSync(linuxDesktopPath(appId, homeDir));
    }
    if (electronApp && typeof electronApp.getLoginItemSettings === 'function') {
      return !!electronApp.getLoginItemSettings().openAtLogin;
    }
    return false;
  }

  function set(enabled) {
    const on = !!enabled;
    if (platform === 'linux') {
      const file = linuxDesktopPath(appId, homeDir);
      if (!on) {
        if (fsImpl.existsSync(file)) fsImpl.unlinkSync(file);
        return { ok: true, enabled: false, file };
      }
      fsImpl.mkdirSync(path.dirname(file), { recursive: true });
      const content = [
        '[Desktop Entry]',
        'Type=Application',
        'Name=' + appName,
        'Exec=' + JSON.stringify(execPath),
        'X-GNOME-Autostart-enabled=true',
        'Hidden=false'
      ].join('\n') + '\n';
      fsImpl.writeFileSync(file, content, 'utf8');
      return { ok: true, enabled: true, file };
    }
    if (electronApp && typeof electronApp.setLoginItemSettings === 'function') {
      electronApp.setLoginItemSettings({ openAtLogin: on });
      return { ok: true, enabled: on };
    }
    return { ok: false, error: 'Autostart requires desktop app integration on ' + platform };
  }

  return { get, set };
}

module.exports = { createAutostart, linuxDesktopPath };
