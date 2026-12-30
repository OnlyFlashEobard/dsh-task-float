/**
 * Real Windows integration check for the native helper + supervisor:
 * ready handshake, topmost layout, collapse/drag preferences, user close,
 * off-screen preference clamping, crash fault, and retry.
 *
 * Run: node test/overlay-integration.mjs
 * It uses temporary preference files only and never touches the user's prefs.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyAgentStatus,
  applyTaskEvent,
  buildOverlayState,
  createTaskRecord,
} from '../lib/task-state.js';
import {
  createOverlaySupervisor,
  FAULT_EXIT,
} from '../lib/overlay-supervisor.js';
import { createPreferenceStore } from '../lib/preferences.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const helperPath = process.env.TASK_FLOAT_HELPER
  ? path.resolve(process.env.TASK_FLOAT_HELPER)
  : path.resolve(HERE, '..', 'native', 'TaskFloatOverlay.exe');
const toolPath = path.join(HERE, 'windows-window-tool.ps1');
const tempDir = path.join(HERE, '.tmp-integration');
fs.rmSync(tempDir, { recursive: true, force: true });
fs.mkdirSync(tempDir, { recursive: true });
const runtimeDir = path.join(tempDir, 'runtime');
fs.mkdirSync(runtimeDir, { recursive: true });
const preferencesPath = path.join(tempDir, 'preferences.json');
const preferenceStore = createPreferenceStore(preferencesPath);

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 3000, label = 'condition') {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await sleep(35);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

function tool(action, pid, extra = []) {
  const output = execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-File', toolPath, action, String(pid), ...extra.map(String),
  ], { encoding: 'utf8', windowsHide: true });
  const line = output.trim().split(/\r?\n/).filter(Boolean).pop();
  return JSON.parse(line);
}

function windowInfo(pid) {
  return tool('info', pid);
}

function payload(title, now = Date.now()) {
  const agent = {
    id: 'integration',
    status: 'running',
    session: {
      header: { id: 'integration', createdAt: now - 10000, cwd: 'C:/work' },
      snapshotEvents: () => [],
    },
  };
  const record = createTaskRecord(agent, now - 10000);
  applyAgentStatus(record, 'running', now - 6000);
  const event = (type, seq, time, data) => ({ type, seq, time, data });
  applyTaskEvent(record, event('session/title', 1, now - 9000, { title }), now - 9000);
  applyTaskEvent(record, event('turn/start', 2, now - 6000, { turn: 1 }), now - 6000);
  applyTaskEvent(record, event('step/start', 3, now - 5900, { step: 2 }), now - 5900);
  applyTaskEvent(record, event('todo/write', 4, now - 5800, {
    todos: [{ content: '检查首屏', status: 'completed' }, { content: '验证交互', status: 'in_progress' }],
  }), now - 5800);
  applyTaskEvent(record, event('tool/call', 5, now - 5000, { callId: 'call-1', name: 'bash', arguments: '{}' }), now - 5000);
  return buildOverlayState({
    records: new Map([['integration', record]]),
    focusId: 'integration',
    lang: 'zh',
    now,
  });
}

function readPrefs() {
  const raw = JSON.parse(fs.readFileSync(preferencesPath, 'utf8'));
  // Version 2 stores each window under `windows.<key>`; this single-window
  // integration check drives the `follow` window.
  return raw.windows && raw.windows.follow ? raw.windows.follow : raw;
}

// windows-window-tool.ps1 is DPI-unaware and reports virtualized (logical)
// pixels; the helper's ready message reports physical pixels at its DPI
// scale. Window bounds and click coordinates below stay in the tool's
// logical space (440 x 166 at any scale), while ready geometry is checked
// against the reported scale.
const expandedHeight = 166;
const collapsedHeight = 46;

function foldClickY(info) {
  return info.height <= collapsedHeight ? Math.round(info.height / 2) : 20;
}

function foldClickX(info) {
  return info.width - 49;
}

let supervisor;
let dpiScale = 1;
function toLogical(physical) {
  return Math.round(physical / dpiScale);
}
const checks = [];
function pass(name) {
  checks.push(name);
  console.log(`PASS ${name}`);
}

try {
  const events = [];
  supervisor = createOverlaySupervisor({
    helperPath,
    runtimeDir,
    getLang: () => 'zh',
    getWindowState: () => preferenceStore.read(),
    onWindowState: prefs => preferenceStore.save(prefs),
    readyTimeoutMs: 4000,
    pollMs: 25,
    onExit: info => events.push(info.reason),
  });
  if (fs.existsSync(preferencesPath)) throw new Error('Temporary prefs unexpectedly exist at start');

  let result = await supervisor.start(payload('真实悬浮窗集成测试'));
  if (!result.ok) throw new Error(`First start failed: ${result.message}`);
  if (!result.workArea || typeof result.scale !== 'number' || result.scale <= 0) {
    throw new Error(`Ready message did not report screen geometry: ${JSON.stringify(result)}`);
  }
  dpiScale = result.scale;
  const scale = dpiScale;
  if (result.width !== Math.round(440 * scale) || result.height !== Math.round(166 * scale)) {
    throw new Error(`Ready geometry does not match the reported DPI scale: ${JSON.stringify(result)}`);
  }
  let pid = supervisor.getHelperPid();
  let info = windowInfo(pid);
  if (!info.found) throw new Error('Helper window is not visible after ready handshake');
  if (!info.topmost) throw new Error('Helper window is not topmost');
  if (info.width !== 440 || info.height !== expandedHeight) throw new Error(`Unexpected initial bounds: ${info.width}x${info.height}`);
  pass('ready handshake + visible topmost window');

  const foldX = foldClickX(info);
  let foldY = foldClickY(info);
  tool('click', pid, [foldX, foldY]);
  await waitFor(() => windowInfo(pid).height === collapsedHeight, 1500, 'collapse height');
  await waitFor(() => fs.existsSync(preferencesPath), 1500, 'preferences after collapse');
  let prefs = readPrefs();
  if (prefs.collapsed !== true) throw new Error('Collapse was not persisted');
  info = windowInfo(pid);
  if (info.x !== toLogical(prefs.x) || info.y !== toLogical(prefs.y)) throw new Error('Collapse preferences did not match window');
  pass('fold state and position persisted on collapse');

  tool('click', pid, [foldClickX(info), foldClickY(info)]);
  await waitFor(() => windowInfo(pid).height === expandedHeight, 1500, 'expand height');
  info = windowInfo(pid);

  const targetX = info.x - 140;
  const targetY = info.y - 90;
  tool('move', pid, ['-X', targetX, '-Y', targetY]);
  await waitFor(() => {
    try {
      const current = readPrefs();
      return Math.abs(current.x - targetX * dpiScale) <= 1 && Math.abs(current.y - targetY * dpiScale) <= 1;
    } catch {
      return false;
    }
  }, 2500, 'persisted window move');
  await sleep(350);
  const moved = windowInfo(pid);
  prefs = readPrefs();
  if (moved.x !== targetX || moved.y !== targetY) {
    throw new Error(`Window move did not apply as expected: ${info.x},${info.y} -> ${moved.x},${moved.y}`);
  }
  if (Math.abs(prefs.x - moved.x * dpiScale) > 1 || Math.abs(prefs.y - moved.y * dpiScale) > 1 || prefs.collapsed !== false) {
    throw new Error('Drag position was not persisted');
  }
  pass('moving the window persists its new position (same debounce path as drag release)');

  tool('close', pid);
  await waitFor(() => !supervisor.isRunning() && events.includes('user'), 2500, 'user close');
  if (supervisor.getFault() !== null) throw new Error(`User close left a fault: ${JSON.stringify(supervisor.getFault())}`);
  const saved = readPrefs();
  pass('window close is classified as user close without fault');

  result = await supervisor.start(payload('恢复位置与折叠'));
  if (!result.ok) throw new Error(`Restart after user close failed: ${result.message}`);
  pid = supervisor.getHelperPid();
  info = windowInfo(pid);
  if (Math.abs(info.x - saved.x / dpiScale) > 1 || Math.abs(info.y - saved.y / dpiScale) > 1 || info.height !== expandedHeight) {
    throw new Error(`Restored bounds differ: wanted ${saved.x},${saved.y},${expandedHeight} got ${info.x},${info.y},${info.height}`);
  }
  pass('reopen restores the saved position and expanded state');

  tool('close', pid);
  await waitFor(() => !supervisor.isRunning(), 2500, 'second user close');

  preferenceStore.save({ x: -9999, y: -9999, collapsed: true });
  result = await supervisor.start(payload('离屏偏好恢复'));
  if (!result.ok) throw new Error(`Start with off-screen prefs failed: ${result.message}`);
  pid = supervisor.getHelperPid();
  info = windowInfo(pid);
  if (info.height !== collapsedHeight) throw new Error(`Collapsed preference was not restored (height ${info.height})`);
  if (info.x < info.left || info.y < info.top || info.x + info.width > info.right || info.y + info.height > info.bottom) {
    throw new Error(`Off-screen preference was not clamped: ${JSON.stringify(info)}`);
  }
  pass('off-screen preferences are clamped into a working area and restore collapsed state');

  execFileSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command', `Stop-Process -Id ${pid} -Force`,
  ], { windowsHide: true });
  await waitFor(() => supervisor.getFault() !== null && !supervisor.isRunning(), 2500, 'crash fault');
  if (supervisor.getFault().code !== FAULT_EXIT) throw new Error(`Crash fault code was ${supervisor.getFault().code}`);
  if (!events.includes('crashed')) throw new Error('Crash was not classified as a crash');
  pass('forced helper exit becomes a persistent crash fault');

  result = await supervisor.start(payload('崩溃后重试'));
  if (!result.ok) throw new Error(`Retry after crash failed: ${result.message}`);
  if (supervisor.getFault() !== null || !supervisor.isRunning()) throw new Error('Retry did not clear the fault');
  pid = supervisor.getHelperPid();
  info = windowInfo(pid);
  if (!info.found) throw new Error('Retry window not visible');
  pass('one-click retry restarts after a crash and clears the fault');

  tool('close', pid);
  await waitFor(() => !supervisor.isRunning(), 2500, 'final user close');
  if (supervisor.getFault() !== null) throw new Error('Fault appeared after final user close');

  console.log(JSON.stringify({ ok: true, checks }, null, 2));
} catch (error) {
  console.error('INTEGRATION_FAILED', error);
  process.exitCode = 1;
} finally {
  try { supervisor?.dispose(); } catch { }
  await sleep(150);
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { }
}
