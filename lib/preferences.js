/** Host-owned window preference persistence in a user-level location. */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export function createPreferenceStore(filePath) {
  let cache = null;
  let loaded = false;

  function read() {
    if (loaded) return cache ? { ...cache } : null;
    loaded = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && parsed.version === 1
        && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)
        && typeof parsed.collapsed === 'boolean') {
        cache = { x: Math.trunc(parsed.x), y: Math.trunc(parsed.y), collapsed: parsed.collapsed };
      }
    } catch {
      cache = null;
    }
    return cache ? { ...cache } : null;
  }

  function save(prefs) {
    if (!prefs || !Number.isFinite(prefs.x) || !Number.isFinite(prefs.y) || typeof prefs.collapsed !== 'boolean') return false;
    cache = { x: Math.trunc(prefs.x), y: Math.trunc(prefs.y), collapsed: prefs.collapsed };
    loaded = true;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const json = JSON.stringify({ version: 1, ...cache });
      const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
      fs.writeFileSync(tmp, json, 'utf8');
      try {
        fs.renameSync(tmp, filePath);
      } catch {
        try {
          fs.rmSync(filePath, { force: true });
          fs.renameSync(tmp, filePath);
        } catch {
          fs.writeFileSync(filePath, json, 'utf8');
          fs.rmSync(tmp, { force: true });
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  return { read, save };
}
