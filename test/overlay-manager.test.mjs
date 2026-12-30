import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOverlayManager } from '../lib/overlay-manager.js';
import { FAULT_EXIT } from '../lib/overlay-supervisor.js';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-task-float-manager-'));
}

function payload(updatedAt = 1) {
  return { schema: 1, updatedAt, labels: {}, primary: null };
}

function fakeSpawner() {
  const children = [];
  let calls = 0;
  return {
    children,
    spawnImpl(file, args) {
      calls += 1;
      const child = new EventEmitter();
      child.pid = 8000 + calls;
      child.exitCode = null;
      child.stdout = new PassThrough();
      child.kill = () => {
        if (child.exitCode !== null) return;
        child.exitCode = 1;
        setImmediate(() => child.emit('close', child.exitCode, null));
      };
      children.push({ child, args });
      child.stdout.write(`${JSON.stringify({
        type: 'ready', pid: child.pid, hwnd: 1234,
        x: 10, y: 20, width: 440, height: 166, scale: 1, collapsed: false,
        workX: 0, workY: 0, workW: 1440, workH: 852,
      })}\n`);
      return child;
    },
  };
}

test('one manager runs independent windows with their own geometry, state file and exit state', async () => {
  const dir = tempDir();
  const helperPath = path.join(dir, 'fake.exe');
  fs.writeFileSync(helperPath, 'placeholder');
  const { spawnImpl, children } = fakeSpawner();
  const prefs = {
    follow: { x: 11, y: 22, collapsed: false },
    'pin:a': { x: 33, y: 44, collapsed: true },
  };
  const saved = [];
  const exits = [];
  const manager = createOverlayManager({
    helperPath,
    getLang: () => 'zh',
    spawnImpl,
    platform: 'win32',
    runtimeDir: path.join(dir, 'runtime'),
    getWindowState: key => prefs[key] ?? null,
    onWindowState: (key, value) => { saved.push([key, value]); prefs[key] = { ...value }; },
    onExit: (key, info) => exits.push([key, info.reason]),
  });

  let result = await manager.start('follow', payload(1));
  assert.equal(result.ok, true);
  assert.deepEqual(result.workArea, { x: 0, y: 0, width: 1440, height: 852 });
  assert.equal(result.width, 440);
  result = await manager.start('pin:a', payload(1));
  assert.equal(result.ok, true);
  assert.equal(children.length, 2);
  assert.equal(manager.isRunning('follow'), true);
  assert.equal(manager.isRunning('pin:a'), true);
  assert.notEqual(manager.getHelperPid('follow'), manager.getHelperPid('pin:a'));
  assert.equal(children[0].args[children[0].args.indexOf('--start-x') + 1], '11');
  assert.equal(children[1].args[children[1].args.indexOf('--start-x') + 1], '33');
  assert.equal(children[1].args[children[1].args.indexOf('--start-collapsed') + 1], '1');
  assert.deepEqual(manager.keys().sort(), ['follow', 'pin:a']);

  assert.equal(manager.writeState('follow', payload(7)), true);
  assert.equal(JSON.parse(fs.readFileSync(children[0].args[0], 'utf8')).updatedAt, 7);
  assert.equal(JSON.parse(fs.readFileSync(children[1].args[0], 'utf8')).updatedAt, 1);
  assert.equal(manager.writeState('missing', payload(7)), false);

  // A prefs line from one window is attributed to that key only.
  children[0].child.stdout.write(`${JSON.stringify({ type: 'prefs', x: 333, y: 444, collapsed: true })}\n`);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(saved, [['follow', { x: 333, y: 444, collapsed: true }]]);

  // Crash the follow helper; the pinned window must keep running.
  children[0].child.exitCode = 1;
  children[0].child.emit('close', 1, null);
  assert.equal(manager.isRunning('follow'), false);
  assert.equal(manager.isRunning('pin:a'), true);
  assert.equal(manager.getFault('follow').code, FAULT_EXIT);
  assert.equal(manager.getFault('pin:a'), null);
  assert.deepEqual(exits, [['follow', 'crashed']]);

  // Retry via restart: fault clears, a fresh helper takes a fresh state file.
  result = await manager.restart('follow', payload(9));
  assert.equal(result.ok, true);
  assert.equal(manager.isRunning('follow'), true);
  assert.equal(manager.getFault('follow'), null);
  assert.equal(children.length, 3);
  assert.notEqual(children[2].args[0], children[0].args[0]);
  assert.equal(children[2].args[children[2].args.indexOf('--start-x') + 1], '333');

  manager.stop('pin:a');
  assert.equal(manager.isRunning('pin:a'), false);
  assert.deepEqual(manager.keys(), ['follow']);

  // A user-close notification reaches the manager's callback with the key.
  children[2].child.stdout.write(`${JSON.stringify({ type: 'user-close' })}\n`);
  children[2].child.exitCode = 0;
  children[2].child.emit('close', 0, null);
  assert.equal(manager.isRunning('follow'), false);
  assert.equal(manager.getFault('follow'), null);
  assert.deepEqual(exits[exits.length - 1], ['follow', 'user']);

  manager.dispose();
  assert.deepEqual(manager.keys(), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
