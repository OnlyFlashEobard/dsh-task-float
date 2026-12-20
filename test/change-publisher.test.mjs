import test from 'node:test';
import assert from 'node:assert/strict';
import { createChangePublisher } from '../lib/change-publisher.js';

test('change publisher is change-driven, throttles, ignores updatedAt, and stops cleanly', () => {
  let now = 1000;
  let sequence = 0;
  const timeouts = new Map();
  const tickers = new Map();
  const writes = [];
  const state = { label: 'A', elapsed: 0 };
  let active = false;
  const publisher = createChangePublisher({
    buildPayload: timestamp => ({ updatedAt: timestamp, label: state.label, elapsed: state.elapsed }),
    write: payload => {
      writes.push(payload);
      return true;
    },
    isActive: () => active,
    now: () => now,
    setTimer: (fn, ms) => {
      const id = ++sequence;
      timeouts.set(id, { fn, ms });
      return id;
    },
    clearTimer: id => timeouts.delete(id),
    setTicker: (fn, ms) => {
      const id = ++sequence;
      tickers.set(id, { fn, ms });
      return id;
    },
    clearTicker: id => tickers.delete(id),
  });

  publisher.start();
  assert.equal(writes.length, 1);
  assert.equal(tickers.size, 1);
  assert.equal(publisher.writeNow(false), false);
  now = 1400;
  assert.equal(publisher.writeNow(false), false, 'changed updatedAt alone must not write');
  now = 1600;
  state.label = 'B';
  assert.equal(publisher.writeNow(false), true);
  assert.equal(writes.length, 2);
  assert.equal(writes[1].updatedAt, 1600);

  const tick = () => [...tickers.values()][0].fn();
  active = false;
  state.label = 'C';
  now = 2000;
  tick();
  assert.equal(writes.length, 2, 'an inactive ticker never writes');
  active = true;
  now = 2500;
  tick();
  assert.equal(writes.length, 3);
  now = 3000;
  tick();
  assert.equal(writes.length, 3, 'unchanged running payload is not rewritten');
  state.elapsed = 1;
  now = 3500;
  tick();
  assert.equal(writes.length, 4);

  now = 4000;
  state.label = 'D';
  publisher.notify({ delay: 100, minGap: 0 });
  assert.equal(timeouts.size, 1);
  assert.equal([...timeouts.values()][0].ms, 100);
  const timer = [...timeouts.values()][0];
  timeouts.clear();
  timer.fn();
  assert.equal(writes.length, 5);
  assert.equal(timeouts.size, 0);

  now = 4200;
  state.label = 'E';
  publisher.notify({ delay: 0, minGap: 180 });
  assert.equal(timeouts.size, 1);
  publisher.notify({ delay: 50, minGap: 180 });
  assert.equal(timeouts.size, 1, 'a later notification keeps the earlier timer');
  timeouts.clear();
  publisher.stop();
  assert.equal(tickers.size, 0);
  assert.equal(publisher.writeNow(), false);
  assert.equal(timeouts.size, 0);
  assert.equal(writes.length, 5);
});
