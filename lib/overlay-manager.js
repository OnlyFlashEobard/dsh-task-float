/**
 * Owns one overlay supervisor per window key.
 *
 * A key is `follow` for the automatic follow window or `pin:<sessionId>` for a
 * session's dedicated window. Each supervisor still owns exactly one native
 * helper process; the manager only routes per-key state callbacks and keeps
 * every window's lifecycle independent (one crash never stops its siblings).
 */

import { createOverlaySupervisor } from './overlay-supervisor.js';

export function createOverlayManager(options = {}) {
  const {
    createSupervisor = createOverlaySupervisor,
    getWindowState,
    onWindowState,
    onExit,
    ...shared
  } = options;
  const supervisors = new Map();

  function ensure(key) {
    let supervisor = supervisors.get(key);
    if (supervisor) return supervisor;
    supervisor = createSupervisor({
      ...shared,
      getWindowState: () => (typeof getWindowState === 'function' ? getWindowState(key) : null),
      onWindowState: prefs => {
        if (typeof onWindowState === 'function') onWindowState(key, prefs);
      },
      onExit: info => {
        if (typeof onExit === 'function') onExit(key, info);
      },
    });
    supervisors.set(key, supervisor);
    return supervisor;
  }

  async function start(key, payload) {
    return ensure(key).start(payload);
  }

  /** Stop the current helper (if any) and start a fresh one with new geometry. */
  async function restart(key, payload) {
    const supervisor = ensure(key);
    supervisor.stop();
    return supervisor.start(payload);
  }

  function stop(key) {
    const supervisor = supervisors.get(key);
    if (!supervisor) return;
    supervisors.delete(key);
    try {
      supervisor.dispose();
    } catch {
      // Disposal is best effort.
    }
  }

  function writeState(key, payload) {
    const supervisor = supervisors.get(key);
    return supervisor ? supervisor.writeState(payload) : false;
  }

  function isRunning(key) {
    return supervisors.get(key)?.isRunning() === true;
  }

  function getFault(key) {
    return supervisors.get(key)?.getFault() ?? null;
  }

  function getHelperPid(key) {
    return supervisors.get(key)?.getHelperPid() ?? null;
  }

  function keys() {
    return [...supervisors.keys()];
  }

  function dispose() {
    for (const supervisor of [...supervisors.values()]) {
      try {
        supervisor.dispose();
      } catch {
        // Disposal is best effort.
      }
    }
    supervisors.clear();
  }

  return {
    start,
    restart,
    stop,
    writeState,
    isRunning,
    getFault,
    getHelperPid,
    keys,
    dispose,
  };
}
