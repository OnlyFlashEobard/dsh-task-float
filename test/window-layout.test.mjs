import test from 'node:test';
import assert from 'node:assert/strict';
import {
  arrangeSlots,
  cardSize,
  nextFreeSlot,
  normalizeScale,
  normalizeWorkArea,
  rectanglesOverlap,
} from '../lib/window-layout.js';

// The same 1440x900 screen (852 working height) the native helper clamps to.
const AREA = { x: 0, y: 0, width: 1440, height: 852 };

test('logical card metrics scale with the reported DPI factor', () => {
  assert.deepEqual(cardSize(1), { width: 440, height: 166 });
  assert.deepEqual(cardSize(1.25), { width: 550, height: 208 });
  assert.deepEqual(cardSize(0), { width: 440, height: 166 });
  assert.equal(normalizeScale(undefined), 1);
  assert.equal(normalizeScale(1.5), 1.5);
});

test('work-area validation rejects incomplete or empty rectangles', () => {
  assert.deepEqual(normalizeWorkArea(AREA), AREA);
  assert.equal(normalizeWorkArea(null), null);
  assert.equal(normalizeWorkArea({ x: 0, y: 0, width: 0, height: 100 }), null);
  assert.equal(normalizeWorkArea({ x: 0, y: 0, width: '1440', height: 852 }), null);
});

test('arrangeSlots fills columns right-to-left and rows top-to-bottom', () => {
  const slots = arrangeSlots({ count: 5, workArea: AREA, scale: 1 });
  assert.equal(slots.length, 5);
  assert.deepEqual(slots[0], { x: 976, y: 24 });
  assert.deepEqual(slots[1], { x: 976, y: 206 });
  assert.deepEqual(slots[3], { x: 976, y: 570 });
  assert.deepEqual(slots[4], { x: 520, y: 24 });
});

test('arrangeSlots clamps and cascades beyond one full grid', () => {
  // 3 columns x 4 rows at this scale = 12 slots; the 13th starts a cascaded layer.
  const slots = arrangeSlots({ count: 13, workArea: AREA, scale: 1 });
  assert.equal(slots.length, 13);
  assert.equal(slots[12].x, slots[0].x - 14);
  assert.equal(slots[12].y, slots[0].y + 14);
  assert.deepEqual(arrangeSlots({ count: 2, workArea: null, scale: 1 }), []);
  assert.deepEqual(arrangeSlots({ count: 0, workArea: AREA, scale: 1 }), []);
});

test('nextFreeSlot picks the first slot clear of every occupied rectangle', () => {
  assert.deepEqual(nextFreeSlot({ workArea: AREA, scale: 1, occupied: [] }), { x: 976, y: 24 });
  assert.deepEqual(nextFreeSlot({
    workArea: AREA,
    scale: 1,
    occupied: [{ x: 976, y: 24, width: 440, height: 166 }],
  }), { x: 976, y: 206 });

  // The helper's default bottom-right window blocks the fourth row of the
  // right column, so the next window opens at the top of the next column.
  const third = nextFreeSlot({
    workArea: AREA,
    scale: 1,
    occupied: [
      { x: 976, y: 24, width: 440, height: 166 },
      { x: 976, y: 206, width: 440, height: 166 },
      { x: 976, y: 388, width: 440, height: 166 },
      { x: 976, y: 662, width: 440, height: 166 },
    ],
  });
  assert.deepEqual(third, { x: 520, y: 24 });
});

test('nextFreeSlot returns null when every grid slot is occupied', () => {
  const occupied = arrangeSlots({ count: 12, workArea: AREA, scale: 1 })
    .map(slot => ({ ...slot, width: 440, height: 166 }));
  assert.equal(nextFreeSlot({ workArea: AREA, scale: 1, occupied }), null);
  assert.equal(nextFreeSlot({ workArea: null, scale: 1, occupied: [] }), null);
});

test('overlap is strict: touching edges do not collide', () => {
  const a = { x: 0, y: 0, width: 10, height: 10 };
  assert.equal(rectanglesOverlap(a, { x: 10, y: 0, width: 10, height: 10 }), false);
  assert.equal(rectanglesOverlap(a, { x: 9, y: 0, width: 10, height: 10 }), true);
  assert.equal(rectanglesOverlap(a, { x: 0, y: 10, width: 10, height: 10 }), false);
});
