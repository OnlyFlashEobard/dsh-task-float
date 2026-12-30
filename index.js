/**
 * Host half of dsh-task-float.
 *
 * Folds live DSH agent/session activity into compact overlay payloads and owns
 * the window fleet: one `follow` window that follows the task needing the most
 * attention, plus one pinned window per session (`pin:<sessionId>`). Every
 * window is its own native helper process managed by the overlay manager, with
 * its own change-driven publisher and its own persisted geometry.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChangePublisher } from './lib/change-publisher.js';
import { createOverlayManager } from './lib/overlay-manager.js';
import { createPreferenceStore } from './lib/preferences.js';
import { defaultPreferencesPath } from './lib/overlay-supervisor.js';
import {
  applyAgentStatus,
  applyStreamFrame,
  applyTaskEvent,
  buildListState,
  buildOverlayState,
  buildStatusValue,
  createTaskRecord,
  isTaskActive,
} from './lib/task-state.js';
import { arrangeSlots, cardSize, nextFreeSlot, normalizeWorkArea } from './lib/window-layout.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = path.join(HERE, 'native', 'TaskFloatOverlay.exe');
const ROUTE_PATH = '/api/dsh-task-float';

const FOLLOW_KEY = 'follow';
const PIN_PREFIX = 'pin:';
export const MAX_WINDOWS = 8;
export const MAX_LIST_SELECTED = 8;

export const inject = ['agents', 'connection'];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asErrorText(error) {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown error';
}

function normalizeLocale(value) {
  return typeof value === 'string' && value.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

export function apply(ctx, config = {}) {
  // `list` (default): one window listing every task. `windows`: the earlier
  // one-dedicated-window-per-session fleet with a follow window.
  const mode = config.mode === 'windows' ? 'windows' : 'list';
  let lang = 'zh';
  let records = new Map();
  let disposed = false;
  /** @type {Map<string, {key: string, kind: 'follow'|'pin', sessionId: string|null, screen: object|null, publisher: object|null}>} */
  const windows = new Map();

  function msg(zhText, enText) {
    return lang === 'en' ? enText : zhText;
  }

  function pinKey(sessionId) {
    return PIN_PREFIX + sessionId;
  }

  function hasRunningTask() {
    for (const record of records.values()) {
      if (isTaskActive(record)) return true;
    }
    return false;
  }

  const preferences = createPreferenceStore(config.preferencesPath || defaultPreferencesPath());
  // list mode: the sessions the user explicitly chose to show. The set
  // persists across reloads/restarts through the preferences file.
  const selectedSessions = new Set(preferences.readSelected());

  const manager = createOverlayManager({
    helperPath: config.helperPath || HELPER_PATH,
    getLang: () => lang,
    getWindowState: key => preferences.read(key),
    onWindowState: (key, prefs) => { preferences.save(key, prefs); },
    onExit: (key, info) => { handleWindowExit(key, info); },
  });

  // --- window fleet -------------------------------------------------------

  function createWindowEntry(kind, sessionId = null) {
    const key = kind === 'follow' ? FOLLOW_KEY : pinKey(sessionId);
    let win = windows.get(key);
    if (win) return win;
    win = { key, kind, sessionId: kind === 'pin' ? sessionId : null, screen: null, publisher: null };
    win.publisher = createChangePublisher({
      buildPayload: now => buildWindowPayload(win, now),
      write: payload => manager.writeState(win.key, payload),
      isActive: hasRunningTask,
    });
    windows.set(key, win);
    return win;
  }

  function buildWindowPayload(win, now = Date.now()) {
    normalizeWindows();
    if (mode === 'list') {
      const zh = lang !== 'en';
      return buildListState({
        records,
        selectedIds: selectedSessions,
        lang,
        now,
        maxItems: MAX_LIST_SELECTED,
        emptyTitle: zh ? '还没有选中的任务' : 'No tasks selected yet',
        emptyHint: zh
          ? '在会话标题栏点击「在悬浮窗显示」，选择要放进列表的会话。'
          : 'Click "Show in float" in a session header to add it to the list.',
      });
    }
    if (win.kind === 'pin') {
      // A pinned window shows exactly one session and no aggregate of others.
      return buildOverlayState({ records, focusId: win.sessionId, lang, now, showOthers: false });
    }
    return buildOverlayState({ records, focusId: null, lang, now });
  }

  function removeWindow(key) {
    const win = windows.get(key);
    if (!win) return;
    windows.delete(key);
    try {
      win.publisher.stop();
    } catch {
      // Publisher cleanup is best effort.
    }
    manager.stop(key);
  }

  /** Close pinned windows whose session record is gone (agent disposed). */
  function normalizeWindows() {
    for (const win of [...windows.values()]) {
      if (win.kind === 'pin' && !records.has(win.sessionId)) removeWindow(win.key);
    }
  }

  function handleWindowExit(key, info) {
    const win = windows.get(key);
    if (!win) return;
    win.publisher.stop();
    // A user close retires that window; a crash keeps the entry so the entry
    // button can offer a retry. Closing it by the window's × never faults.
    if (info && info.reason === 'user') removeWindow(key);
  }

  function notifyChange(kind = 'structural') {
    const options = kind === 'stream' ? { delay: 650, minGap: 1000 } : { delay: 40, minGap: 180 };
    for (const win of windows.values()) win.publisher.notify(options);
  }

  // --- screen geometry & placement ---------------------------------------

  function rememberScreen(win, started) {
    if (!win || !started || !started.ok) return;
    const workArea = normalizeWorkArea(started.workArea);
    const scale = typeof started.scale === 'number' && Number.isFinite(started.scale) && started.scale > 0
      ? started.scale
      : null;
    if (workArea && scale !== null) {
      const width = Number.isFinite(started.width) && started.width > 0
        ? Math.trunc(started.width)
        : cardSize(scale).width;
      win.screen = { workArea, scale, width };
    }
    // The helper reports its real (clamped) bounds in ready. Recording them
    // right away keeps later placement decisions from overlapping a window no
    // one has dragged yet.
    if (Number.isFinite(started.x) && Number.isFinite(started.y)) {
      const prev = preferences.read(win.key);
      const collapsed = typeof started.collapsed === 'boolean' ? started.collapsed : prev?.collapsed === true;
      preferences.save(win.key, { x: started.x, y: started.y, collapsed });
    }
  }

  function screenInfo() {
    for (const win of windows.values()) {
      if (win.screen) return win.screen;
    }
    return null;
  }

  function occupiedRects(excludeKey) {
    const info = screenInfo();
    const size = cardSize(info ? info.scale : 1);
    const rects = [];
    for (const win of windows.values()) {
      if (win.key === excludeKey) continue;
      const pref = preferences.read(win.key);
      if (!pref) continue;
      rects.push({
        x: pref.x,
        y: pref.y,
        width: win.screen ? win.screen.width : size.width,
        height: size.height,
      });
    }
    return rects;
  }

  /** Where a brand-new window should open: first free grid slot, else cascade. */
  function chooseNewPosition(excludeKey) {
    const info = screenInfo();
    if (info) {
      const slot = nextFreeSlot({ workArea: info.workArea, scale: info.scale, occupied: occupiedRects(excludeKey) });
      if (slot) return slot;
    }
    const others = [...windows.values()].filter(win => win.key !== excludeKey).reverse();
    for (const win of others) {
      const pref = preferences.read(win.key);
      if (!pref) continue;
      const scale = info ? info.scale : 1;
      return { x: pref.x - Math.round(28 * scale), y: pref.y + Math.round(28 * scale) };
    }
    return null;
  }

  // --- starting / arranging windows --------------------------------------

  async function startWindow(win) {
    if (disposed) {
      return { ok: false, code: 'overlay-start-failed', message: msg('插件已停用。', 'The plugin was disabled.') };
    }
    const started = await manager.start(win.key, buildWindowPayload(win));
    if (!started.ok) return started;
    rememberScreen(win, started);
    if (win.publisher.isRunning()) win.publisher.notify({ delay: 0, minGap: 0 });
    else win.publisher.start();
    return started;
  }

  async function launchFollow() {
    let win = windows.get(FOLLOW_KEY);
    if (!win) win = createWindowEntry('follow');
    if (manager.isRunning(FOLLOW_KEY)) {
      if (win.publisher.isRunning()) win.publisher.notify({ delay: 0, minGap: 100 });
      return { ok: true, pid: manager.getHelperPid(FOLLOW_KEY) };
    }
    return startWindow(win);
  }

  async function launchPin(sessionId) {
    if (!records.has(sessionId)) {
      return {
        ok: false,
        code: 'unknown-session',
        message: msg('这个会话没有可显示的任务记录。', 'This session has no task record to show.'),
      };
    }
    let win = windows.get(pinKey(sessionId));
    if (!win && windows.size >= MAX_WINDOWS) {
      return {
        ok: false,
        code: 'too-many-windows',
        message: msg(
          `同时显示的悬浮窗已达上限（${MAX_WINDOWS} 个），请先关闭一个再试。`,
          `The float window limit (${MAX_WINDOWS}) is reached; close one window before opening another.`,
        ),
      };
    }
    const created = !win;
    if (!win) win = createWindowEntry('pin', sessionId);
    if (manager.isRunning(win.key)) {
      if (win.publisher.isRunning()) win.publisher.notify({ delay: 0, minGap: 100 });
      return { ok: true, pid: manager.getHelperPid(win.key) };
    }
    if (created) {
      // A session window the user closed once reopens where it was; only a
      // window with no saved geometry takes a fresh grid slot.
      if (!preferences.read(win.key)) {
        const pos = chooseNewPosition(win.key);
        if (pos) preferences.save(win.key, { x: pos.x, y: pos.y, collapsed: false });
      }
    }
    return startWindow(win);
  }

  /**
   * Tile every open window into the grid (right-to-left columns, top-to-bottom
   * rows) and bring them all up. A window already at its slot is only
   * restarted when it is not running (a crashed window is retried here).
   */
  async function arrangeWindows() {
    if (mode === 'list') return;
    normalizeWindows();
    const list = [...windows.values()];
    if (list.length < 2) return;
    const info = screenInfo();
    if (!info) return;
    const slots = arrangeSlots({ count: list.length, workArea: info.workArea, scale: info.scale });
    for (let index = 0; index < list.length; index++) {
      const win = list[index];
      const slot = slots[index];
      if (!slot) continue;
      const prev = preferences.read(win.key);
      const moved = !prev || prev.x !== slot.x || prev.y !== slot.y;
      if (moved) {
        preferences.save(win.key, { x: slot.x, y: slot.y, collapsed: prev ? prev.collapsed : false });
      }
      if (!moved && manager.isRunning(win.key)) continue;
      const started = await manager.restart(win.key, buildWindowPayload(win));
      if (!started.ok) continue;
      rememberScreen(win, started);
      if (win.publisher.isRunning()) win.publisher.notify({ delay: 0, minGap: 0 });
      else win.publisher.start();
    }
  }

  // --- agent/session tracking --------------------------------------------

  function addAgent(agent) {
    if (!agent || !agent.session) return null;
    const id = String(agent.id ?? agent.session.header?.id ?? '');
    if (!id) return null;
    let record = records.get(id);
    if (!record) {
      record = createTaskRecord(agent, Date.now());
      let events = [];
      try {
        events = agent.session.snapshotEvents();
      } catch (error) {
        console.warn('[dsh-task-float] could not read session snapshot:', asErrorText(error));
      }
      for (const event of events) applyTaskEvent(record, event, event?.time ?? Date.now());
      records.set(id, record);
      notifyChange();
    }
    return record;
  }

  function removeAgent(agent) {
    if (!agent) return;
    const id = String(agent.id ?? agent.session?.id ?? '');
    if (!id) return;
    if (records.delete(id)) {
      normalizeWindows();
      notifyChange();
    }
  }

  function statusValue() {
    normalizeWindows();
    const followWin = windows.get(FOLLOW_KEY) || null;
    const followRunning = followWin ? manager.isRunning(FOLLOW_KEY) : false;
    const followFault = followWin ? manager.getFault(FOLLOW_KEY) : null;
    const base = buildStatusValue({
      records,
      focusId: null,
      overlayRunning: followRunning,
      fault: followFault,
    });
    const list = [...windows.values()].map(win => ({
      key: win.key,
      kind: win.kind,
      sessionId: win.kind === 'pin' ? win.sessionId : null,
      running: manager.isRunning(win.key),
      fault: manager.getFault(win.key),
    }));
    return {
      ...base,
      mode,
      selectedSessions: [...selectedSessions],
      overlayRunning: followRunning,
      fault: followFault,
      windows: list,
      windowCount: list.length,
      anyRunning: list.some(win => win.running),
    };
  }

  async function handleRequest(request) {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({
        ok: false,
        error: { code: 'bad-request', message: 'Request body must be a JSON object.' },
      }, 400);
    }
    if (!isObject(body)) {
      return jsonResponse({
        ok: false,
        error: { code: 'bad-request', message: 'Request body must be a JSON object.' },
      }, 400);
    }

    let localeChanged = false;
    if (typeof body.locale === 'string') {
      const next = normalizeLocale(body.locale);
      if (next !== lang) {
        lang = next;
        localeChanged = true;
      }
    }

    if (body.action === 'status') {
      if (localeChanged && windows.size > 0) notifyChange('structural');
      return jsonResponse({ ok: true, value: statusValue() });
    }

    if (body.action === 'launch') {
      let focusId = null;
      if (body.focusId !== null && body.focusId !== undefined) {
        if (typeof body.focusId === 'string' && body.focusId.length > 0 && body.focusId.length <= 200) {
          focusId = body.focusId;
        } else {
          return jsonResponse({
            ok: false,
            error: { code: 'bad-request', message: 'focusId must be a session id string or null.' },
          }, 400);
        }
      }
      let started;
      try {
        if (mode === 'list') {
          // List mode: launch(focusId) adds that session to the selection
          // (kept for older clients); launch(null) only opens/refreshes the
          // list window and leaves the selection alone.
          if (focusId !== null) {
            if (!records.has(focusId)) {
              return jsonResponse({
                ok: false,
                error: { code: 'unknown-session', message: msg('这个会话没有可显示的任务记录。', 'This session has no task record to show.') },
              }, 404);
            }
            if (!selectedSessions.has(focusId)) {
              if (selectedSessions.size >= MAX_LIST_SELECTED) {
                return jsonResponse({
                  ok: false,
                  error: {
                    code: 'too-many-selected',
                    message: msg(
                      `最多同时选中 ${MAX_LIST_SELECTED} 个会话，请先在会话标题栏取消一个。`,
                      `At most ${MAX_LIST_SELECTED} sessions can be selected; remove one first.`,
                    ),
                  },
                }, 409);
              }
              selectedSessions.add(focusId);
              preferences.saveSelected([...selectedSessions]);
            }
          }
          started = await launchFollow();
        } else {
          started = focusId === null ? await launchFollow() : await launchPin(focusId);
        }
      } catch (error) {
        return jsonResponse({
          ok: false,
          error: { code: 'overlay-start-failed', message: asErrorText(error) },
        }, 503);
      }
      if (!started.ok) {
        const status = started.code === 'unknown-session' ? 404 : started.code === 'too-many-windows' ? 409 : 503;
        return jsonResponse({
          ok: false,
          error: { code: started.code || 'overlay-start-failed', message: started.message || 'Task float is unavailable.' },
        }, status);
      }
      return jsonResponse({ ok: true, value: statusValue() });
    }

    if (body.action === 'toggle') {
      if (mode !== 'list') {
        return jsonResponse({
          ok: false,
          error: { code: 'bad-request', message: 'toggle is available in list mode only.' },
        }, 400);
      }
      const sessionId = body.sessionId;
      if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId.length > 200) {
        return jsonResponse({
          ok: false,
          error: { code: 'bad-request', message: 'sessionId must be a session id string.' },
        }, 400);
      }
      if (!records.has(sessionId)) {
        return jsonResponse({
          ok: false,
          error: { code: 'unknown-session', message: msg('这个会话没有可显示的任务记录。', 'This session has no task record to show.') },
        }, 404);
      }
      const wantSelected = !selectedSessions.has(sessionId);
      if (wantSelected && selectedSessions.size >= MAX_LIST_SELECTED) {
        return jsonResponse({
          ok: false,
          error: {
            code: 'too-many-selected',
            message: msg(
              `最多同时选中 ${MAX_LIST_SELECTED} 个会话，请先在会话标题栏取消一个。`,
              `At most ${MAX_LIST_SELECTED} sessions can be selected; remove one first.`,
            ),
          },
        }, 409);
      }
      if (wantSelected) selectedSessions.add(sessionId);
      else selectedSessions.delete(sessionId);
      preferences.saveSelected([...selectedSessions]);
      let started;
      try {
        started = await launchFollow();
      } catch (error) {
        return jsonResponse({
          ok: false,
          error: { code: 'overlay-start-failed', message: asErrorText(error) },
        }, 503);
      }
      if (!started.ok) {
        return jsonResponse({
          ok: false,
          error: { code: started.code || 'overlay-start-failed', message: started.message || 'Task float is unavailable.' },
        }, 503);
      }
      return jsonResponse({ ok: true, value: statusValue() });
    }

    if (body.action === 'arrange') {
      try {
        await arrangeWindows();
      } catch (error) {
        return jsonResponse({
          ok: false,
          error: { code: 'arrange-failed', message: asErrorText(error) },
        }, 503);
      }
      return jsonResponse({ ok: true, value: statusValue() });
    }

    return jsonResponse({
      ok: false,
      error: { code: 'bad-request', message: 'Unknown action.' },
    }, 400);
  }

  ctx.effect(() => {
    const eventDisposers = [];
    const on = (name, handler) => {
      const dispose = ctx.on(name, handler);
      if (typeof dispose === 'function') eventDisposers.push(dispose);
    };

    on('agent/created', payload => {
      addAgent(payload?.agent);
    });
    on('agent/disposed', payload => {
      removeAgent(payload?.agent);
    });
    on('agent/status', payload => {
      const agent = payload?.agent;
      if (!agent) return;
      let record = records.get(agent.id);
      if (!record) record = addAgent(agent);
      if (record && applyAgentStatus(record, payload.status, Date.now())) notifyChange();
    });
    on('agent/assistant-stream', payload => {
      const record = records.get(payload?.agent?.id);
      if (!record) return;
      if (applyStreamFrame(record, payload.frame, Date.now())) {
        notifyChange(payload.frame?.type === 'chunk' ? 'stream' : 'structural');
      }
    });
    on('agent/error', payload => {
      const record = records.get(payload?.agent?.id);
      if (!record) return;
      record.lastError = asErrorText(payload.error);
      record.lastActivityAt = Date.now();
      notifyChange();
    });
    on('session/event', (session, event) => {
      const sessionId = session?.id;
      if (!sessionId) return;
      let record = records.get(sessionId);
      if (!record) {
        const agent = ctx.agents.get(sessionId);
        if (agent) record = addAgent(agent);
      }
      if (record && applyTaskEvent(record, event, Date.now())) notifyChange();
    });

    for (const agent of ctx.agents.list()) addAgent(agent);

    if (config.autoStart === true) {
      launchFollow().then(result => {
        if (!result.ok) console.warn('[dsh-task-float] auto-start failed:', result.message);
      }).catch(error => {
        console.warn('[dsh-task-float] auto-start failed:', asErrorText(error));
      });
    }

    return () => {
      disposed = true;
      for (const dispose of eventDisposers) {
        try {
          dispose();
        } catch {
          // Disposal is best effort.
        }
      }
      eventDisposers.length = 0;
      for (const win of windows.values()) {
        try {
          win.publisher.stop();
        } catch {
          // Disposal is best effort.
        }
      }
      manager.dispose();
      windows.clear();
      records = new Map();
    };
  }, 'task-float: live task tracking and overlay lifecycle');

  ctx.effect(
    () => ctx.connection.fetch.register({
      path: ROUTE_PATH,
      methods: ['POST'],
      requestBody: 'buffered',
      fetch: handleRequest,
    }),
    'task-float: authenticated host route',
  );
}
