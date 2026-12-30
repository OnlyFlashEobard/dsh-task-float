/**
 * Host-owned window preference persistence in a user-level location.
 *
 * Version 2 stores one `{x, y, collapsed}` entry per window key: `follow` for
 * the auto follow window and `pin:<sessionId>` for a session's dedicated
 * window. A version-1 file (one rectangle for the old single window) migrates
 * to the `follow` entry on read.
 * The same file carries `selected`: the session ids the user chose to show in
 * the single-window task list (list mode).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const PREFERENCES_VERSION = 2;
export const MAX_WINDOW_PREFERENCES = 48;
export const MAX_SELECTED_PREFERENCES = 32;

function cleanPrefs(value) {
  if (!value || typeof value !== 'object') return null;
  if (!Number.isFinite(value.x) || !Number.isFinite(value.y) || typeof value.collapsed !== 'boolean') return null;
  return { x: Math.trunc(value.x), y: Math.trunc(value.y), collapsed: value.collapsed };
}

export function createPreferenceStore(filePath) {
  let cache = null;
  let selected = [];
  let loaded = false;

  function load() {
    if (loaded) return;
    loaded = true;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      if (parsed && parsed.version === 2 && parsed.windows && typeof parsed.windows === 'object' && !Array.isArray(parsed.windows)) {
        const next = {};
        for (const [key, value] of Object.entries(parsed.windows)) {
          if (typeof key !== 'string' || key.length === 0 || key.length > 240) continue;
          const prefs = cleanPrefs(value);
          if (prefs) next[key] = prefs;
        }
        cache = next;
        selected = Array.isArray(parsed.selected)
          ? [...new Set(parsed.selected.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 200))]
            .slice(0, MAX_SELECTED_PREFERENCES)
          : [];
        return;
      }
      if (parsed && parsed.version === 1) {
        const prefs = cleanPrefs(parsed);
        cache = prefs ? { follow: prefs } : {};
        selected = [];
        return;
      }
    } catch {
      // Missing, unreadable or unrelated JSON reads as "no preferences yet".
    }
    cache = null;
  }

  function read(key = 'follow') {
    load();
    const value = cache ? cache[key] : undefined;
    return value ? { ...value } : null;
  }

  function list() {
    load();
    const copy = {};
    for (const [key, value] of Object.entries(cache || {})) copy[key] = { ...value };
    return copy;
  }

  function readSelected() {
    load();
    return [...selected];
  }

  function saveSelected(ids) {
    if (!Array.isArray(ids)) return false;
    const next = [];
    for (const id of ids) {
      if (typeof id !== 'string' || id.length === 0 || id.length > 200) continue;
      if (next.includes(id)) continue;
      next.push(id);
      if (next.length >= MAX_SELECTED_PREFERENCES) break;
    }
    load();
    selected = next;
    return writeCache();
  }

  function writeCache() {
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      const json = JSON.stringify({ version: PREFERENCES_VERSION, windows: cache || {}, selected });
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

  /**
   * `save(key, prefs)` for a window key. A legacy single-argument
   * `save(prefs)` writes the `follow` window, matching the old API.
   */
  function save(keyOrPrefs, maybePrefs) {
    let key = 'follow';
    let value;
    if (typeof keyOrPrefs === 'string') {
      key = keyOrPrefs;
      value = maybePrefs;
    } else {
      value = keyOrPrefs;
    }
    if (typeof key !== 'string' || key.length === 0 || key.length > 240) return false;
    const prefs = cleanPrefs(value);
    if (!prefs) return false;
    load();
    const next = { ...(cache || {}) };
    next[key] = prefs;
    const keys = Object.keys(next);
    if (keys.length > MAX_WINDOW_PREFERENCES) {
      for (const candidate of keys) {
        if (Object.keys(next).length <= MAX_WINDOW_PREFERENCES) break;
        if (candidate === key || candidate === 'follow') continue;
        delete next[candidate];
      }
    }
    cache = next;
    return writeCache();
  }

  function remove(key) {
    load();
    if (!cache || !(key in cache)) return false;
    const next = { ...cache };
    delete next[key];
    cache = next;
    return writeCache();
  }

  return { read, save, list, remove, readSelected, saveSelected };
}
