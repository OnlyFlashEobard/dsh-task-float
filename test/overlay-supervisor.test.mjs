import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createOverlaySupervisor,
  defaultPreferencesPath,
  FAULT_EXIT,
  FAULT_START,
} from '../lib/overlay-supervisor.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-task-float-test-'));
}

function payload() {
  return { schema: 1, updatedAt: 1, labels: {}, primary: null };
}

function fakeSpawner(plan) {
  const children = [];
  let calls = 0;
  return {
    children,
    spawnImpl(file, args) {
      calls += 1;
      const child = new EventEmitter();
      child.pid = 7000 + calls;
      child.exitCode = null;
      child.stdout = new PassThrough();
      child.kill = () => {
        if (child.exitCode !== null) return;
        child.exitCode = 1;
        setImmediate(() => child.emit('close', child.exitCode, null));
      };
      children.push({ child, args });
      const step = plan[calls - 1];
      if (step === 'ready') {
        child.stdout.write(`${JSON.stringify({
          type: 'ready', pid: child.pid, hwnd: 1234,
          x: 11, y: 22, width: 440, height: 166, scale: 1.25, collapsed: false,
          workX: 0, workY: 0, workW: 1440, workH: 852,
        })}\n`);
      } else if (step === 'error') {
        child.stdout.write(`${JSON.stringify({ type: 'error', message: 'simulated launch error' })}\n`);
      }
      return child;
    },
  };
}

test('missing and corrupt helpers fail with a readable fault and never report running', async () => {
  const dir = tempDir();
  const missing = createOverlaySupervisor({
    helperPath: path.join(dir, 'missing.exe'),
    getLang: () => 'zh',
  });
  let result = await missing.start(payload());
  assert.equal(result.ok, false);
  assert.equal(result.code, FAULT_START);
  assert.match(result.message, /缺失|missing|reinstall/);
  assert.equal(missing.isRunning(), false);
  assert.equal(missing.getFault().code, FAULT_START);
  missing.dispose();

  const corruptPath = path.join(dir, 'corrupt.exe');
  fs.writeFileSync(corruptPath, 'this is not a Win32 executable');
  const corrupt = createOverlaySupervisor({
    helperPath: corruptPath,
    getLang: () => 'en',
    readyTimeoutMs: 800,
  });
  result = await corrupt.start(payload());
  assert.equal(result.ok, false);
  assert.equal(result.code, FAULT_START);
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 5);
  assert.ok(!result.message.includes('undefined'));
  assert.equal(corrupt.isRunning(), false);
  assert.equal(corrupt.getFault().code, FAULT_START);
  corrupt.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('stdout handshake timeout, retry, window prefs, runtime crash, and retry again', async () => {
  const dir = tempDir();
  const fakeExe = path.join(dir, 'fake.exe');
  fs.writeFileSync(fakeExe, 'placeholder');
  const events = [];
  let windowState = { x: 111, y: 222, collapsed: true };
  const seenWindowStates = [];
  const { spawnImpl, children } = fakeSpawner(['timeout', 'ready', 'ready']);
  const supervisor = createOverlaySupervisor({
    helperPath: fakeExe,
    getLang: () => 'zh',
    spawnImpl,
    platform: 'win32',
    readyTimeoutMs: 80,
    getWindowState: () => ({ ...windowState }),
    onWindowState: prefs => {
      windowState = { ...prefs };
      seenWindowStates.push({ ...prefs });
    },
    onExit: info => events.push(info.reason),
  });

  let result = await supervisor.start(payload());
  assert.equal(result.ok, false);
  assert.match(result.message, /超时/);
  assert.equal(supervisor.isRunning(), false);
  assert.equal(children.length, 1);
  assert.ok(children[0].args.includes('--start-x'));
  assert.equal(children[0].args[children[0].args.indexOf('--start-collapsed') + 1], '1');

  result = await supervisor.start(payload());
  assert.equal(result.ok, true);
  assert.equal(supervisor.isRunning(), true);
  assert.equal(supervisor.getFault(), null);
  assert.equal(children.length, 2);
  // A newer helper reports the screen geometry the host uses for placement.
  assert.deepEqual(result.workArea, { x: 0, y: 0, width: 1440, height: 852 });
  assert.equal(result.scale, 1.25);
  assert.equal(result.width, 440);
  assert.equal(result.height, 166);
  assert.equal(result.x, 11);
  assert.equal(result.y, 22);
  assert.equal(result.collapsed, false);
  assert.equal(supervisor.writeState({ ...payload(), updatedAt: 2 }), true);
  assert.equal(JSON.parse(fs.readFileSync(children[1].args[0], 'utf8')).updatedAt, 2);

  const runningChild = children[1].child;
  runningChild.stdout.write(`${JSON.stringify({ type: 'prefs', x: 333, y: 444, collapsed: false })}\n`);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(windowState, { x: 333, y: 444, collapsed: false });
  assert.equal(seenWindowStates.length, 1);

  runningChild.exitCode = 1;
  runningChild.emit('close', 1, null);
  assert.equal(supervisor.isRunning(), false);
  assert.equal(supervisor.getFault().code, FAULT_EXIT);
  assert.deepEqual(events, ['crashed']);
  assert.equal(supervisor.writeState(payload()), false);

  result = await supervisor.start(payload());
  assert.equal(result.ok, true);
  assert.equal(supervisor.isRunning(), true);
  assert.equal(supervisor.getFault(), null);
  assert.equal(events.length, 1);
  assert.equal(children.length, 3);
  const retryArgs = children[2].args;
  assert.equal(retryArgs[retryArgs.indexOf('--start-x') + 1], '333');
  assert.equal(retryArgs[retryArgs.indexOf('--start-y') + 1], '444');
  assert.equal(retryArgs[retryArgs.indexOf('--start-collapsed') + 1], '0');

  supervisor.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('helper error control messages are returned as readable startup failures', async () => {
  const dir = tempDir();
  const fakeExe = path.join(dir, 'fake.exe');
  fs.writeFileSync(fakeExe, 'placeholder');
  const { spawnImpl } = fakeSpawner(['error']);
  const supervisor = createOverlaySupervisor({
    helperPath: fakeExe,
    getLang: () => 'zh',
    spawnImpl,
    platform: 'win32',
    readyTimeoutMs: 200,
  });
  const result = await supervisor.start(payload());
  assert.equal(result.ok, false);
  assert.match(result.message, /simulated launch error/);
  assert.equal(supervisor.isRunning(), false);
  supervisor.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an explicit user-close line is not a crash and does not leave a fault', async () => {
  const dir = tempDir();
  const fakeExe = path.join(dir, 'fake.exe');
  fs.writeFileSync(fakeExe, 'placeholder');
  const events = [];
  const { spawnImpl, children } = fakeSpawner(['ready', 'ready']);
  const supervisor = createOverlaySupervisor({
    helperPath: fakeExe,
    getLang: () => 'en',
    spawnImpl,
    platform: 'win32',
    onExit: info => events.push(info.reason),
  });
  let result = await supervisor.start(payload());
  assert.equal(result.ok, true);
  const first = children[0].child;
  first.stdout.write(`${JSON.stringify({ type: 'prefs', x: 10, y: 20, collapsed: true })}\n`);
  first.stdout.write(`${JSON.stringify({ type: 'user-close' })}\n`);
  first.exitCode = 0;
  first.emit('close', 0, null);
  assert.equal(supervisor.isRunning(), false);
  assert.equal(supervisor.getFault(), null);
  assert.deepEqual(events, ['user']);
  result = await supervisor.start(payload());
  assert.equal(result.ok, true);
  assert.equal(events.length, 1);
  supervisor.dispose();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('default preferences path is user-level and not inside the plugin or temp state', () => {
  const p = defaultPreferencesPath({ LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' }, 'win32');
  assert.equal(p, path.join('C:\\Users\\demo\\AppData\\Local', 'dsh-task-float', 'preferences.json'));
  assert.ok(!p.includes('node_modules'));
  assert.ok(!p.includes('Temp'));
});
