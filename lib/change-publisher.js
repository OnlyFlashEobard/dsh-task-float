/**
 * Change-driven publisher for the native overlay state file.
 *
 * - No periodic writes while the visible task is stable (completed/error/idle).
 * - Structural events are coalesced and written at most a few times a second.
 * - Streaming chunks are throttled to about 1 Hz.
 * - While any task is running, a 500 ms ticker writes only when the rendered
 *   content actually changed (normally the elapsed-time text, about 1 Hz).
 */

function coreOf(payload) {
  const { updatedAt: _updatedAt, ...core } = payload;
  return JSON.stringify(core);
}

export function createChangePublisher({
  buildPayload,
  write,
  isActive = () => true,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
  setTicker = setInterval,
  clearTicker = clearInterval,
  tickMs = 500,
}) {
  let running = false;
  let lastCore = null;
  let lastWrittenAt = 0;
  let pending = null;
  let pendingAt = 0;
  let ticker = null;
  let writes = 0;

  function writeNow(force = false) {
    if (!running) return false;
    const timestamp = now();
    const payload = buildPayload(timestamp);
    const core = coreOf(payload);
    if (!force && core === lastCore) return false;
    if (write(payload) === false) return false;
    lastCore = core;
    lastWrittenAt = timestamp;
    writes += 1;
    return true;
  }

  function notify({ delay = 40, minGap = 180 } = {}) {
    if (!running) return;
    const timestamp = now();
    const due = Math.max(timestamp + Math.max(0, delay), lastWrittenAt + Math.max(0, minGap));
    if (pending !== null && pendingAt <= due) return;
    if (pending !== null) clearTimer(pending);
    pendingAt = due;
    pending = setTimer(() => {
      pending = null;
      pendingAt = 0;
      writeNow(false);
    }, Math.max(0, due - timestamp));
  }

  function start() {
    if (running) return;
    running = true;
    lastCore = null;
    lastWrittenAt = 0;
    writeNow(true);
    ticker = setTicker(() => {
      if (!running) return;
      if (isActive()) writeNow(false);
    }, tickMs);
    ticker?.unref?.();
  }

  function stop() {
    running = false;
    if (pending !== null) {
      clearTimer(pending);
      pending = null;
      pendingAt = 0;
    }
    if (ticker !== null) {
      clearTicker(ticker);
      ticker = null;
    }
    lastCore = null;
    lastWrittenAt = 0;
  }

  return {
    start,
    stop,
    notify,
    writeNow,
    isRunning: () => running,
    stats: () => ({ writes }),
  };
}
