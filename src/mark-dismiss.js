'use strict';

// Keep the full-screen canvas click-through. A separate, non-activating
// 26 px button can take clicks only in empty space next to the target.
function dismissBounds(target, display, cursor, visible = false) {
  const { x, y, width, height } = target;
  const size = 26, gap = 4;
  const px = cursor.x - display.x, py = cursor.y - display.y;
  const left = Math.max(0, Math.min(display.width - size, x - 6));
  const top = Math.max(0, Math.min(display.height - size, y - 6));
  const spots = [[left, y - size - gap], [x - size - gap, top],
    [x + width + gap, top], [left, y + height + gap]];
  for (const [bx, by] of spots) {
    if (bx < 0 || by < 0 || bx + size > display.width || by + size > display.height) continue;
    const near = (u,v,w,h) => px >= u - 10 && px <= u + w + 10 && py >= v - 10 && py <= v + h + 10;
    if (!near(x,y,width,height) && !(visible && near(bx,by,size,size))) return null;
    return { x: display.x + bx, y: display.y + by, width: size, height: size };
  }
  return null;
}

function watchDismissButton(session, { screen, BrowserWindow, lockWindowNavigation, dismiss }) {
  const path = require('node:path');
  let button, ready = false;
  function tick() {
    const rect = dismissBounds(session.target, session.display.bounds, screen.getCursorScreenPoint(), button?.isVisible());
    if (!rect) {
      if (button?.isVisible()) button.hide();
      return;
    }
    if (!button) {
      button = new BrowserWindow({
        ...rect, show: false, frame: false, transparent: true, hasShadow: false,
        skipTaskbar: true, focusable: false, resizable: false, alwaysOnTop: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
      });
      button.setAlwaysOnTop(true, 'screen-saver');
      lockWindowNavigation(button);
      button.on('closed', () => {
        button = null;
        if (ready) dismiss();
      });
      button.once('ready-to-show', () => { ready = true; });
      button.loadFile(path.join(__dirname, '..', 'renderer', 'mark-close.html')).catch(() => dispose());
    }
    if (!ready) return;
    const last = button.getBounds();
    if (last.x !== rect.x || last.y !== rect.y) button.setBounds(rect);
    if (!button.isVisible()) button.showInactive();
  }
  const timer = setInterval(tick, 90);
  function dispose() {
    clearInterval(timer);
    ready = false;
    button?.destroy();
  }
  return dispose;
}

module.exports = { dismissBounds, watchDismissButton };
