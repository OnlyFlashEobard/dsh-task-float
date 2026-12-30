/**
 * Real Windows integration check for the multi-window manager + native helper:
 * several helpers run at once, their ready geometry feeds the grid layout, the
 * windows land at distinct on-screen slots, and closing one leaves the rest
 * running.
 *
 * Run: node test/multi-window-integration.mjs
 * Uses a temporary preference file and never touches the user's prefs.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createOverlayManager } from '../lib/overlay-manager.js';
import { createPreferenceStore } from '../lib/preferences.js';
import { arrangeSlots, rectanglesOverlap } from '../lib/window-layout.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const helperPath = process.env.TASK_FLOAT_HELPER
  ? path.resolve(process.env.TASK_FLOAT_HELPER)
  : path.resolve(HERE, '..', 'native', 'TaskFloatOverlay.exe');
const toolPath = path.join(HERE, 'windows-window-tool.ps1');
const tempDir = path.join(HERE, '.tmp-multi-integration');
fs.rmSync(tempDir, { recursive: true, force: true });
fs.mkdirSync(tempDir, { recursive: true });
const runtimeDir = path.join(tempDir, 'runtime');
fs.mkdirSync(runtimeDir, { recursive: true });
const preferencesPath = path.join(tempDir, 'preferences.json');
const preferences = createPreferenceStore(preferencesPath);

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

function payloadFor(title) {
  const now = Date.now();
  return {
    schema: 1,
    updatedAt: now,
    lang: 'zh',
    runningCount: 1,
    otherRunningCount: 0,
    otherChips: [],
    otherAttention: { approval: 0, answer: 0, error: 0, ended: 0, completed: 0, running: 0 },
    labels: {
      appTitle: '任务悬浮窗',
      emptyTitle: '暂无任务',
      emptyHint: '开始一个会话',
      waitingTitle: '等待中',
      waitingHint: '等待中',
      footerHint: '拖动移动',
    },
    primary: {
      id: title,
      title,
      state: 'running',
      attention: null,
      statusLabel: '运行中',
      phaseText: '正在执行工具',
      metaLeft: '工具 1 / 2 已完成',
      metaRight: '第 1 步',
      percent: -1,
      elapsedText: '00:01',
      preview: '多窗口集成测试',
      turn: 1,
      step: 1,
      toolCalls: 2,
      toolDone: 1,
      todoTotal: 0,
      todoDone: 0,
    },
  };
}

const events = [];
const checks = [];
function pass(name) {
  checks.push(name);
  console.log(`PASS ${name}`);
}

let manager;
try {
  manager = createOverlayManager({
    helperPath,
    runtimeDir,
    getLang: () => 'zh',
    getWindowState: key => preferences.read(key),
    onWindowState: (key, prefs) => preferences.save(key, prefs),
    onExit: (key, info) => events.push([key, info.reason]),
    readyTimeoutMs: 4000,
  });

  // The follow window opens at the helper's default bottom-right spot.
  const first = await manager.start('follow', payloadFor('follow-window'));
  if (!first.ok) throw new Error(`follow start failed: ${first.message}`);
  if (!first.workArea || typeof first.scale !== 'number') throw new Error(`no geometry: ${JSON.stringify(first)}`);
  preferences.save('follow', { x: first.x, y: first.y, collapsed: false });
  const scale = first.scale;
  pass('first window reports geometry and opens at the helper default');

  const slots = arrangeSlots({ count: 3, workArea: first.workArea, scale });
  if (slots.length !== 3) throw new Error('arrangeSlots did not produce three slots');
  // Place all three windows into the grid (restart the follow window too,
  // exactly what the host's arrange action does).
  for (let index = 0; index < 3; index++) {
    const key = index === 0 ? 'follow' : `pin:${index}`;
    const slot = slots[index];
    preferences.save(key, { x: slot.x, y: slot.y, collapsed: false });
    const result = await manager.restart(key, payloadFor(key));
    if (!result.ok) throw new Error(`${key} start failed: ${result.message}`);
  }
  await waitFor(() => manager.isRunning('follow') && manager.isRunning('pin:1') && manager.isRunning('pin:2'), 3000, 'all three helpers running');
  pass('three helper processes run at the same time');

  const pids = ['follow', 'pin:1', 'pin:2'].map(key => manager.getHelperPid(key));
  if (new Set(pids).size !== 3) throw new Error(`helper pids are not distinct: ${pids.join(',')}`);
  const infos = pids.map(pid => tool('info', pid));
  for (const info of infos) {
    if (!info.found) throw new Error(`helper window not visible: ${JSON.stringify(info)}`);
    if (!info.topmost) throw new Error(`helper window not topmost: ${JSON.stringify(info)}`);
    if (info.width !== 440 || info.height !== 166) throw new Error(`logical bounds differ: ${info.width}x${info.height}`);
  }
  // Compare the physical (DPI-scaled) rectangles the helpers actually occupy.
  const physical = infos.map(info => ({ x: info.x * scale, y: info.y * scale, width: info.width * scale, height: info.height * scale }));
  for (let a = 0; a < physical.length; a++) {
    for (let b = a + 1; b < physical.length; b++) {
      if (rectanglesOverlap(physical[a], physical[b])) throw new Error(`windows overlap: ${JSON.stringify([physical[a], physical[b]])}`);
    }
  }
  pass('the three visible windows sit at distinct, non-overlapping grid slots');

  // Closing one window (WM_CLOSE) must retire only that key.
  tool('close', pids[1]);
  await waitFor(() => !manager.isRunning('pin:1') && events.some(([key, reason]) => key === 'pin:1' && reason === 'user'), 2500, 'pin:1 user close');
  if (manager.isRunning('follow') !== true || manager.isRunning('pin:2') !== true) throw new Error('closing pin:1 stopped another window');
  if (manager.getFault('follow') || manager.getFault('pin:2')) throw new Error('closing pin:1 left a fault elsewhere');
  pass('closing one window stops only its helper and leaves the others running');

  manager.dispose();
  await waitFor(() => !manager.isRunning('follow') && !manager.isRunning('pin:2'), 2500, 'dispose stops all');
  pass('dispose stops every helper');

  console.log(JSON.stringify({ ok: true, checks }, null, 2));
} catch (error) {
  console.error('MULTI_INTEGRATION_FAILED', error);
  process.exitCode = 1;
} finally {
  try { manager?.dispose(); } catch { }
  await sleep(150);
  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch { }
}
