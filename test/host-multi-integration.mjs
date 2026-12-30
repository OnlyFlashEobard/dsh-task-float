/**
 * Host-level integration for the multi-window fleet: runs the real Host plugin
 * against a fake Cordis context and the real native helpers. Verifies the HTTP
 * actions (status / launch / arrange), one pinned window per session, cleanup
 * when an agent is disposed, and that disposal stops every helper process.
 *
 * Run: node test/host-multi-integration.mjs
 * Uses a temporary preferences file and never touches the user's prefs.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { apply } from '../index.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const helperPath = process.env.TASK_FLOAT_HELPER
  ? path.resolve(process.env.TASK_FLOAT_HELPER)
  : path.resolve(HERE, '..', 'native', 'TaskFloatOverlay.exe');
const tempDir = path.join(HERE, '.tmp-host-integration');
fs.rmSync(tempDir, { recursive: true, force: true });
fs.mkdirSync(tempDir, { recursive: true });
const preferencesPath = path.join(tempDir, 'preferences.json');

function helperCount() {
  const out = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    "(Get-Process TaskFloatOverlay -ErrorAction SilentlyContinue | Measure-Object).Count",
  ], { encoding: 'utf8', windowsHide: true });
  return Number.parseInt(out.trim(), 10) || 0;
}

function fakeAgent(id) {
  return {
    id,
    status: 'idle',
    session: {
      id,
      header: { id, createdAt: 1000, cwd: 'C:/work' },
      snapshotEvents: () => [],
    },
  };
}

const agents = new Map([['a', fakeAgent('a')], ['b', fakeAgent('b')]]);
const handlers = new Map();
const disposers = [];
let route = null;
const ctx = {
  agents: {
    list: () => [...agents.values()],
    get: id => agents.get(id),
  },
  on(name, handler) {
    const set = handlers.get(name) || new Set();
    set.add(handler);
    handlers.set(name, set);
    return () => set.delete(handler);
  },
  effect(fn) {
    const dispose = fn();
    if (typeof dispose === 'function') disposers.push(dispose);
    return dispose;
  },
  connection: {
    fetch: {
      register(options) {
        route = options;
        return () => { route = null; };
      },
    },
  },
};

function emit(name, ...args) {
  for (const handler of handlers.get(name) || []) handler(...args);
}

async function call(body) {
  if (!route) throw new Error('route was not registered');
  const response = await route.fetch(new Request('http://127.0.0.1/api/dsh-task-float', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }));
  return { status: response.status, body: await response.json() };
}

const checks = [];
function pass(name) {
  checks.push(name);
  console.log(`PASS ${name}`);
}

function prefs() {
  return JSON.parse(fs.readFileSync(preferencesPath, 'utf8')).windows;
}

const baseline = helperCount();
let ok = true;
try {
  apply(ctx, { preferencesPath, helperPath, mode: 'windows' });

  const now = Date.now();
  emit('agent/status', { agent: agents.get('a'), status: 'running' });
  emit('session/event', agents.get('a').session, { type: 'turn/start', seq: 1, time: now, data: { turn: 1 } });
  emit('agent/status', { agent: agents.get('b'), status: 'running' });
  emit('session/event', agents.get('b').session, { type: 'turn/start', seq: 1, time: now, data: { turn: 1 } });

  let res = await call({ action: 'status', locale: 'zh' });
  if (res.status !== 200 || res.body.ok !== true) throw new Error(`status failed: ${JSON.stringify(res)}`);
  if (res.body.value.windowCount !== 0 || res.body.value.runningTaskCount !== 2) throw new Error(`unexpected initial status: ${JSON.stringify(res.body.value)}`);

  res = await call({ action: 'launch', focusId: null, locale: 'zh' });
  if (res.status !== 200 || res.body.ok !== true) throw new Error(`follow launch failed: ${JSON.stringify(res)}`);
  if (!res.body.value.windows.some(win => win.kind === 'follow' && win.running === true)) throw new Error('follow window is not running');

  res = await call({ action: 'launch', focusId: 'a', locale: 'zh' });
  if (res.status !== 200 || res.body.ok !== true) throw new Error(`pin:a launch failed: ${JSON.stringify(res)}`);
  res = await call({ action: 'launch', focusId: 'b', locale: 'zh' });
  if (res.status !== 200 || res.body.ok !== true) throw new Error(`pin:b launch failed: ${JSON.stringify(res)}`);
  const windows = res.body.value.windows;
  if (windows.length !== 3) throw new Error(`expected 3 windows, got ${JSON.stringify(windows)}`);
  if (!windows.find(win => win.kind === 'pin' && win.sessionId === 'a' && win.running)) throw new Error('pin:a missing or not running');
  if (!windows.find(win => win.kind === 'pin' && win.sessionId === 'b' && win.running)) throw new Error('pin:b missing or not running');
  if (helperCount() < baseline + 3) throw new Error(`expected three live helper processes, saw ${helperCount() - baseline}`);
  pass('follow + two session windows run side by side (3 helper processes)');

  const stored = prefs();
  if (!stored.follow || !stored['pin:a'] || !stored['pin:b']) throw new Error(`preferences missing per-window entries: ${JSON.stringify(stored)}`);
  const placed = Object.values(stored);
  if (new Set(placed.map(item => `${item.x},${item.y}`)).size !== 3) throw new Error(`windows are not placed at distinct positions: ${JSON.stringify(placed)}`);

  // Launching a session that is already pinned focuses/refreshes it, never duplicates it.
  res = await call({ action: 'launch', focusId: 'a', locale: 'zh' });
  if (res.body.value.windowCount !== 3) throw new Error('re-launching a pinned session created a duplicate window');
  pass('one window per session: launch together, never duplicated');

  res = await call({ action: 'arrange', locale: 'zh' });
  if (res.status !== 200 || res.body.ok !== true || res.body.value.windowCount !== 3) throw new Error(`arrange failed: ${JSON.stringify(res)}`);
  if (!res.body.value.windows.every(win => win.running === true)) throw new Error('arrange left a window not running');
  const arranged = Object.values(prefs());
  // Distinct slots after arranging too; use the helper-reported width/height through the
  // physical rectangles from the preference points only for a uniqueness check.
  if (new Set(arranged.map(item => `${item.x},${item.y}`)).size !== 3) throw new Error('arrange did not spread windows');
  pass('arrange restarts/keeps all windows at distinct grid slots');

  res = await call({ action: 'launch', focusId: 'unknown-session', locale: 'zh' });
  if (res.status !== 404 || res.body.error?.code !== 'unknown-session') throw new Error(`unknown session was not rejected: ${JSON.stringify(res)}`);
  pass('unknown sessions are rejected; they never open a blank window');

  emit('agent/disposed', { agent: agents.get('a') });
  res = await call({ action: 'status', locale: 'zh' });
  if (res.body.value.windows.some(win => win.kind === 'pin' && win.sessionId === 'a')) throw new Error('pin:a was not removed when its agent was disposed');
  if (!res.body.value.windows.some(win => win.kind === 'follow')) throw new Error('follow window was removed by another session disposal');
  pass('disposing an agent closes only its pinned window');
} catch (error) {
  ok = false;
  console.error('HOST_INTEGRATION_FAILED', error);
  process.exitCode = 1;
} finally {
  for (const dispose of disposers.reverse()) {
    try { dispose(); } catch { }
  }
  await new Promise(resolve => setTimeout(resolve, 400));
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { }
}
try {
  if (ok) {
    const remaining = helperCount() - baseline;
    if (remaining !== 0) throw new Error(`disposal left ${remaining} helper process(es) behind`);
    pass('disposal stops every helper process');
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  }
} catch (error) {
  console.error('HOST_INTEGRATION_FAILED', error);
  process.exitCode = 1;
}
