/**
 * Host half of dsh-task-float.
 *
 * It folds live DSH agent/session activity into a compact overlay payload,
 * delegates helper-process lifecycle to the overlay supervisor, and uses a
 * change-driven publisher so a stable card causes no state-file writes.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createChangePublisher } from './lib/change-publisher.js';
import { createOverlaySupervisor, defaultPreferencesPath } from './lib/overlay-supervisor.js';
import { createPreferenceStore } from './lib/preferences.js';
import {
  applyAgentStatus,
  applyStreamFrame,
  applyTaskEvent,
  buildOverlayState,
  buildStatusValue,
  createTaskRecord,
  isTaskActive,
  resolvePrimaryRecord,
} from './lib/task-state.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const HELPER_PATH = path.join(HERE, 'native', 'TaskFloatOverlay.exe');
const ROUTE_PATH = '/api/dsh-task-float';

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
  let focusId = null;
  let records = new Map();
  let disposed = false;

  function normalizeFocus() {
    if (focusId === null) return;
    const primary = resolvePrimaryRecord(records, focusId);
    if (!primary || primary.id !== focusId) focusId = null;
  }

  function buildPayload(now = Date.now()) {
    normalizeFocus();
    return buildOverlayState({ records, focusId, lang, now });
  }

  function hasRunningTask() {
    for (const record of records.values()) {
      if (isTaskActive(record)) return true;
    }
    return false;
  }

  const preferences = createPreferenceStore(config.preferencesPath || defaultPreferencesPath());

  const publisher = createChangePublisher({
    buildPayload,
    write: payload => supervisor.writeState(payload),
    isActive: hasRunningTask,
  });

  const supervisor = createOverlaySupervisor({
    helperPath: config.helperPath || HELPER_PATH,
    getLang: () => lang,
    getWindowState: () => preferences.read(),
    onWindowState: prefs => { preferences.save(prefs); },
    onExit: () => {
      publisher.stop();
    },
  });

  function notifyChange(kind = 'structural') {
    if (kind === 'stream') publisher.notify({ delay: 650, minGap: 1000 });
    else publisher.notify({ delay: 40, minGap: 180 });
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
    if (id === focusId) focusId = null;
    if (records.delete(id)) notifyChange();
  }

  function statusValue() {
    normalizeFocus();
    return buildStatusValue({
      records,
      focusId,
      overlayRunning: supervisor.isRunning(),
      fault: supervisor.getFault(),
    });
  }

  async function launchOverlay() {
    normalizeFocus();
    const started = await supervisor.start(buildPayload());
    if (!started.ok) return started;
    if (publisher.isRunning()) publisher.notify({ delay: 0, minGap: 100 });
    else publisher.start();
    return started;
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

    if (body.action === 'launch') {
      if (body.focusId === null || body.focusId === undefined) {
        focusId = null;
      } else if (typeof body.focusId === 'string' && body.focusId.length > 0 && body.focusId.length <= 200) {
        focusId = body.focusId;
      } else {
        return jsonResponse({
          ok: false,
          error: { code: 'bad-request', message: 'focusId must be a session id string or null.' },
        }, 400);
      }
      normalizeFocus();
      const started = await launchOverlay();
      if (!started.ok) {
        return jsonResponse({
          ok: false,
          error: { code: started.code || 'overlay-start-failed', message: started.message || 'Task float is unavailable.' },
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
      focusId = null;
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
