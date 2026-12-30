/**
 * Host-level integration for the default single-window list mode: the real
 * Host plugin + one real native helper. Verifies that opening the list window
 * shows nothing until sessions are toggled from their headers, that toggling
 * adds/removes rows in the SAME window (never opening a second one), that the
 * selection persists, and that disposing an agent only drops its row.
 *
 * Run: node test/host-list-integration.mjs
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
const toolPath = path.join(HERE, 'windows-window-tool.ps1');
const tempDir = path.join(HERE, '.tmp-host-list-integration');
fs.rmSync(tempDir, { recursive: true, force: true });
fs.mkdirSync(tempDir, { recursive: true });
const preferencesPath = path.join(tempDir, 'preferences.json');

function ps(command) {
  return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
}

function helperPids() {
  const out = ps("(Get-Process TaskFloatOverlay -ErrorAction SilentlyContinue | ForEach-Object { $_.Id }) -join ','");
  return out ? out.split(',').map(Number).filter(Number.isFinite) : [];
}

function windowInfo(pid) {
  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', toolPath, 'info', String(pid),
  ], { encoding: 'utf8', windowsHide: true });
  return JSON.parse(output.trim().split(/\r?\n/).filter(Boolean).pop());
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitForHeight(pid, expected, timeoutMs = 2500) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = windowInfo(pid);
    if (last.found && last.height === expected) return last;
    await sleep(40);
  }
  throw new Error(`window height did not become ${expected}: ${JSON.stringify(last)}`);
}

function fakeAgent(id) {
  return {
    id,
    status: 'idle',
    session: { id, header: { id, createdAt: 1000, cwd: 'C:/work' }, snapshotEvents: () => [] },
  };
}

const agents = new Map([['a', fakeAgent('a')], ['b', fakeAgent('b')]]);
const handlers = new Map();
const disposers = [];
let route = null;
const ctx = {
  agents: { list: () => [...agents.values()], get: id => agents.get(id) },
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

const baseline = new Set(helperPids());
let ok = true;
try {
  apply(ctx, { preferencesPath, helperPath }); // default mode: list

  const now = Date.now();
  for (const id of ['a', 'b']) {
    const agent = agents.get(id);
    emit('agent/status', { agent, status: 'running' });
    emit('session/event', agent.session, { type: 'turn/start', seq: 1, time: now, data: { turn: 1 } });
    emit('session/event', agent.session, { type: 'session/title', seq: 2, time: now + 1, data: { title: `任务 ${id}` } });
  }

  let res = await call({ action: 'status', locale: 'zh' });
  if (res.body.value.mode !== 'list') throw new Error(`default mode is not list: ${JSON.stringify(res.body.value)}`);
  if (res.body.value.windowCount !== 0 || res.body.value.runningTaskCount !== 2) throw new Error(`unexpected initial status: ${JSON.stringify(res.body.value)}`);
  if (!Array.isArray(res.body.value.selectedSessions) || res.body.value.selectedSessions.length !== 0) {
    throw new Error(`a fresh profile must start with nothing selected: ${JSON.stringify(res.body.value)}`);
  }

  res = await call({ action: 'launch', focusId: null, locale: 'zh' });
  if (res.status !== 200 || res.body.ok !== true) throw new Error(`sidebar list launch failed: ${JSON.stringify(res)}`);
  if (res.body.value.windowCount !== 1 || !res.body.value.windows[0].running) throw new Error(`expected one running list window: ${JSON.stringify(res.body.value)}`);
  const pidsAfterOpen = helperPids().filter(pid => !baseline.has(pid));
  if (pidsAfterOpen.length !== 1) throw new Error(`expected exactly one helper process, got ${pidsAfterOpen.join(',')}`);
  const helperPid = pidsAfterOpen[0];
  const info = windowInfo(helperPid);
  // Nothing is selected yet: the empty-state height (expandedEmptyHeight = 126).
  if (!info.found || !info.topmost || info.width !== 440 || info.height !== 126) {
    throw new Error(`an empty selection should open the empty list window (height 126): ${JSON.stringify(info)}`);
  }
  pass('sidebar opens ONE empty list window (height 126) until tasks are selected');

  res = await call({ action: 'toggle', sessionId: 'a', locale: 'zh' });
  if (res.status !== 200 || JSON.stringify(res.body.value.selectedSessions) !== JSON.stringify(['a'])) {
    throw new Error(`toggle a did not select exactly a: ${JSON.stringify(res)}`);
  }
  await waitForHeight(helperPid, 104); // 40 + 1*56 + 8 = one row
  res = await call({ action: 'toggle', sessionId: 'b', locale: 'zh' });
  if (JSON.stringify(res.body.value.selectedSessions) !== JSON.stringify(['a', 'b'])) {
    throw new Error(`toggle b did not add b: ${JSON.stringify(res.body.value)}`);
  }
  await waitForHeight(helperPid, 160); // two rows
  const stored = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
  if (JSON.stringify(stored.selected) !== JSON.stringify(['a', 'b'])) throw new Error(`selection was not persisted: ${JSON.stringify(stored)}`);
  if (helperPids().filter(pid => !baseline.has(pid)).length !== 1) throw new Error('toggling sessions opened another helper window');
  pass('title-bar toggles select sessions one by one; the single list grows a row per task and persists the selection');

  res = await call({ action: 'toggle', sessionId: 'a', locale: 'zh' });
  if (JSON.stringify(res.body.value.selectedSessions) !== JSON.stringify(['b'])) throw new Error(`toggle a off failed: ${JSON.stringify(res.body.value)}`);
  await waitForHeight(helperPid, 104);
  if (helperPids().filter(pid => !baseline.has(pid)).length !== 1) throw new Error('removing a selection restarted or duplicated the helper');
  pass('toggling a selected session again removes its row from the same window');

  // Older clients still send launch(focusId): list mode treats that as "select".
  res = await call({ action: 'launch', focusId: 'a', locale: 'zh' });
  if (!res.body.value.selectedSessions.includes('a') || res.body.value.windowCount !== 1) {
    throw new Error(`legacy launch(focusId) did not add a to the same list: ${JSON.stringify(res.body.value)}`);
  }
  await waitForHeight(helperPid, 160);
  pass('legacy launch(focusId) adds a selected session without opening another window');

  res = await call({ action: 'toggle', sessionId: 'missing-session', locale: 'zh' });
  if (res.status !== 404 || res.body.error?.code !== 'unknown-session') throw new Error(`unknown toggle was not rejected: ${JSON.stringify(res)}`);
  pass('unknown sessions cannot be toggled');

  res = await call({ action: 'arrange', locale: 'zh' });
  if (res.status !== 200 || res.body.value.windowCount !== 1) throw new Error(`arrange should be a no-op in list mode: ${JSON.stringify(res)}`);
  pass('arrange is a no-op: there is only one window in list mode');

  emit('agent/disposed', { agent: agents.get('b') });
  res = await call({ action: 'status', locale: 'zh' });
  if (res.body.value.windowCount !== 1 || !res.body.value.windows[0].running) throw new Error('list window stopped when one task was disposed');
  await waitForHeight(helperPid, 104);
  if (helperPids().filter(pid => !baseline.has(pid)).length !== 1) throw new Error('disposing a session restarted or duplicated the helper');
  pass('disposing a selected session drops its row while the list window and stored selection remain');
} catch (error) {
  ok = false;
  console.error('HOST_LIST_INTEGRATION_FAILED', error);
  process.exitCode = 1;
} finally {
  for (const dispose of disposers.reverse()) {
    try { dispose(); } catch { }
  }
  await sleep(400);
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { }
}
try {
  if (ok) {
    const remaining = helperPids().filter(pid => !baseline.has(pid));
    if (remaining.length !== 0) throw new Error(`disposal left helper process(es) behind: ${remaining.join(',')}`);
    pass('disposal stops the list helper');
    console.log(JSON.stringify({ ok: true, checks }, null, 2));
  }
} catch (error) {
  console.error('HOST_LIST_INTEGRATION_FAILED', error);
  process.exitCode = 1;
}
