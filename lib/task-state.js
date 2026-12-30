/**
 * Pure task-progress fold and presentation helpers.
 *
 * The durable session log stays the source of truth. This module only derives
 * a small, bounded live view for the always-on-top companion window.
 */

const MAX_TEXT = 4000;
const MAX_TODOS = 40;
const SEP = ' · ';

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function finiteTime(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

function clampTail(value, max = MAX_TEXT) {
  const text = typeof value === 'string' ? value : '';
  return text.length > max ? text.slice(text.length - max) : text;
}

/** Extract text blocks from DSH message content. */
export function textFromContent(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  let out = '';
  for (const block of content) {
    if (isObject(block) && block.type === 'text' && typeof block.text === 'string') {
      if (out) out += ' ';
      out += block.text;
    }
  }
  return out;
}

/** Collapse arbitrary model output into one bounded display line. */
export function cleanInline(value, max = 180) {
  let text = String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > max) text = `${text.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
  return text;
}

function normalizeTodos(value) {
  if (!Array.isArray(value)) return [];
  const out = [];
  for (const item of value.slice(0, MAX_TODOS)) {
    if (!isObject(item)) continue;
    const content = cleanInline(item.content, 160);
    if (!content) continue;
    const status = item.status === 'completed' || item.status === 'in_progress' ? item.status : 'pending';
    out.push({ content, status });
  }
  return out;
}

function formatDuration(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const seconds = total % 60;
  const minutes = Math.floor(total / 60) % 60;
  const hours = Math.floor(total / 3600);
  const two = value => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`;
}

const LABELS = {
  zh: {
    appTitle: '任务悬浮窗',
    emptyTitle: '暂无跟踪中的任务',
    emptyHint: '在 DSH 里开始一个任务后，这里会自动显示进度。',
    waitingTitle: '正在等待 DSH…',
    waitingHint: 'DSH 退出后，悬浮窗会自动关闭。',
    footerHint: '拖动移动 · 双击折叠 · × 关闭',
    untitled: '未命名任务',
    status: {
      running: '运行中',
      completed: '已完成',
      error: '出错',
      cancelled: '已停止',
      blocked: '待处理',
      warning: '注意',
      idle: '待命',
    },
  },
  en: {
    appTitle: 'Task float',
    emptyTitle: 'No tracked tasks yet',
    emptyHint: 'Start a task in DSH and its progress will appear here.',
    waitingTitle: 'Waiting for DSH…',
    waitingHint: 'This window closes automatically when DSH exits.',
    footerHint: 'Drag to move · Double-click to fold · × closes',
    untitled: 'Untitled task',
    status: {
      running: 'Running',
      completed: 'Completed',
      error: 'Failed',
      cancelled: 'Stopped',
      blocked: 'Blocked',
      warning: 'Attention',
      idle: 'Idle',
    },
  },
};

export function labelsFor(lang) {
  return lang === 'en' ? LABELS.en : LABELS.zh;
}

/** Create one mutable live record for a live Agent. */
export function createTaskRecord(agent, now = Date.now()) {
  const header = isObject(agent?.session?.header) ? agent.session.header : {};
  const id = String(agent?.id ?? header.id ?? '');
  return {
    id,
    isSubagent: header.origin === 'subagent' || (Number.isFinite(header.delegationDepth) && header.delegationDepth > 0),
    cwd: typeof header.cwd === 'string' ? header.cwd : '',
    title: '',
    fallbackTitle: '',
    startedAt: null,
    endedAt: null,
    lastActivityAt: finiteTime(header.createdAt, now),
    turnOpen: false,
    phase: 'starting',
    turn: 0,
    step: 0,
    toolCalls: 0,
    toolDone: 0,
    toolErrors: 0,
    activeTools: new Map(),
    pendingApprovals: new Map(),
    todos: null,
    streamingText: '',
    streamingActive: false,
    lastAssistantText: '',
    lastUserText: '',
    lastError: '',
    terminalKind: null,
    terminalMessage: '',
    agentStatus: agent?.status === 'running' ? 'running' : 'idle',
  };
}

export function isTaskActive(record) {
  return Boolean(record && record.turnOpen && record.terminalKind === null);
}

/**
 * Fold one committed SessionEvent into a live record.
 * Returns whether the record changed. Never throws on unknown/new event types.
 */
export function applyTaskEvent(record, event, now = Date.now()) {
  if (!record || !isObject(event) || typeof event.type !== 'string') return false;
  const data = isObject(event.data) ? event.data : {};
  const at = finiteTime(event.time, now);
  let changed = false;
  switch (event.type) {
    case 'turn/start': {
      record.turn = typeof data.turn === 'number' ? data.turn : record.turn + 1;
      record.startedAt = at;
      record.endedAt = null;
      record.turnOpen = true;
      record.terminalKind = null;
      record.terminalMessage = '';
      record.lastError = '';
      record.step = 0;
      record.phase = 'starting';
      record.toolCalls = 0;
      record.toolDone = 0;
      record.toolErrors = 0;
      record.activeTools.clear();
      record.pendingApprovals.clear();
      record.todos = null;
      record.streamingText = '';
      record.streamingActive = false;
      record.lastAssistantText = '';
      record.lastUserText = '';
      changed = true;
      break;
    }
    case 'step/start': {
      record.step = typeof data.step === 'number' ? data.step : record.step + 1;
      record.phase = record.activeTools.size > 0 ? 'tool' : 'thinking';
      changed = true;
      break;
    }
    case 'user/message': {
      const sourceKind = isObject(data.source) ? data.source.kind : undefined;
      const text = textFromContent(data.content).trim();
      if (text && (!sourceKind || sourceKind === 'user')) {
        record.lastUserText = clampTail(text, 2000);
        if (!record.fallbackTitle) record.fallbackTitle = cleanInline(text, 160);
        changed = true;
      }
      break;
    }
    case 'assistant/message': {
      const text = textFromContent(data.message?.content).trim();
      if (text) record.lastAssistantText = clampTail(text, MAX_TEXT);
      record.streamingText = '';
      record.streamingActive = false;
      if (record.turnOpen) record.phase = record.activeTools.size > 0 ? 'tool' : 'thinking';
      changed = true;
      break;
    }
    case 'assistant/attempt': {
      record.streamingText = '';
      record.streamingActive = false;
      if (record.turnOpen) record.phase = record.activeTools.size > 0 ? 'tool' : 'thinking';
      changed = true;
      break;
    }
    case 'tool/call': {
      const callId = String(data.callId ?? '');
      const name = typeof data.name === 'string' && data.name ? data.name : 'tool';
      const key = callId || `call-${at}-${record.toolCalls + 1}`;
      record.activeTools.set(key, { name, at });
      record.toolCalls += 1;
      record.phase = 'tool';
      changed = true;
      break;
    }
    case 'tool/result': {
      const callId = String(data.message?.toolCallId ?? data.callId ?? '');
      if (callId) record.activeTools.delete(callId);
      record.toolDone += 1;
      if (data.error || data.message?.isError === true) record.toolErrors += 1;
      record.phase = record.activeTools.size > 0 ? 'tool' : 'thinking';
      changed = true;
      break;
    }
    case 'approval/asked': {
      const id = String(data.id ?? '');
      if (id) {
        record.pendingApprovals.set(id, {
          toolName: typeof data.toolName === 'string' ? data.toolName : '',
          reason: typeof data.reason === 'string' ? data.reason : '',
          at,
        });
        changed = true;
      }
      break;
    }
    case 'approval/decided': {
      const id = String(data.id ?? '');
      if (id && record.pendingApprovals.delete(id)) changed = true;
      break;
    }
    case 'todo/write': {
      record.todos = normalizeTodos(data.todos);
      changed = true;
      break;
    }
    case 'session/title': {
      const title = cleanInline(data.title, 200);
      if (title) {
        record.title = title;
        changed = true;
      }
      break;
    }
    case 'turn/end': {
      const reason = isObject(data.reason) ? data.reason : {};
      record.terminalKind = typeof reason.kind === 'string' ? reason.kind : 'completed';
      const reasonMessage = isObject(reason.error) && typeof reason.error.message === 'string'
        ? reason.error.message
        : (typeof reason.message === 'string' ? reason.message : '');
      record.terminalMessage = cleanInline(reasonMessage || record.lastError, 240);
      record.endedAt = at;
      record.turnOpen = false;
      record.activeTools.clear();
      record.pendingApprovals.clear();
      record.streamingText = '';
      record.streamingActive = false;
      record.phase = 'done';
      changed = true;
      break;
    }
    default:
      break;
  }
  if (changed) record.lastActivityAt = Math.max(record.lastActivityAt || 0, at);
  return changed;
}

/** Reflect an Agent lifecycle status transition. */
export function applyAgentStatus(record, status, now = Date.now()) {
  if (!record) return false;
  const next = status === 'running' ? 'running' : 'idle';
  let changed = record.agentStatus !== next;
  record.agentStatus = next;
  if (next === 'idle') {
    if (record.turnOpen) {
      record.turnOpen = false;
      if (record.terminalKind === null) {
        record.terminalKind = 'interrupted';
        record.terminalMessage = '';
        record.endedAt = now;
        record.phase = 'done';
        changed = true;
      }
    }
    if (record.streamingText || record.streamingActive) {
      record.streamingText = '';
      record.streamingActive = false;
      changed = true;
    }
    if (record.activeTools.size > 0) {
      record.activeTools.clear();
      changed = true;
    }
    if (record.pendingApprovals.size > 0) {
      record.pendingApprovals.clear();
      changed = true;
    }
  }
  if (changed) record.lastActivityAt = Math.max(record.lastActivityAt || 0, now);
  return changed;
}

/** Reflect one process-local assistant streaming frame. */
export function applyStreamFrame(record, frame, now = Date.now()) {
  if (!record || !isObject(frame)) return false;
  if (frame.type === 'start') {
    record.streamingActive = true;
    record.streamingText = '';
    if (record.turnOpen && record.activeTools.size === 0) record.phase = 'thinking';
    record.lastActivityAt = Math.max(record.lastActivityAt || 0, now);
    return true;
  }
  if (frame.type === 'chunk') {
    const chunk = isObject(frame.chunk) ? frame.chunk : null;
    if (!chunk) return false;
    if (chunk.type === 'text-delta' && typeof chunk.text === 'string' && chunk.text.length > 0) {
      record.streamingText = clampTail(record.streamingText + chunk.text, MAX_TEXT);
      record.streamingActive = true;
      if (record.turnOpen && record.activeTools.size === 0) record.phase = 'responding';
      record.lastActivityAt = Math.max(record.lastActivityAt || 0, now);
      return true;
    }
    if (chunk.type === 'reasoning-delta' || chunk.type === 'tool-call-delta') {
      record.streamingActive = true;
      if (record.turnOpen && record.activeTools.size === 0) record.phase = 'thinking';
      record.lastActivityAt = Math.max(record.lastActivityAt || 0, now);
      return true;
    }
    return false;
  }
  if (frame.type === 'end') {
    record.streamingActive = false;
    if (frame.outcome?.kind === 'abandoned') record.streamingText = '';
    if (record.turnOpen && record.activeTools.size === 0) record.phase = 'thinking';
    record.lastActivityAt = Math.max(record.lastActivityAt || 0, now);
    return true;
  }
  return false;
}

export function stateOf(record) {
  if (isTaskActive(record)) return 'running';
  switch (record?.terminalKind) {
    case 'completed':
      return 'completed';
    case 'error':
      return 'error';
    case 'aborted':
    case 'interrupted':
    case 'forked':
      return 'cancelled';
    case 'blocked':
      return 'blocked';
    case 'max-tokens':
      return 'warning';
    default:
      return 'idle';
  }
}

function phaseText(record, state, zh) {
  if (state === 'running') {
    const approvals = [...record.pendingApprovals.values()];
    if (approvals.length > 0) {
      const tool = approvals[approvals.length - 1].toolName;
      return zh
        ? `等待你确认权限${tool ? `${SEP}${tool}` : ''}`
        : `Waiting for your approval${tool ? `${SEP}${tool}` : ''}`;
    }
    const tools = [...record.activeTools.values()];
    const active = tools[tools.length - 1];
    if (active) {
      const name = active.name || 'tool';
      if (name === 'ask_user_question' || name === 'ask_question' || name.includes('user_question')) {
        return zh ? '等待你回答问题' : 'Waiting for your answer';
      }
      return zh ? `正在执行工具${SEP}${name}` : `Running tool${SEP}${name}`;
    }
    if ((record.streamingActive && record.streamingText) || record.phase === 'responding') {
      return zh ? '正在生成回复' : 'Responding';
    }
    if (record.step > 0) return zh ? '正在思考' : 'Thinking';
    return zh ? '正在准备' : 'Starting';
  }
  switch (state) {
    case 'completed': {
      const hasOpenTodos = Array.isArray(record.todos)
        && record.todos.length > 0
        && record.todos.some(item => item.status !== 'completed');
      if (hasOpenTodos) {
        return zh ? '本轮已结束，清单仍有未完成项' : 'Turn ended; checklist still has open items';
      }
      return zh ? '本轮已完成' : 'Turn completed';
    }
    case 'error': {
      const detail = cleanInline(record.terminalMessage || record.lastError, 76);
      if (zh) return detail ? `执行出错：${detail}` : '任务执行出错';
      return detail ? `Failed: ${detail}` : 'The task failed';
    }
    case 'cancelled':
      return zh ? '任务已被停止' : 'Task stopped';
    case 'blocked':
      return zh ? '任务已暂停，需要处理' : 'Task is blocked and needs attention';
    case 'warning':
      return zh ? '输出已达到上限' : 'Output limit reached';
    default:
      return zh ? '等待开始新任务' : 'Waiting for a new task';
  }
}

function previewText(record, state, zh) {
  if (state === 'running') {
    const streaming = cleanInline(record.streamingText, 180);
    if (streaming) return streaming;
    const current = record.todos?.find(item => item.status === 'in_progress');
    if (current) return `${zh ? '当前：' : 'Now: '}${current.content}`;
  }
  if (record.lastAssistantText) return cleanInline(record.lastAssistantText, 180);
  if (record.lastUserText) return cleanInline(record.lastUserText, 180);
  return '';
}

function attentionOf(record) {
  if (record.pendingApprovals.size > 0) return 'approval';
  for (const tool of record.activeTools.values()) {
    if (tool.name === 'ask_user_question' || tool.name === 'ask_question' || tool.name.includes('user_question')) {
      return 'answer';
    }
  }
  return null;
}

function isProblemState(state) {
  return state === 'error' || state === 'warning' || state === 'blocked';
}

function hasOpenChecklist(record) {
  return Array.isArray(record.todos)
    && record.todos.length > 0
    && record.todos.some(item => item.status !== 'completed');
}

/**
 * Auto-selection tier. Explicit focus bypasses this ordering; when focus is
 * absent or stale, the lowest tier wins before the most recent activity.
 */
function selectionTier(record) {
  if (isTaskActive(record)) {
    const attention = attentionOf(record);
    if (attention === 'approval') return 0;
    if (attention === 'answer') return 1;
    return 3;
  }
  const state = stateOf(record);
  if (isProblemState(state)) return 2;
  if (state === 'completed') return 4;
  return 5;
}

function compareForAutoSelection(a, b) {
  return selectionTier(a) - selectionTier(b)
    || (b.lastActivityAt || 0) - (a.lastActivityAt || 0)
    || String(a.id).localeCompare(String(b.id));
}

/**
 * Resolve the one task the float actually shows. A requested focus only wins
 * while it still has a displayable record; otherwise auto selection decides.
 */
export function resolvePrimaryRecord(records, focusId = null) {
  if (focusId !== null && focusId !== undefined) {
    const focused = records.get(focusId);
    if (focused) return focused;
  }
  const candidates = [...records.values()].filter(record => !record.isSubagent);
  candidates.sort(compareForAutoSelection);
  return candidates[0] ?? null;
}

export function isExplicitFocusValid(records, focusId) {
  return focusId !== null && focusId !== undefined && records.has(focusId);
}

function chipLabel(kind, count, zh) {
  if (zh) {
    switch (kind) {
      case 'approval': return `待确认 ${count}`;
      case 'answer': return `待回答 ${count}`;
      case 'error': return `出错 ${count}`;
      case 'ended': return `本轮结束 ${count}`;
      case 'completed': return `完成 ${count}`;
      case 'running': return `运行中 ${count}`;
      default: return '';
    }
  }
  const plural = count === 1 ? '' : 's';
  switch (kind) {
    case 'approval': return `${count} approval${plural}`;
    case 'answer': return `${count} answer${plural}`;
    case 'error': return `${count} failed`;
    case 'ended': return `${count} ended`;
    case 'completed': return `${count} done`;
    case 'running': return `${count} running`;
    default: return '';
  }
}

function summarizeOtherTasks(records, primaryRecord, zh) {
  const counts = { approval: 0, answer: 0, error: 0, ended: 0, completed: 0, running: 0 };
  for (const record of records.values()) {
    if (record.isSubagent) continue;
    if (primaryRecord && record.id === primaryRecord.id) continue;
    const state = stateOf(record);
    if (state === 'running') {
      const attention = attentionOf(record);
      if (attention === 'approval') counts.approval += 1;
      else if (attention === 'answer') counts.answer += 1;
      else counts.running += 1;
      continue;
    }
    if (isProblemState(state)) counts.error += 1;
    else if (state === 'completed') {
      if (hasOpenChecklist(record)) counts.ended += 1;
      else counts.completed += 1;
    }
  }
  const order = ['approval', 'answer', 'error', 'ended', 'completed', 'running'];
  const otherChips = order
    .filter(kind => counts[kind] > 0)
    .map(kind => ({ kind, count: counts[kind], text: chipLabel(kind, counts[kind], zh) }));
  return { counts, otherChips };
}

function taskView(record, state, zh, now) {
  const labels = labelsFor(zh ? 'zh' : 'en').status;
  const attention = state === 'running' ? attentionOf(record) : null;
  const todos = Array.isArray(record.todos) && record.todos.length > 0 ? record.todos : null;
  const total = todos ? todos.length : 0;
  const done = todos ? todos.filter(item => item.status === 'completed').length : 0;
  const percent = total > 0 ? Math.round((done / total) * 100) : -1;
  const completedWithOpenTodos = state === 'completed' && total > 0 && done < total;

  let metaLeft = '';
  let metaRight = '';
  if (todos) {
    metaLeft = zh ? `已完成 ${done} / ${total}` : `Checklist ${done} / ${total}`;
    const right = [];
    if (record.step > 0) right.push(zh ? `第 ${record.step} 步` : `Step ${record.step}`);
    right.push(`${percent}%`);
    metaRight = right.join(SEP);
  } else if (record.toolCalls > 0) {
    if (state === 'running') {
      metaLeft = zh
        ? `工具 ${record.toolDone} / ${record.toolCalls} 已完成`
        : `Tools ${record.toolDone} / ${record.toolCalls} done`;
    } else {
      metaLeft = zh ? `共 ${record.toolCalls} 次工具调用` : `${record.toolCalls} tool calls`;
    }
    if (record.step > 0) metaRight = zh ? `第 ${record.step} 步` : `Step ${record.step}`;
  } else {
    metaLeft = record.turn > 0 ? (zh ? `第 ${record.turn} 轮` : `Turn ${record.turn}`) : (zh ? '尚未开始' : 'Not started');
    if (record.step > 0) metaRight = zh ? `第 ${record.step} 步` : `Step ${record.step}`;
  }

  let elapsedText = '';
  if (state === 'running') {
    const start = record.startedAt ?? record.lastActivityAt ?? now;
    elapsedText = formatDuration(now - start);
  } else if (record.startedAt !== null && record.startedAt !== undefined) {
    const end = record.endedAt ?? now;
    elapsedText = `${zh ? '用时 ' : 'Took '}${formatDuration(end - record.startedAt)}`;
  }

  let statusLabel = labels[state] || labels.idle;
  if (attention) {
    statusLabel = zh
      ? (attention === 'approval' ? '待确认' : '待回答')
      : (attention === 'approval' ? 'Approval needed' : 'Answer needed');
  } else if (completedWithOpenTodos) {
    statusLabel = zh ? '本轮已结束' : 'Turn ended';
  }

  return {
    id: record.id,
    title: record.title || record.fallbackTitle || labelsFor(zh ? 'zh' : 'en').untitled,
    state,
    attention,
    statusLabel,
    phaseText: phaseText(record, state, zh),
    metaLeft,
    metaRight,
    percent,
    elapsedText,
    preview: previewText(record, state, zh),
    turn: record.turn,
    step: record.step,
    toolCalls: record.toolCalls,
    toolDone: record.toolDone,
    todoTotal: total,
    todoDone: done,
  };
}

/**
 * Build the JSON-serializable payload consumed by the native companion window.
 */
export function buildOverlayState({ records, focusId = null, lang = 'zh', now = Date.now(), showOthers = true }) {
  const zh = lang !== 'en';
  const primaryRecord = resolvePrimaryRecord(records, focusId);
  const visible = [...records.values()].filter(record => !record.isSubagent);
  const runningCount = visible.filter(isTaskActive).length;
  const labels = labelsFor(zh ? 'zh' : 'en');
  // A pinned window belongs to one session; it draws no summary of the other
  // tasks. The follow window keeps the aggregate chips as before.
  const other = showOthers
    ? summarizeOtherTasks(records, primaryRecord, zh)
    : {
        counts: { approval: 0, answer: 0, error: 0, ended: 0, completed: 0, running: 0 },
        otherChips: [],
      };
  return {
    schema: 1,
    updatedAt: now,
    lang: zh ? 'zh' : 'en',
    runningCount,
    primaryId: primaryRecord ? primaryRecord.id : null,
    otherRunningCount: other.counts.running,
    otherChips: other.otherChips,
    otherAttention: other.counts,
    labels: {
      appTitle: labels.appTitle,
      emptyTitle: labels.emptyTitle,
      emptyHint: labels.emptyHint,
      waitingTitle: labels.waitingTitle,
      waitingHint: labels.waitingHint,
      footerHint: labels.footerHint,
    },
    primary: primaryRecord ? taskView(primaryRecord, stateOf(primaryRecord), zh, now) : null,
  };
}

/**
 * Build the single-window task list payload: the selected sessions as compact
 * rows, most important first. `selectedIds === null` means "all displayable
 * tasks" (the old behaviour); an explicit collection shows only those ids.
 * Subagent sessions stay out unless selected explicitly. The first row doubles
 * as `primary`, so the collapsed strip still shows the top task.
 */
export function buildListState({
  records,
  selectedIds = null,
  lang = 'zh',
  now = Date.now(),
  maxItems = 8,
  emptyTitle = null,
  emptyHint = null,
}) {
  const zh = lang !== 'en';
  const labels = labelsFor(zh ? 'zh' : 'en');
  const wanted = selectedIds === null || selectedIds === undefined
    ? null
    : new Set(Array.isArray(selectedIds) || selectedIds instanceof Set ? selectedIds : []);
  const candidates = [...records.values()].filter(record => {
    if (record.isSubagent) return wanted !== null && wanted.has(record.id);
    return wanted === null || wanted.has(record.id);
  });
  candidates.sort(compareForAutoSelection);
  const limit = Number.isFinite(maxItems) && maxItems > 0 ? Math.floor(maxItems) : 8;
  const shown = candidates.slice(0, limit);
  const items = shown.map(record => taskView(record, stateOf(record), zh, now));
  const hidden = candidates.length - shown.length;
  return {
    schema: 1,
    updatedAt: now,
    lang: zh ? 'zh' : 'en',
    runningCount: candidates.filter(isTaskActive).length,
    view: 'list',
    primaryId: shown[0] ? shown[0].id : null,
    primary: items[0] ?? null,
    items,
    moreText: hidden > 0 ? (zh ? `另有 ${hidden} 个任务未显示` : `${hidden} more task${hidden === 1 ? '' : 's'} not shown`) : '',
    otherRunningCount: 0,
    otherChips: [],
    otherAttention: { approval: 0, answer: 0, error: 0, ended: 0, completed: 0, running: 0 },
    labels: {
      appTitle: labels.appTitle,
      emptyTitle: emptyTitle || labels.emptyTitle,
      emptyHint: emptyHint || labels.emptyHint,
      waitingTitle: labels.waitingTitle,
      waitingHint: labels.waitingHint,
      footerHint: labels.footerHint,
    },
  };
}

/**
 * Client-facing status. `primaryId` is the authoritative id of the task the
 * float shows (or would show); `focusId` is present only while an explicit
 * focus is still backed by a live, displayable record.
 */
export function buildStatusValue({ records, focusId = null, overlayRunning = false, fault = null }) {
  const visible = [...records.values()].filter(record => !record.isSubagent);
  const primaryRecord = resolvePrimaryRecord(records, focusId);
  let attentionCount = 0;
  let issueCount = 0;
  for (const record of visible) {
    if (isTaskActive(record)) {
      if (attentionOf(record) !== null) attentionCount += 1;
      continue;
    }
    if (isProblemState(stateOf(record))) issueCount += 1;
  }
  const focusValid = focusId !== null && focusId !== undefined && records.has(focusId);
  return {
    overlayRunning: overlayRunning === true,
    focusId: focusValid ? focusId : null,
    primaryId: primaryRecord ? primaryRecord.id : null,
    runningTaskCount: visible.filter(isTaskActive).length,
    trackedTaskCount: visible.length,
    attentionCount,
    issueCount,
    fault: fault ?? null,
  };
}

export const __test = { formatDuration, normalizeTodos };
