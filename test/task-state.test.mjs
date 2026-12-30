import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAgentStatus,
  applyStreamFrame,
  applyTaskEvent,
  buildListState,
  buildOverlayState,
  buildStatusValue,
  createTaskRecord,
  isExplicitFocusValid,
  isTaskActive,
  resolvePrimaryRecord,
  stateOf,
  textFromContent,
} from '../lib/task-state.js';

function fakeAgent(id, overrides = {}) {
  return {
    id,
    status: 'idle',
    session: {
      header: { id, createdAt: 1000, cwd: 'C:/work', ...(overrides.header ?? {}) },
      snapshotEvents: () => [],
    },
    ...overrides,
  };
}

function event(type, seq, time, data) {
  return { type, seq, time, data };
}

test('folds a full running turn into a compact progress view', () => {
  const record = createTaskRecord(fakeAgent('s1'), 1000);
  assert.equal(isTaskActive(record), false);
  assert.equal(stateOf(record), 'idle');
  applyAgentStatus(record, 'running', 2000);
  applyTaskEvent(record, event('turn/start', 1, 2000, { turn: 1 }), 2000);
  applyTaskEvent(record, event('user/message', 2, 2001, {
    role: 'user',
    content: [{ type: 'text', text: '构建并验证悬浮进度插件\n详细信息' }],
    source: { kind: 'user' },
  }), 2001);
  applyTaskEvent(record, event('step/start', 3, 2002, { turn: 1, step: 1 }), 2002);
  assert.equal(stateOf(record), 'running');

  applyStreamFrame(record, { type: 'start' }, 2003);
  applyStreamFrame(record, { type: 'chunk', chunk: { type: 'reasoning-delta', text: '先读一下文件' } }, 2004);
  let view = buildOverlayState({ records: new Map([['s1', record]]), lang: 'zh', now: 3010 }).primary;
  assert.equal(view.state, 'running');
  assert.equal(view.statusLabel, '运行中');
  assert.equal(view.phaseText, '正在思考');
  assert.equal(view.title, '构建并验证悬浮进度插件 详细信息');
  assert.equal(view.percent, -1);
  assert.equal(view.elapsedText, '00:01');

  applyStreamFrame(record, { type: 'chunk', chunk: { type: 'text-delta', text: '先检查现有实现' } }, 2010);
  view = buildOverlayState({ records: new Map([['s1', record]]), lang: 'zh', now: 4010 }).primary;
  assert.equal(view.phaseText, '正在生成回复');
  assert.equal(view.preview, '先检查现有实现');
  assert.equal(view.elapsedText, '00:02');

  applyTaskEvent(record, event('assistant/message', 4, 2011, {
    message: { content: [{ type: 'text', text: '先检查现有实现' }] },
  }), 2011);
  applyStreamFrame(record, { type: 'end', outcome: { kind: 'committed' } }, 2012);
  applyTaskEvent(record, event('todo/write', 5, 2013, {
    todos: [
      { content: '读取现有代码', status: 'completed' },
      { content: '实现原生悬浮窗', status: 'in_progress' },
      { content: '验证并交付', status: 'pending' },
    ],
  }), 2013);
  view = buildOverlayState({ records: new Map([['s1', record]]), lang: 'zh', now: 5010 }).primary;
  assert.equal(view.percent, 33);
  assert.equal(view.metaLeft, '已完成 1 / 3');
  assert.equal(view.metaRight, '第 1 步 · 33%');
  assert.equal(view.preview, '当前：实现原生悬浮窗');

  applyTaskEvent(record, event('tool/call', 6, 2014, { callId: 'c1', name: 'read_file', arguments: '{}' }), 2014);
  view = buildOverlayState({ records: new Map([['s1', record]]), lang: 'zh', now: 6010 }).primary;
  assert.equal(view.phaseText, '正在执行工具 · read_file');

  applyTaskEvent(record, event('tool/result', 7, 2015, {
    message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }], isError: false },
  }), 2015);
  assert.equal(record.toolDone, 1);
  assert.equal(record.activeTools.size, 0);

  applyTaskEvent(record, event('approval/asked', 8, 2016, { id: 'a1', toolName: 'bash', reason: 'run a command' }), 2016);
  view = buildOverlayState({ records: new Map([['s1', record]]), lang: 'zh', now: 7010 }).primary;
  assert.equal(view.phaseText, '等待你确认权限 · bash');
  assert.equal(view.statusLabel, '待确认');
  assert.equal(view.attention, 'approval');
  applyTaskEvent(record, event('approval/decided', 9, 2017, { id: 'a1', outcome: 'allowed-once' }), 2017);
  assert.equal(record.pendingApprovals.size, 0);
  assert.equal(buildOverlayState({ records: new Map([['s1', record]]), lang: 'zh', now: 7011 }).primary.attention, null);

  applyTaskEvent(record, event('turn/end', 10, 2018, { turn: 1, reason: { kind: 'completed' } }), 2018);
  applyAgentStatus(record, 'idle', 2019);
  view = buildOverlayState({ records: new Map([['s1', record]]), lang: 'zh', now: 8010 }).primary;
  assert.equal(view.state, 'completed');
  assert.equal(view.statusLabel, '本轮已结束');
  assert.equal(view.phaseText, '本轮已结束，清单仍有未完成项');
  assert.equal(view.percent, 33);
  assert.equal(view.elapsedText, '用时 00:00');
  assert.equal(view.preview, '先检查现有实现');
});

test('selection prefers the requested session and counts other running tasks', () => {
  const a = createTaskRecord(fakeAgent('a'), 1000);
  applyTaskEvent(a, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(a, event('turn/end', 2, 1500, { reason: { kind: 'completed' } }), 1500);
  const b = createTaskRecord(fakeAgent('b'), 1000);
  applyTaskEvent(b, event('turn/start', 1, 2000, { turn: 1 }), 2000);
  const records = new Map([['a', a], ['b', b]]);

  let payload = buildOverlayState({ records, focusId: 'a', lang: 'zh', now: 3000 });
  assert.equal(payload.primary.id, 'a');
  assert.equal(payload.primary.state, 'completed');
  assert.equal(payload.runningCount, 1);
  assert.equal(payload.primaryId, 'a');
  assert.equal(payload.otherRunningCount, 1);
  assert.deepEqual(payload.otherChips, [{ kind: 'running', count: 1, text: '运行中 1' }]);

  payload = buildOverlayState({ records, focusId: 'b', lang: 'en', now: 3000 });
  assert.equal(payload.primary.id, 'b');
  assert.equal(payload.primary.statusLabel, 'Running');
  assert.equal(payload.primary.phaseText, 'Starting');
  assert.deepEqual(payload.otherChips, [{ kind: 'completed', count: 1, text: '1 done' }]);
  assert.equal(payload.labels.appTitle, 'Task float');

  payload = buildOverlayState({ records, focusId: null, now: 3000 });
  assert.equal(payload.primary.id, 'b');
});

test('a pinned window can omit the aggregate chips of the other tasks', () => {
  const a = createTaskRecord(fakeAgent('a'), 1000);
  applyTaskEvent(a, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(a, event('turn/end', 2, 1500, { reason: { kind: 'completed' } }), 1500);
  const b = createTaskRecord(fakeAgent('b'), 1000);
  applyTaskEvent(b, event('turn/start', 1, 2000, { turn: 1 }), 2000);
  const records = new Map([['a', a], ['b', b]]);

  const follow = buildOverlayState({ records, focusId: 'a', lang: 'zh', now: 3000 });
  assert.ok(follow.otherChips.length > 0);
  assert.ok(follow.otherRunningCount > 0);

  const pinned = buildOverlayState({ records, focusId: 'a', lang: 'zh', now: 3000, showOthers: false });
  assert.equal(pinned.primary.id, 'a');
  assert.equal(pinned.primary.state, 'completed');
  assert.deepEqual(pinned.otherChips, []);
  assert.equal(pinned.otherRunningCount, 0);
  assert.deepEqual(pinned.otherAttention, { approval: 0, answer: 0, error: 0, ended: 0, completed: 0, running: 0 });
});

test('list view shows only selected sessions, orders them by attention, caps rows and allows explicit subagents', () => {
  const a = createTaskRecord(fakeAgent('a'), 1000);
  applyTaskEvent(a, event('turn/start', 1, 1000, { turn: 1 }), 3000);
  const b = createTaskRecord(fakeAgent('b'), 1000);
  applyTaskEvent(b, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(b, event('turn/end', 2, 1500, { reason: { kind: 'completed' } }), 1500);
  const c = createTaskRecord(fakeAgent('c'), 1000);
  applyTaskEvent(c, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(c, event('turn/end', 2, 2000, { turn: 1, reason: { kind: 'error', error: { message: 'boom' } } }), 2000);
  const d = createTaskRecord(fakeAgent('d'), 1000);
  applyTaskEvent(d, event('turn/start', 1, 1000, { turn: 1 }), 2000);
  const child = createTaskRecord(fakeAgent('child', { header: { origin: 'subagent', delegationDepth: 1 } }), 1000);
  applyTaskEvent(child, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  const records = new Map([['a', a], ['b', b], ['c', c], ['d', d], ['child', child]]);

  const all = buildListState({ records, selectedIds: ['a', 'b', 'c', 'd'], lang: 'zh', now: 5000, maxItems: 10 });
  assert.equal(all.view, 'list');
  assert.deepEqual(all.items.map(item => item.id), ['c', 'a', 'd', 'b']);
  assert.equal(all.items[0].state, 'error');
  assert.equal(all.primary.id, 'c');
  assert.deepEqual(all.otherChips, []);
  assert.equal(all.moreText, '');
  assert.ok(!all.items.some(item => item.id === 'child'));

  const capped = buildListState({ records, selectedIds: ['a', 'b', 'c', 'd'], lang: 'zh', now: 5000, maxItems: 3 });
  assert.equal(capped.items.length, 3);
  assert.match(capped.moreText, /另有 1 个任务/);
  assert.equal(capped.primary.id, 'c');

  const picked = buildListState({ records, selectedIds: ['b', 'd'], lang: 'zh', now: 5000, maxItems: 10 });
  assert.deepEqual(picked.items.map(item => item.id), ['d', 'b']);

  const noSelection = buildListState({
    records,
    selectedIds: [],
    lang: 'zh',
    now: 5000,
    emptyTitle: '还没有选中的任务',
    emptyHint: '去标题栏选择',
  });
  assert.deepEqual(noSelection.items, []);
  assert.equal(noSelection.primary, null);
  assert.equal(noSelection.primaryId, null);
  assert.equal(noSelection.moreText, '');
  assert.equal(noSelection.labels.emptyTitle, '还没有选中的任务');
  assert.equal(noSelection.labels.emptyHint, '去标题栏选择');

  // A subagent can still be shown when selected explicitly.
  const withChild = buildListState({ records, selectedIds: ['child', 'a'], lang: 'zh', now: 5000, maxItems: 10 });
  assert.ok(withChild.items.some(item => item.id === 'child'));
  assert.ok(withChild.items.some(item => item.id === 'a'));

  // Omitting selectedIds keeps the legacy "all tasks" behaviour (null = all).
  const legacyAll = buildListState({ records, lang: 'zh', now: 5000, maxItems: 10 });
  assert.equal(legacyAll.items.length, 4);
  assert.ok(!legacyAll.items.some(item => item.id === 'child'));

  const empty = buildListState({ records: new Map(), selectedIds: [], lang: 'en', now: 5000 });
  assert.deepEqual(empty.items, []);
  assert.equal(empty.primary, null);
  assert.equal(empty.moreText, '');
});

test('subagent sessions stay out of the task count but can be focused explicitly', () => {
  const main = createTaskRecord(fakeAgent('main'), 1000);
  applyTaskEvent(main, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  const child = createTaskRecord(fakeAgent('child', { header: { origin: 'subagent', delegationDepth: 1 } }), 1000);
  applyTaskEvent(child, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  const records = new Map([['main', main], ['child', child]]);

  let payload = buildOverlayState({ records, focusId: null, lang: 'zh', now: 2000 });
  assert.equal(payload.runningCount, 1);
  assert.equal(payload.primary.id, 'main');

  payload = buildOverlayState({ records, focusId: 'child', lang: 'zh', now: 2000 });
  assert.equal(payload.primary.id, 'child');
  assert.equal(payload.runningCount, 1);
  assert.equal(payload.primaryId, 'child');
  assert.deepEqual(payload.otherChips, [{ kind: 'running', count: 1, text: '运行中 1' }]);
});

test('a completed turn whose checklist is fully checked says completed', () => {
  const record = createTaskRecord(fakeAgent('done'), 1000);
  applyTaskEvent(record, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(record, event('todo/write', 2, 1100, {
    todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'completed' }],
  }), 1100);
  applyTaskEvent(record, event('turn/end', 3, 2000, { reason: { kind: 'completed' } }), 2000);
  const view = buildOverlayState({ records: new Map([['done', record]]), lang: 'zh', now: 3000 }).primary;
  assert.equal(view.statusLabel, '已完成');
  assert.equal(view.phaseText, '本轮已完成');
  assert.equal(view.percent, 100);
});

test('terminal states and error details surface clearly', () => {
  const record = createTaskRecord(fakeAgent('err'), 1000);
  applyTaskEvent(record, event('turn/start', 1, 1000, { turn: 2 }), 1000);
  applyTaskEvent(record, event('tool/call', 2, 1100, { callId: 'c1', name: 'bash' }), 1100);
  applyTaskEvent(record, event('turn/end', 3, 2000, {
    turn: 2,
    reason: { kind: 'error', error: { message: 'provider unavailable' } },
  }), 2000);
  let payload = buildOverlayState({ records: new Map([['err', record]]), lang: 'zh', now: 3000 });
  assert.equal(payload.primary.state, 'error');
  assert.equal(payload.primary.statusLabel, '出错');
  assert.equal(payload.primary.phaseText, '执行出错：provider unavailable');
  assert.equal(payload.primary.percent, -1);

  payload = buildOverlayState({ records: new Map([['err', record]]), lang: 'en', now: 3000 });
  assert.equal(payload.primary.phaseText, 'Failed: provider unavailable');

  const warning = createTaskRecord(fakeAgent('warn'), 1000);
  applyTaskEvent(warning, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(warning, event('turn/end', 2, 2000, { reason: { kind: 'max-tokens' } }), 2000);
  assert.equal(buildOverlayState({ records: new Map([['warn', warning]]), now: 3000 }).primary.state, 'warning');

  const open = createTaskRecord(fakeAgent('open'), 1000);
  applyTaskEvent(open, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyAgentStatus(open, 'idle', 2000);
  assert.equal(stateOf(open), 'cancelled');
  assert.equal(open.turnOpen, false);
});

test('primaryId is the single source of truth for invalid, disposed, and empty focus', () => {
  const done = createTaskRecord(fakeAgent('done'), 1000);
  applyTaskEvent(done, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(done, event('turn/end', 2, 1500, { reason: { kind: 'completed' } }), 1500);
  const active = createTaskRecord(fakeAgent('active'), 1000);
  applyTaskEvent(active, event('turn/start', 1, 2000, { turn: 1 }), 2000);
  const one = new Map([['done', done]]);

  let payload = buildOverlayState({ records: one, focusId: 'session-not-live', lang: 'zh', now: 3000 });
  assert.equal(payload.primaryId, 'done');
  assert.equal(payload.primary.id, 'done');
  let status = buildStatusValue({ records: one, focusId: 'session-not-live', overlayRunning: true });
  assert.equal(status.primaryId, 'done');
  assert.equal(status.focusId, null);
  assert.equal(isExplicitFocusValid(one, 'session-not-live'), false);

  const two = new Map([['done', done], ['active', active]]);
  status = buildStatusValue({ records: two, focusId: 'active', overlayRunning: true });
  assert.equal(status.primaryId, 'active');
  assert.equal(status.focusId, 'active');
  payload = buildOverlayState({ records: two, focusId: 'active', now: 3000 });
  assert.equal(payload.primaryId, 'active');
  assert.equal(payload.primary.id, 'active');
  assert.equal(resolvePrimaryRecord(two, 'active').id, 'active');

  // Disposing the explicitly focused record falls back to the auto-selected primary.
  two.delete('active');
  status = buildStatusValue({ records: two, focusId: 'active', overlayRunning: true });
  assert.equal(status.primaryId, 'done');
  assert.equal(status.focusId, null);
  payload = buildOverlayState({ records: two, focusId: 'active', now: 3000 });
  assert.equal(payload.primaryId, 'done');

  const empty = new Map();
  payload = buildOverlayState({ records: empty, focusId: 'session-not-live', now: 3000 });
  assert.equal(payload.primaryId, null);
  assert.equal(payload.primary, null);
  status = buildStatusValue({ records: empty, focusId: 'session-not-live', overlayRunning: false });
  assert.equal(status.primaryId, null);
  assert.equal(status.focusId, null);
});

test('non-primary attention is aggregated by kind, prioritized, and never replaces explicit focus', () => {
  const main = createTaskRecord(fakeAgent('main'), 1000);
  applyTaskEvent(main, event('turn/start', 1, 9000, { turn: 1 }), 9000);
  applyAgentStatus(main, 'running', 9000);

  const plain = createTaskRecord(fakeAgent('plain'), 1000);
  applyTaskEvent(plain, event('turn/start', 1, 8000, { turn: 1 }), 8000);

  const approval = createTaskRecord(fakeAgent('approval'), 1000);
  applyTaskEvent(approval, event('turn/start', 1, 2000, { turn: 1 }), 2000);
  applyTaskEvent(approval, event('approval/asked', 2, 2500, { id: 'ap', toolName: 'bash' }), 2500);

  const answer = createTaskRecord(fakeAgent('answer'), 1000);
  applyTaskEvent(answer, event('turn/start', 1, 3000, { turn: 1 }), 3000);
  applyTaskEvent(answer, event('tool/call', 2, 3100, { callId: 'q1', name: 'ask_user_question' }), 3100);

  const error = createTaskRecord(fakeAgent('error'), 1000);
  applyTaskEvent(error, event('turn/start', 1, 4000, { turn: 1 }), 4000);
  applyTaskEvent(error, event('turn/end', 2, 4100, { reason: { kind: 'error', error: { message: 'boom' } } }), 4100);

  const ended = createTaskRecord(fakeAgent('ended'), 1000);
  applyTaskEvent(ended, event('turn/start', 1, 4500, { turn: 1 }), 4500);
  applyTaskEvent(ended, event('todo/write', 2, 4550, {
    todos: [{ content: 'A', status: 'completed' }, { content: 'B', status: 'pending' }],
  }), 4550);
  applyTaskEvent(ended, event('turn/end', 3, 4600, { reason: { kind: 'completed' } }), 4600);

  const completed = createTaskRecord(fakeAgent('completed'), 1000);
  applyTaskEvent(completed, event('turn/start', 1, 4700, { turn: 1 }), 4700);
  applyTaskEvent(completed, event('turn/end', 2, 4800, { reason: { kind: 'completed' } }), 4800);

  const records = new Map([
    ['main', main], ['plain', plain], ['approval', approval], ['answer', answer],
    ['error', error], ['ended', ended], ['completed', completed],
  ]);
  const expectedKinds = ['approval', 'answer', 'error', 'ended', 'completed', 'running'];

  let payload = buildOverlayState({ records, focusId: 'main', lang: 'zh', now: 10000 });
  assert.equal(payload.primaryId, 'main');
  assert.equal(payload.primary.state, 'running');
  assert.deepEqual(payload.otherChips.map(chip => chip.kind), expectedKinds);
  assert.deepEqual(payload.otherChips.map(chip => chip.text), [
    '待确认 1', '待回答 1', '出错 1', '本轮结束 1', '完成 1', '运行中 1',
  ]);
  assert.deepEqual(payload.otherAttention, {
    approval: 1, answer: 1, error: 1, ended: 1, completed: 1, running: 1,
  });
  assert.equal(payload.otherRunningCount, 1);

  const english = buildOverlayState({ records, focusId: 'main', lang: 'en', now: 10000 });
  assert.deepEqual(english.otherChips.map(chip => chip.text), [
    '1 approval', '1 answer', '1 failed', '1 ended', '1 done', '1 running',
  ]);

  payload = buildOverlayState({ records, focusId: 'approval', lang: 'zh', now: 10000 });
  assert.equal(payload.primaryId, 'approval');
  assert.equal(payload.primary.attention, 'approval');
  assert.equal(payload.otherAttention.approval, 0);
  assert.deepEqual(payload.otherChips.map(chip => chip.kind), ['answer', 'error', 'ended', 'completed', 'running']);

  // Auto mode puts attention-bearing tasks first regardless of newer activity.
  payload = buildOverlayState({ records, focusId: null, lang: 'zh', now: 10000 });
  assert.equal(payload.primaryId, 'approval');
  assert.equal(payload.primary.attention, 'approval');
  records.delete('approval');
  assert.equal(buildOverlayState({ records, focusId: null, now: 10000 }).primaryId, 'answer');
  records.delete('answer');
  assert.equal(buildOverlayState({ records, focusId: null, now: 10000 }).primaryId, 'error');
  records.delete('error');
  assert.equal(buildOverlayState({ records, focusId: null, now: 10000 }).primaryId, 'main');

  const status = buildStatusValue({ records, focusId: 'main', overlayRunning: true, fault: null });
  assert.equal(status.primaryId, 'main');
  assert.equal(status.focusId, 'main');
  assert.equal(status.attentionCount, 0);
  assert.equal(status.issueCount, 0);
  assert.equal(status.fault, null);

  const beforeRemoval = new Map([
    ['approval', approval], ['answer', answer], ['error', error],
  ]);
  const allStatus = buildStatusValue({ records: beforeRemoval, focusId: 'ghost', overlayRunning: false });
  assert.equal(allStatus.primaryId, 'approval');
  assert.equal(allStatus.focusId, null);
  assert.equal(allStatus.attentionCount, 2);
  assert.equal(allStatus.issueCount, 1);
  assert.equal(allStatus.overlayRunning, false);
});

test('new turns clear transient progress and the todo projection, and text extraction is safe', () => {
  assert.equal(textFromContent('plain'), 'plain');
  assert.equal(textFromContent([{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }]), 'a b');
  assert.equal(textFromContent(null), '');

  const record = createTaskRecord(fakeAgent('s'), 1000);
  applyTaskEvent(record, event('turn/start', 1, 1000, { turn: 1 }), 1000);
  applyTaskEvent(record, event('todo/write', 2, 1100, { todos: [{ content: 'A', status: 'completed' }] }), 1100);
  applyTaskEvent(record, event('tool/call', 3, 1200, { callId: 'c1', name: 'bash' }), 1200);
  applyTaskEvent(record, event('turn/end', 4, 1300, { reason: { kind: 'completed' } }), 1300);
  assert.equal(record.todos.length, 1);
  applyTaskEvent(record, event('turn/start', 5, 2000, { turn: 2 }), 2000);
  assert.equal(record.todos, null);
  assert.equal(record.toolCalls, 0);
  assert.equal(record.activeTools.size, 0);
  assert.equal(record.turn, 2);
  assert.equal(record.fallbackTitle, '');
});
