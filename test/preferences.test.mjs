import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  createPreferenceStore,
  MAX_SELECTED_PREFERENCES,
  MAX_WINDOW_PREFERENCES,
  PREFERENCES_VERSION,
} from '../lib/preferences.js';

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-task-float-prefs-'));
  return { dir, file: path.join(dir, 'preferences.json') };
}

test('saves and reads geometry per window key and survives a new store instance', () => {
  const { dir, file } = tempFile();
  try {
    const store = createPreferenceStore(file);
    assert.equal(store.read('follow'), null);
    assert.equal(store.save('follow', { x: 10.7, y: 20.2, collapsed: true }), true);
    assert.equal(store.save('pin:a', { x: 300, y: 400, collapsed: false }), true);
    assert.equal(store.save('pin:b', { x: -50, y: 120, collapsed: true }), true);
    assert.deepEqual(store.read('follow'), { x: 10, y: 20, collapsed: true });
    assert.deepEqual(store.read('pin:a'), { x: 300, y: 400, collapsed: false });
    assert.deepEqual(Object.keys(store.list()).sort(), ['follow', 'pin:a', 'pin:b']);

    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(raw.version, PREFERENCES_VERSION);
    assert.deepEqual(raw.windows['pin:b'], { x: -50, y: 120, collapsed: true });

    const reopened = createPreferenceStore(file);
    assert.deepEqual(reopened.read('pin:a'), { x: 300, y: 400, collapsed: false });
    assert.equal(reopened.remove('pin:a'), true);
    assert.equal(readRaw(file).windows['pin:a'], undefined);
    assert.equal(createPreferenceStore(file).read('pin:b').collapsed, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function readRaw(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

test('a version-1 file migrates to the follow window and upgrades on next save', () => {
  const { dir, file } = tempFile();
  try {
    fs.writeFileSync(file, JSON.stringify({ version: 1, x: 111, y: 222, collapsed: true }), 'utf8');
    const store = createPreferenceStore(file);
    assert.deepEqual(store.read('follow'), { x: 111, y: 222, collapsed: true });
    assert.equal(store.read('pin:any'), null);
    // Legacy one-argument save still targets the follow window.
    assert.equal(store.save({ x: 5, y: 6, collapsed: false }), true);
    const raw = readRaw(file);
    assert.equal(raw.version, PREFERENCES_VERSION);
    assert.deepEqual(raw.windows.follow, { x: 5, y: 6, collapsed: false });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('invalid entries are dropped individually and malformed files read as empty', () => {
  const { dir, file } = tempFile();
  try {
    fs.writeFileSync(file, JSON.stringify({
      version: 2,
      windows: {
        follow: { x: 1, y: 2, collapsed: false },
        bad1: { x: '1', y: 2, collapsed: false },
        bad2: { x: 1, y: 2, collapsed: 'no' },
        bad3: null,
      },
    }), 'utf8');
    const store = createPreferenceStore(file);
    assert.deepEqual(store.read('follow'), { x: 1, y: 2, collapsed: false });
    assert.equal(store.read('bad1'), null);
    assert.equal(store.read('bad2'), null);
    assert.deepEqual(Object.keys(store.list()), ['follow']);

    fs.writeFileSync(file, '{not json', 'utf8');
    const broken = createPreferenceStore(file);
    assert.equal(broken.read('follow'), null);
    assert.deepEqual(broken.list(), {});
    assert.equal(broken.save('pin:x', { x: 1, y: 2, collapsed: false }), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the preference map is pruned beyond its cap without evicting follow or the newest key', () => {
  const { dir, file } = tempFile();
  try {
    const store = createPreferenceStore(file);
    store.save('follow', { x: 0, y: 0, collapsed: false });
    for (let index = 0; index < MAX_WINDOW_PREFERENCES + 5; index++) {
      store.save(`pin:${index}`, { x: index, y: index, collapsed: false });
    }
    const keys = Object.keys(store.list());
    assert.equal(keys.length, MAX_WINDOW_PREFERENCES);
    assert.ok(keys.includes('follow'));
    assert.ok(keys.includes(`pin:${MAX_WINDOW_PREFERENCES + 4}`));
    assert.equal(store.read('pin:0'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('selected session ids persist, dedupe, validate, and are capped', () => {
  const { dir, file } = tempFile();
  try {
    const store = createPreferenceStore(file);
    assert.deepEqual(store.readSelected(), []);
    assert.equal(store.saveSelected(['s1', 's2', 's1', 7, '', null, 's3']), true);
    assert.deepEqual(store.readSelected(), ['s1', 's2', 's3']);
    const raw = readRaw(file);
    assert.deepEqual(raw.selected, ['s1', 's2', 's3']);
    assert.equal(raw.version, PREFERENCES_VERSION);
    // Persisted window geometry is unaffected by a selection write.
    assert.equal(store.save('follow', { x: 9, y: 8, collapsed: false }), true);
    assert.equal(createPreferenceStore(file).read('follow').x, 9);

    // A new store reads the persisted selection back.
    const reopened = createPreferenceStore(file);
    assert.deepEqual(reopened.readSelected(), ['s1', 's2', 's3']);

    // Saving beyond the cap keeps the earliest ids only and never breaks JSON.
    const many = Array.from({ length: MAX_SELECTED_PREFERENCES + 5 }, (_, index) => `pin-${index}`);
    assert.equal(reopened.saveSelected(many), true);
    const capped = createPreferenceStore(file).readSelected();
    assert.equal(capped.length, MAX_SELECTED_PREFERENCES);
    assert.equal(capped[0], 'pin-0');
    assert.equal(capped[capped.length - 1], `pin-${MAX_SELECTED_PREFERENCES - 1}`);

    // Clearing the selection persists an empty array.
    assert.equal(reopened.saveSelected([]), true);
    assert.deepEqual(createPreferenceStore(file).readSelected(), []);
    // A non-array is refused without changing the stored selection.
    assert.equal(reopened.saveSelected('not-an-array'), false);
    assert.deepEqual(reopened.readSelected(), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
