/**
 * Host half of dsh-task-float.
 *
 * Folds live DSH agent/session activity into ONE always-on-top task-list
 * window. The list only shows the sessions the user explicitly selected from
 * their session headers (`selectedSessions`, persisted in the preferences
 * file). There is no multi-window mode: one helper process, one window.
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChangePublisher } from './lib/change-publisher.js';
import { createOverlaySupervisor, defaultPreferencesPath } from './lib/overlay-supervisor.js';
import { createPreferenceStore } from './lib/preferences.js';
import {
  applyAgentStatus,
  applyStreamFrame,
  applyTaskEvent,
  buildListState,
  buildStatusValue,
  createTaskRecord,
  isTaskActive,
} from './lib/task-state.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = path.join(HERE, 'native', 'TaskFloatOverlay.exe');
const ROUTE_PATH = '/api/dsh-task-float';
const FOLLOW_KEY = 'follow';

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
  let lang = 'zh';
  let records = new Map();
  let disposed = false;

  const preferences = createPreferenceStore(config.preferencesPath || defaultPreferencesPath());
  // The sessions the user explicitly chose to show; persisted across reloads.
  const selectedSessions = new Set(preferences.readSelected());

  function msg(zhText, enText) {
    return lang === 'en' ? enText : zhText;
  }

  function hasRunningTask() {
    for (const record of records.values()) {
      if (isTaskActive(record)) return true;
    }
    return false;
  }

  function buildPayload(now = Date.now()) {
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

  const publisher = createChangePublisher({
    buildPayload,
    write: payload => supervisor.writeState(payload),
    isActive: hasRunningTask,
  });

  const supervisor = createOverlaySupervisor({
    helperPath: config.helperPath || HELPER_PATH,
    getLang: () => lang,
    // The window geometry still lives under the historical `follow` key so a
    // preferences file written by earlier releases keeps its position.
    getWindowState: () => preferences.read(FOLLOW_KEY),
    onWindowState: prefs => { preferences.save(FOLLOW_KEY, prefs); },
    onExit: () => {
      publisher.stop();
    },
  });

  function notifyChange(kind = 'structural') {
    if (kind === 'stream') publisher.notify({ delay: 650, minGap: 1000 });
    else publisher.notify({ delay: 40, minGap: 180 });
  }

  async function launchOverlay() {
    if (supervisor.isRunning()) {
      if (publisher.isRunning()) publisher.notify({ delay: 0, minGap: 100 });
      return { ok: true, pid: supervisor.getHelperPid() };
    }
    if (disposed) {
      return { ok: false, code: 'overlay-start-failed', message: msg('插件已停用。', 'The plugin was disabled.') };
    }
    const started = await supervisor.start(buildPayload());
    if (!started.ok) return started;
    if (publisher.isRunning()) publisher.notify({ delay: 0, minGap: 0 });
    else publisher.start();
    return started;
  }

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
    if (records.delete(id)) notifyChange();
  }

  function statusValue() {
    const base = buildStatusValue({
      records,
      focusId: null,
      overlayRunning: supervisor.isRunning(),
      fault: supervisor.getFault(),
    });
    return {
      ...base,
      selectedSessions: [...selectedSessions],
    };
  }

  function addSelected(sessionId) {
    if (!records.has(sessionId)) {
      return {
        ok: false,
        code: 'unknown-session',
        message: msg('这个会话没有可显示的任务记录。', 'This session has no task record to show.'),
      };
    }
    if (selectedSessions.has(sessionId)) return { ok: true };
    if (selectedSessions.size >= MAX_LIST_SELECTED) {
      return {
        ok: false,
        code: 'too-many-selected',
        message: msg(
          `最多同时选中 ${MAX_LIST_SELECTED} 个会话，请先在会话标题栏取消一个。`,
          `At most ${MAX_LIST_SELECTED} sessions can be selected; remove one first.`,
        ),
      };
    }
    selectedSessions.add(sessionId);
    preferences.saveSelected([...selectedSessions]);
    return { ok: true };
  }

  function selectionErrorResponse(problem) {
    const status = problem.code === 'unknown-session' ? 404 : problem.code === 'too-many-selected' ? 409 : 503;
    return jsonResponse({
      ok: false,
      error: { code: problem.code || 'overlay-start-failed', message: problem.message || 'Task float is unavailable.' },
    }, status);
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
      if (localeChanged && publisher.isRunning()) publisher.notify({ delay: 10, minGap: 100 });
      return jsonResponse({ ok: true, value: statusValue() });
    }

    // `launch(null)` opens or refreshes the list window without touching the
    // selection. `launch(focusId)` is the legacy header-button action and, in
    // this single-mode release, adds that session to the selection.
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
      if (focusId !== null) {
        const added = addSelected(focusId);
        if (!added.ok) return selectionErrorResponse(added);
      }
      let started;
      try {
        started = await launchOverlay();
      } catch (error) {
        return jsonResponse({
          ok: false,
          error: { code: 'overlay-start-failed', message: asErrorText(error) },
        }, 503);
      }
      if (!started.ok) return selectionErrorResponse(started);
      return jsonResponse({ ok: true, value: statusValue() });
    }

    // The session-header checkbox toggles this session's row in the one list.
    if (body.action === 'toggle') {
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
      if (selectedSessions.has(sessionId)) {
        selectedSessions.delete(sessionId);
        preferences.saveSelected([...selectedSessions]);
      } else {
        const added = addSelected(sessionId);
        if (!added.ok) return selectionErrorResponse(added);
      }
      let started;
      try {
        started = await launchOverlay();
      } catch (error) {
        return jsonResponse({
          ok: false,
          error: { code: 'overlay-start-failed', message: asErrorText(error) },
        }, 503);
      }
      if (!started.ok) return selectionErrorResponse(started);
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
      launchOverlay().then(result => {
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
      publisher.stop();
      supervisor.dispose();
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
