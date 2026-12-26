'use strict';
// Plug-in connector registry for Kestrel App Control.
// Any open app works out-of-the-box through OS Accessibility (Layer 2) and
// Screenshot + Vision + Mouse/Keyboard (Layer 3).
// Deeper Layer 1 (official API / plugin / scripting) support lives in separate
// connector modules under src/connectors/ without modifying core logic.

const path = require('path');
const fs = require('fs');

function createConnectorRegistry() {
  const connectors = new Map();

  function register(connector) {
    if (!connector || !connector.id) throw new Error('Connector must have an id.');
    connectors.set(connector.id, connector);
    return connector;
  }

  function get(id) {
    return connectors.get(id) || null;
  }

  function list() {
    return Array.from(connectors.values()).map((c) => ({
      id: c.id,
      name: c.name,
      order: c.order || 99,
      verifyNote: c.verifyNote || '',
      hasApiLayer: typeof c.available === 'function' && typeof c.execute === 'function',
      capabilities: Array.isArray(c.capabilities) ? c.capabilities.slice() : []
    })).sort((a, b) => a.order - b.order);
  }

  // Find best connector matching an active window/process/title context.
  function match(context = {}) {
    const title = String(context.title || '').toLowerCase();
    const proc = String(context.process || '').toLowerCase();
    const appHint = String(context.app || '').toLowerCase();
    for (const c of Array.from(connectors.values()).sort((a, b) => (a.order || 99) - (b.order || 99))) {
      if (typeof c.matches === 'function' && c.matches({ title, process: proc, app: appHint })) {
        return c;
      }
    }
    return null;
  }

  // Load all connector modules from a directory (skips registry.js).
  function loadDefaults(dir = __dirname) {
    const files = fs.readdirSync(dir)
      .filter((f) => f.endsWith('.js') && f !== 'registry.js')
      .sort();
    for (const f of files) {
      const mod = require(path.join(dir, f));
      if (mod && mod.connector && mod.connector.id) register(mod.connector);
    }
    return list();
  }

  return { register, get, list, match, loadDefaults };
}

module.exports = { createConnectorRegistry };
