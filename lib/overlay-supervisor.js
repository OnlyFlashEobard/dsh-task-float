/**
 * Owns the lifetime of the native Task float helper process.
 *
 * The helper reports ready/error/crash/user-close/window-preferences as
 * newline-delimited JSON on stdout. This avoids giving the helper filesystem
 * write permissions outside the state file's directory and gives startup a
 * bounded, trustworthy handshake.
 */

import { spawn as nodeSpawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const FAULT_START = 'overlay-start-failed';
export const FAULT_EXIT = 'overlay-exited';

export function defaultPreferencesPath(env = process.env, platform = process.platform) {
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || env.APPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'dsh-task-float', 'preferences.json');
  }
  const base = env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(base, 'dsh-task-float', 'preferences.json');
}

export function createOverlaySupervisor({
  helperPath,
  getLang = () => 'zh',
  getWindowState = () => null,
  onWindowState = null,
  readyTimeoutMs = 4000,
  spawnImpl = nodeSpawn,
  platform = process.platform,
  onExit = null,
  runtimeDir = null,
}) {
  let overlay = null;
  let starting = null;
  let fault = null;
  let disposed = false;
  let sequence = 0;

  const zh = () => getLang() !== 'en';
  const msg = (zhText, enText) => (zh() ? zhText : enText);

  function setFault(code, message) {
    fault = { code, message };
  }

  function clearFault() {
    fault = null;
  }

  function getFault() {
    return fault ? { ...fault } : null;
  }

  function isRunning() {
    return Boolean(overlay && overlay.ready && !overlay.exited);
  }

  function getHelperPid() {
    return overlay?.child?.pid ?? null;
  }

  function cleanup(entry) {
    if (!entry) return;
    for (const file of [entry.statePath, entry.tmpPath]) {
      try {
        fs.rmSync(file, { force: true });
      } catch {
        // A missing or locked temp file is harmless.
      }
    }
  }

  function writeState(payload) {
    if (!overlay || !overlay.ready || overlay.exited) return false;
    const text = JSON.stringify(payload);
    try {
      fs.writeFileSync(overlay.tmpPath, text, 'utf8');
      fs.renameSync(overlay.tmpPath, overlay.statePath);
      return true;
    } catch {
      try {
        fs.writeFileSync(overlay.statePath, text, 'utf8');
        return true;
      } catch {
        return false;
      }
    }
  }

  function writeInitialState(entry, payload) {
    const text = JSON.stringify(payload);
    try {
      fs.writeFileSync(entry.tmpPath, text, 'utf8');
      fs.renameSync(entry.tmpPath, entry.statePath);
      return true;
    } catch {
      try {
        fs.writeFileSync(entry.statePath, text, 'utf8');
        return true;
      } catch {
        return false;
      }
    }
  }

  function stop() {
    const entry = overlay;
    overlay = null;
    if (!entry) return;
    entry.expectedStop = true;
    cleanup(entry);
    try {
      if (entry.child && entry.child.exitCode === null) entry.child.kill();
    } catch {
      // Already closed.
    }
  }

  async function start(initialPayload) {
    if (disposed) {
      const message = msg('插件已停用。', 'The plugin was disabled.');
      setFault(FAULT_START, message);
      return { ok: false, code: FAULT_START, message };
    }
    if (overlay && overlay.ready) return { ok: true, pid: overlay.child?.pid ?? null };
    if (starting) return starting;

    clearFault();

    if (platform !== 'win32') {
      const message = msg('任务悬浮窗目前仅支持 Windows 桌面版。', 'Task float is currently available on the Windows desktop app only.');
      setFault(FAULT_START, message);
      return { ok: false, code: FAULT_START, message };
    }
    if (!fs.existsSync(helperPath)) {
      const message = msg('悬浮窗组件缺失，请重新安装插件。', 'The Task float helper is missing; please reinstall the plugin.');
      setFault(FAULT_START, message);
      return { ok: false, code: FAULT_START, message };
    }

    sequence += 1;
    let stateDir;
    try {
      stateDir = runtimeDir || path.join(os.tmpdir(), 'dsh-task-float');
      fs.mkdirSync(stateDir, { recursive: true });
    } catch (error) {
      const message = msg(`无法创建悬浮窗状态目录：${error?.message || error}`, `Could not create the Task float state directory: ${error?.message || error}`);
      setFault(FAULT_START, message);
      return { ok: false, code: FAULT_START, message };
    }

    const suffix = `${process.pid}-${sequence}-${crypto.randomBytes(4).toString('hex')}`;
    const entry = {
      child: null,
      ready: false,
      exited: false,
      expectedStop: false,
      userClosed: false,
      crashMessage: '',
      statePath: path.join(stateDir, `state-${suffix}.json`),
      tmpPath: path.join(stateDir, `state-${suffix}.json.tmp`),
    };

    if (!writeInitialState(entry, initialPayload)) {
      cleanup(entry);
      const message = msg('无法写入悬浮窗初始状态。', 'Could not write the initial Task float state.');
      setFault(FAULT_START, message);
      return { ok: false, code: FAULT_START, message };
    }

    const args = [entry.statePath, '--host-pid', String(process.pid)];
    let windowState = null;
    try {
      windowState = typeof getWindowState === 'function' ? getWindowState() : null;
    } catch {
      windowState = null;
    }
    if (windowState && Number.isFinite(windowState.x) && Number.isFinite(windowState.y) && typeof windowState.collapsed === 'boolean') {
      args.push(
        '--start-x', String(Math.trunc(windowState.x)),
        '--start-y', String(Math.trunc(windowState.y)),
        '--start-collapsed', windowState.collapsed ? '1' : '0',
      );
    }

    let child;
    try {
      child = spawnImpl(helperPath, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (error) {
      cleanup(entry);
      const message = msg(`无法启动悬浮窗：${error?.message || error}`, `Could not start Task float: ${error?.message || error}`);
      setFault(FAULT_START, message);
      return { ok: false, code: FAULT_START, message };
    }
    entry.child = child;
    overlay = entry;

    const promise = new Promise(resolve => {
      let settled = false;
      let readyTimer = null;
      let buffer = '';

      function finish(result) {
        if (settled) return;
        settled = true;
        if (readyTimer !== null) clearTimeout(readyTimer);
        resolve(result);
      }

      function failStart(message) {
        entry.expectedStop = true;
        if (overlay === entry) overlay = null;
        cleanup(entry);
        try {
          if (child.exitCode === null) child.kill();
        } catch {
          // Already exited.
        }
        setFault(FAULT_START, message);
        finish({ ok: false, code: FAULT_START, message });
      }

      function receiveControl(message) {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'ready') {
          if (entry.ready || entry.exited || entry.expectedStop || overlay !== entry) return;
          entry.ready = true;
          // Optional screen geometry reported by the helper (newer builds). A
          // helper that predates these fields still starts normally; the host
          // then simply cannot auto-arrange until it gets a geometry report.
          const result = {
            ok: true,
            pid: child.pid,
            hwnd: typeof message.hwnd === 'number' ? message.hwnd : null,
          };
          if (Number.isFinite(message.workX) && Number.isFinite(message.workY)
            && Number.isFinite(message.workW) && Number.isFinite(message.workH)
            && message.workW > 0 && message.workH > 0) {
            result.workArea = {
              x: Math.trunc(message.workX),
              y: Math.trunc(message.workY),
              width: Math.trunc(message.workW),
              height: Math.trunc(message.workH),
            };
          }
          if (Number.isFinite(message.scale) && message.scale > 0) result.scale = message.scale;
          if (Number.isFinite(message.width) && message.width > 0) result.width = Math.trunc(message.width);
          if (Number.isFinite(message.height) && message.height > 0) result.height = Math.trunc(message.height);
          if (Number.isFinite(message.x)) result.x = Math.trunc(message.x);
          if (Number.isFinite(message.y)) result.y = Math.trunc(message.y);
          if (typeof message.collapsed === 'boolean') result.collapsed = message.collapsed;
          finish(result);
          return;
        }
        if (message.type === 'error' || message.type === 'crashed') {
          const detail = typeof message.message === 'string' && message.message ? message.message : msg('未知错误', 'unknown error');
          entry.crashMessage = detail;
          if (!entry.ready && !settled) {
            failStart(msg(`悬浮窗启动失败：${detail}`, `Task float failed to start: ${detail}`));
          }
          return;
        }
        if (message.type === 'user-close') {
          entry.userClosed = true;
          return;
        }
        if (message.type === 'prefs') {
          if (typeof onWindowState === 'function'
            && Number.isFinite(message.x) && Number.isFinite(message.y)
            && typeof message.collapsed === 'boolean') {
            try {
              onWindowState({ x: Math.trunc(message.x), y: Math.trunc(message.y), collapsed: message.collapsed });
            } catch {
              // Preference persistence must not affect the helper's lifecycle.
            }
          }
        }
      }

      const stdout = child.stdout;
      if (stdout) {
        stdout.setEncoding?.('utf8');
        stdout.on('data', chunk => {
          buffer += String(chunk);
          let newline;
          while ((newline = buffer.indexOf('\n')) >= 0) {
            const line = buffer.slice(0, newline).trim();
            buffer = buffer.slice(newline + 1);
            if (!line) continue;
            try {
              receiveControl(JSON.parse(line));
            } catch {
              // Ignore a malformed diagnostic line; the ready timeout still applies.
            }
          }
          if (buffer.length > 65536) buffer = '';
        });
        stdout.on('error', () => {});
      }

      child.once('error', error => {
        if (settled) return;
        const message = msg(`无法启动悬浮窗：${error?.message || error}`, `Could not start Task float: ${error?.message || error}`);
        failStart(message);
      });

      child.once('close', (code, signal) => {
        entry.exited = true;
        const wasReady = entry.ready;
        const expected = entry.expectedStop;
        const userClosed = entry.userClosed;
        if (overlay === entry) overlay = null;
        cleanup(entry);

        if (!wasReady) {
          if (settled) return;
          if (expected) {
            finish({ ok: false, code: FAULT_START, message: msg('悬浮窗启动已取消。', 'Task float start was cancelled.') });
            return;
          }
          const detail = entry.crashMessage
            || (userClosed ? msg('窗口在就绪前关闭。', 'The window closed before it was ready.') : `exit code ${code ?? signal ?? 'unknown'}`);
          const message = msg(`悬浮窗启动失败：${detail}`, `Task float failed to start: ${detail}`);
          setFault(FAULT_START, message);
          finish({ ok: false, code: FAULT_START, message });
          return;
        }

        if (expected || disposed) return;
        if (userClosed) {
          clearFault();
          if (typeof onExit === 'function') onExit({ reason: 'user' });
          return;
        }
        const detail = entry.crashMessage || `exit code ${code ?? signal ?? 'unknown'}`;
        const message = msg(`悬浮窗意外退出：${detail}`, `Task float exited unexpectedly: ${detail}`);
        setFault(FAULT_EXIT, message);
        if (typeof onExit === 'function') onExit({ reason: 'crashed', fault: getFault() });
      });

      readyTimer = setTimeout(() => {
        if (settled) return;
        failStart(msg(
          `悬浮窗启动超时（${Math.round(readyTimeoutMs / 100) / 10} 秒内未就绪），请重试。`,
          `Task float timed out before it was ready (${Math.round(readyTimeoutMs / 100) / 10}s). Please retry.`,
        ));
      }, readyTimeoutMs);
    });

    starting = promise;
    try {
      return await promise;
    } finally {
      if (starting === promise) starting = null;
    }
  }

  function dispose() {
    disposed = true;
    stop();
  }

  return {
    start,
    stop,
    dispose,
    writeState,
    isRunning,
    getFault,
    getHelperPid,
  };
}
