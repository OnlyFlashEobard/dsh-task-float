window.__ModuleLoader__.load({
  id: 'dsh-task-float',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const NS = 'taskFloat';
    const API_PATH = 'api/dsh-task-float';

    const DICTIONARIES = {
      zh: {
        open: '任务悬浮窗',
        running: '悬浮窗已开启',
        busy: '正在打开…',
        retry: '打开失败，点击重试',
        crashRetry: '异常退出，重试',
        shown: '正在显示',
        showHere: '在悬浮窗显示',
        openTitle: '打开置顶的任务进度悬浮窗，可一边刷视频一边查看 DSH 进度',
        currentTitle: '此会话已在独立悬浮窗中显示；点击可刷新内容',
        switchTitle: '为此会话打开一个独立的置顶悬浮窗，多个会话可同时显示',
        sidebarRunningTitle: '跟随悬浮窗已开启；点击可刷新跟随窗内容',
        busyTitle: '正在启动任务悬浮窗',
        countTitle: '当前运行中的任务数',
        countA11y: '，{count} 个任务运行中',
        attentionSuffix: '；{count} 个任务等你处理',
        issueSuffix: '；{count} 个任务出错',
        errorTitle: '任务悬浮窗不可用',
        sidebarLabel: '任务悬浮窗',
        arrangeLabel: '排列悬浮窗',
        arrangeTitle: '把 {count} 个悬浮窗排列成网格并全部前置',
        arrangeA11y: '排列悬浮窗，共 {count} 个',
        listSelected: '已选中',
        listSelectedTitle: '此会话已在任务列表中；点击从列表移除',
        listSwitchTitle: '把此会话加入任务列表悬浮窗',
        listSidebarRunningTitle: '任务列表悬浮窗已开启；点击刷新列表',
      },
      en: {
        open: 'Task float',
        running: 'Float is on',
        busy: 'Opening…',
        retry: 'Open failed — retry',
        crashRetry: 'Crashed — retry',
        shown: 'Shown here',
        showHere: 'Show in float',
        openTitle: 'Open the always-on-top task progress window and keep an eye on DSH while you do something else',
        currentTitle: 'This session is shown in its own Task float window; click to refresh it',
        switchTitle: 'Open a separate always-on-top float for this session; several sessions can be shown at once',
        sidebarRunningTitle: 'The follow window is open; click to refresh it',
        busyTitle: 'Starting Task float',
        countTitle: 'Running tasks',
        countA11y: ', {count} running',
        attentionSuffix: '; {count} need you',
        issueSuffix: '; {count} failed',
        errorTitle: 'Task float is unavailable',
        sidebarLabel: 'Task float',
        arrangeLabel: 'Arrange floats',
        arrangeTitle: 'Tile the {count} float windows into a grid and bring them all to the front',
        arrangeA11y: 'Arrange float windows, {count} open',
        listSelected: 'Selected',
        listSelectedTitle: 'This session is in the task list; click to remove it',
        listSwitchTitle: 'Add this session to the task list float',
        listSidebarRunningTitle: 'The task list window is open; click to refresh it',
      },
    };

    const CSS = [
      '.dsf-button{display:inline-flex;align-items:center;gap:6px;box-sizing:border-box;height:30px;padding:0 9px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12px;line-height:1;white-space:nowrap;cursor:pointer;transition:background-color .15s ease,border-color .15s ease,color .15s ease}',
      '.dsf-button:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.dsf-button:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}',
      '.dsf-button[disabled]{cursor:progress;opacity:.65}',
      '.dsf-button[data-on="true"]{border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}',
      '.dsf-button[data-error="true"]{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}',
      '.dsf-sidebar-action{position:relative;display:flex;align-items:center;gap:8px;box-sizing:border-box;width:100%;min-width:0;height:34px;padding:0 8px;border:0;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;font-size:12.5px;line-height:1;text-align:left;white-space:nowrap;cursor:pointer}',
      '.dsf-sidebar-action[data-compact="true"]{width:34px;justify-content:center;padding:0}',
      '.dsf-sidebar-action:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}',
      '.dsf-sidebar-action:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}',
      '.dsf-sidebar-action[disabled]{cursor:progress;opacity:.65}',
      '.dsf-sidebar-action[data-error="true"]{color:var(--dsw-alias-state-error-primary)}',
      '.dsf-sidebar-text{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis}',
      '.dsf-dot{flex:none;width:6px;height:6px;border-radius:50%;background:var(--dsw-alias-state-success-primary)}',
      '.dsf-dot[data-kind="attention"]{background:var(--dsw-alias-state-warn-primary)}',
      '.dsf-dot[data-kind="error"]{background:var(--dsw-alias-state-error-primary)}',
      '.dsf-count{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;box-sizing:border-box;border-radius:999px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font-size:10px;line-height:1;font-variant-numeric:tabular-nums}',
      '.dsf-count[data-compact="true"]{position:absolute;top:3px;right:3px;min-width:13px;height:13px;padding:0 2px;font-size:8.5px}',
    ].join('\n');

    function errorMessage(error) {
      if (error && typeof error.message === 'string' && error.message) return error.message;
      return typeof error === 'string' ? error : 'Unknown error';
    }

    async function callHost(payload) {
      const response = await fetch(API_PATH, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      let body = null;
      try {
        body = await response.json();
      } catch {
        // The status code below produces the user-facing error.
      }
      if (!response.ok || !body || body.ok !== true) {
        throw new Error(body && body.error && body.error.message ? body.error.message : `Task float request failed (HTTP ${response.status})`);
      }
      return body.value;
    }

    function createStore(getLocale) {
      let snapshot = {
        ready: false,
        mode: 'list',
        selectedSessions: [],
        windows: [],
        windowCount: 0,
        anyRunning: false,
        follow: null,
        runningTaskCount: 0,
        trackedTaskCount: 0,
        attentionCount: 0,
        issueCount: 0,
        error: null,
        actionErrors: {},
      };
      let timer = null;
      let disposed = false;
      let inFlight = false;
      const listeners = new Set();

      function publish(patch) {
        snapshot = { ...snapshot, ...patch };
        for (const listener of listeners) {
          try {
            listener();
          } catch {
            // A component listener is isolated from the shared store.
          }
        }
      }

      function applyValue(value, clearedKey = null) {
        const list = Array.isArray(value && value.windows)
          ? value.windows.filter(win => win && typeof win.key === 'string'
            && (win.kind === 'follow' || win.kind === 'pin')
            && (win.kind === 'follow' || typeof win.sessionId === 'string'))
          : [];
        const follow = list.find(win => win.kind === 'follow') || null;
        let actionErrors = snapshot.actionErrors;
        if (clearedKey !== null && Object.prototype.hasOwnProperty.call(actionErrors, clearedKey)) {
          actionErrors = { ...actionErrors };
          delete actionErrors[clearedKey];
        }
        publish({
          ready: true,
          mode: value?.mode === 'windows' ? 'windows' : 'list',
          selectedSessions: Array.isArray(value?.selectedSessions)
            ? value.selectedSessions.filter(id => typeof id === 'string')
            : [],
          windows: list,
          windowCount: list.length,
          anyRunning: list.some(win => win.running === true),
          follow,
          runningTaskCount: typeof value?.runningTaskCount === 'number' ? value.runningTaskCount : 0,
          trackedTaskCount: typeof value?.trackedTaskCount === 'number' ? value.trackedTaskCount : 0,
          attentionCount: typeof value?.attentionCount === 'number' ? value.attentionCount : 0,
          issueCount: typeof value?.issueCount === 'number' ? value.issueCount : 0,
          error: null,
          actionErrors,
        });
      }

      async function refresh() {
        if (inFlight || disposed) return;
        inFlight = true;
        try {
          const value = await callHost({ action: 'status', locale: getLocale() });
          if (!disposed) applyValue(value);
        } catch (error) {
          if (!disposed) publish({ error: errorMessage(error) });
        } finally {
          inFlight = false;
        }
      }

      return {
        subscribe(listener) {
          listeners.add(listener);
          return () => { listeners.delete(listener); };
        },
        getSnapshot() {
          return snapshot;
        },
        start() {
          disposed = false;
          refresh();
          timer = setInterval(refresh, 2500);
          return () => {
            disposed = true;
            if (timer !== null) clearInterval(timer);
            timer = null;
            listeners.clear();
          };
        },
        async launch(focusId) {
          const actionKey = focusId === null || focusId === undefined ? 'follow' : 'pin:' + focusId;
          try {
            const value = await callHost({ action: 'launch', focusId: focusId ?? null, locale: getLocale() });
            applyValue(value, actionKey);
            return value;
          } catch (error) {
            publish({ actionErrors: { ...snapshot.actionErrors, [actionKey]: errorMessage(error) } });
            throw error;
          }
        },
        async toggle(sessionId) {
          const actionKey = 'pin:' + sessionId;
          try {
            const value = await callHost({ action: 'toggle', sessionId, locale: getLocale() });
            applyValue(value, actionKey);
            return value;
          } catch (error) {
            publish({ actionErrors: { ...snapshot.actionErrors, [actionKey]: errorMessage(error) } });
            throw error;
          }
        },
        async arrange() {
          try {
            const value = await callHost({ action: 'arrange', locale: getLocale() });
            applyValue(value, 'arrange');
            return value;
          } catch (error) {
            publish({ actionErrors: { ...snapshot.actionErrors, arrange: errorMessage(error) } });
            throw error;
          }
        },
        refresh,
      };
    }

    function Glyph() {
      return h('svg', {
        width: 16,
        height: 16,
        viewBox: '0 0 20 20',
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      },
      h('rect', { x: 2.2, y: 3.3, width: 13.4, height: 10.4, rx: 2.4, stroke: 'currentColor', strokeWidth: 1.5 }),
      h('path', { d: 'M6.4 5.6h5.4', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      h('path', { d: 'M6 16.6h5', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      h('rect', { x: 10.2, y: 9.2, width: 7.6, height: 6.4, rx: 1.8, fill: 'var(--dsw-alias-bg-overlay)', stroke: 'currentColor', strokeWidth: 1.5 }),
      h('path', { d: 'M12.5 12h3.1', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round' }));
    }

    function Badge({ overlayRunning }) {
      return overlayRunning
        ? h('span', { className: 'dsf-dot', 'aria-hidden': true })
        : null;
    }

    function AlertDot({ attentionCount, issueCount }) {
      if (attentionCount > 0) {
        return h('span', { className: 'dsf-dot', 'data-kind': 'attention', 'aria-hidden': true });
      }
      if (issueCount > 0) {
        return h('span', { className: 'dsf-dot', 'data-kind': 'error', 'aria-hidden': true });
      }
      return null;
    }

    function ArrangeGlyph() {
      return h('svg', {
        width: 16,
        height: 16,
        viewBox: '0 0 20 20',
        fill: 'none',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      },
      h('rect', { x: 2.5, y: 2.5, width: 6.4, height: 6.4, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.5 }),
      h('rect', { x: 11.1, y: 2.5, width: 6.4, height: 6.4, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.5 }),
      h('rect', { x: 2.5, y: 11.1, width: 6.4, height: 6.4, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.5 }),
      h('rect', { x: 11.1, y: 11.1, width: 6.4, height: 6.4, rx: 1.6, stroke: 'currentColor', strokeWidth: 1.5 }));
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS);
        const subscribeLocale = listener => ctx.locale.subscribe(listener);
        const getLocaleSnapshot = () => ctx.locale.getSnapshot();
        const store = createStore(() => ctx.locale.getSnapshot().active);

        ctx.effect(() => ctx.locale.register(NS, DICTIONARIES), 'task-float: client dictionary');
        ctx.effect(() => store.start(), 'task-float: status polling');

        function useLocale() {
          return React.useSyncExternalStore(subscribeLocale, getLocaleSnapshot, getLocaleSnapshot);
        }

        function useStore() {
          return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
        }

        function HeaderAction(props) {
          useLocale();
          const snapshot = useStore();
          const [busy, setBusy] = React.useState(false);
          const sessionId = typeof props.sessionId === 'string' ? props.sessionId : null;
          const isList = snapshot.mode !== 'windows';
          const pinned = sessionId === null
            ? null
            : snapshot.windows.find(win => win.kind === 'pin' && win.sessionId === sessionId) || null;
          const actionKey = sessionId === null ? null : 'pin:' + sessionId;
          const actionError = actionKey === null ? null : snapshot.actionErrors[actionKey] || null;
          const fault = isList
            ? (snapshot.follow ? snapshot.follow.fault : null)
            : (pinned ? pinned.fault : null);
          const error = snapshot.error || actionError || (fault ? fault.message : null);
          const isCrash = !snapshot.error && !actionError && fault && fault.code === 'overlay-exited';
          const selected = isList && sessionId !== null && snapshot.selectedSessions.includes(sessionId);
          const on = isList ? selected : (pinned !== null && pinned.running === true);
          const hasWindows = snapshot.windowCount > 0;
          const failureLabel = isCrash ? t('crashRetry') : t('retry');
          const label = busy ? t('busy') : error ? failureLabel
            : isList ? (selected ? t('listSelected') : t('showHere'))
              : (on ? t('shown') : (hasWindows ? t('showHere') : t('open')));
          const suffix = snapshot.attentionCount > 0
            ? t('attentionSuffix', { count: snapshot.attentionCount })
            : snapshot.issueCount > 0 ? t('issueSuffix', { count: snapshot.issueCount }) : '';
          const title = (error
            ? `${t('errorTitle')}: ${error}`
            : busy ? t('busyTitle')
              : isList ? (selected ? t('listSelectedTitle') : t('listSwitchTitle'))
                : (on ? t('currentTitle') : (hasWindows ? t('switchTitle') : t('openTitle')))) + suffix;
          const a11yLabel = label + suffix + (snapshot.runningTaskCount > 0 ? t('countA11y', { count: snapshot.runningTaskCount }) : '');

          async function onClick() {
            if (busy) return;
            setBusy(true);
            try {
              await (isList ? store.toggle(sessionId) : store.launch(sessionId));
            } catch {
              // The shared store publishes the failure for this session's button.
            } finally {
              setBusy(false);
            }
          }

          return h(React.Fragment, null,
            h('style', { key: 'task-float-style' }, CSS),
            h('button', {
              type: 'button',
              className: 'dsf-button',
              onClick,
              disabled: busy,
              title,
              'aria-label': a11yLabel,
              'aria-busy': busy ? 'true' : 'false',
              'data-on': on ? 'true' : 'false',
              'data-error': error ? 'true' : 'false',
            },
            h(Glyph),
            h('span', null, label),
            h(AlertDot, { attentionCount: snapshot.attentionCount, issueCount: snapshot.issueCount }),
            snapshot.runningTaskCount > 0
              ? h('span', { className: 'dsf-count', title: t('countTitle') }, String(snapshot.runningTaskCount))
              : null,
            h(Badge, { overlayRunning: on })));
        }

        function SidebarAction(props) {
          useLocale();
          const snapshot = useStore();
          const [busy, setBusy] = React.useState(false);
          const follow = snapshot.follow;
          const actionError = snapshot.actionErrors.follow || null;
          const fault = follow ? follow.fault : null;
          const error = snapshot.error || actionError || (fault ? fault.message : null);
          const isCrash = !snapshot.error && !actionError && fault && fault.code === 'overlay-exited';
          const on = follow !== null && follow.running === true;
          const wide = props.wide === true;
          const failureLabel = isCrash ? t('crashRetry') : t('retry');
          const label = busy ? t('busy') : error ? failureLabel : t('sidebarLabel');
          const suffix = snapshot.attentionCount > 0
            ? t('attentionSuffix', { count: snapshot.attentionCount })
            : snapshot.issueCount > 0 ? t('issueSuffix', { count: snapshot.issueCount }) : '';
          const title = (error
            ? `${t('errorTitle')}: ${error}`
            : busy ? t('busyTitle') : on ? (snapshot.mode === 'windows' ? t('sidebarRunningTitle') : t('listSidebarRunningTitle')) : t('openTitle')) + suffix;
          const a11yLabel = label + suffix + (snapshot.runningTaskCount > 0 ? t('countA11y', { count: snapshot.runningTaskCount }) : '');

          async function onClick() {
            if (busy) return;
            setBusy(true);
            try {
              await store.launch(null);
            } catch {
              // The shared store publishes the failure for the sidebar button.
            } finally {
              setBusy(false);
            }
          }

          return h(React.Fragment, null,
            h('style', { key: 'task-float-style' }, CSS),
            h('button', {
              type: 'button',
              className: 'dsf-sidebar-action',
              'data-compact': wide ? 'false' : 'true',
              'data-error': error ? 'true' : 'false',
              onClick,
              disabled: busy,
              title,
              'aria-label': a11yLabel,
              'aria-busy': busy ? 'true' : 'false',
            },
            h(Glyph),
            wide ? h('span', { className: 'dsf-sidebar-text' }, label) : null,
            h(AlertDot, { attentionCount: snapshot.attentionCount, issueCount: snapshot.issueCount }),
            snapshot.runningTaskCount > 0
              ? h('span', {
                className: 'dsf-count',
                'data-compact': wide ? 'false' : 'true',
                title: t('countTitle'),
              }, String(snapshot.runningTaskCount))
              : null,
            wide ? h(Badge, { overlayRunning: on }) : null));
        }

        function ArrangeAction(props) {
          useLocale();
          const snapshot = useStore();
          const [busy, setBusy] = React.useState(false);
          const wide = props.wide === true;
          const count = snapshot.windowCount;
          // Shown only while there is a row worth arranging: two or more windows.
          if (snapshot.mode !== 'windows' || count < 2) return null;
          const actionError = snapshot.actionErrors.arrange || null;
          const error = actionError;
          const label = busy ? t('busy') : t('arrangeLabel');
          const title = error ? `${t('errorTitle')}: ${error}` : t('arrangeTitle', { count });
          const a11yLabel = t('arrangeA11y', { count });

          async function onClick() {
            if (busy) return;
            setBusy(true);
            try {
              await store.arrange();
            } catch {
              // The shared store publishes the arrange failure for this button.
            } finally {
              setBusy(false);
            }
          }

          return h(React.Fragment, null,
            h('style', { key: 'task-float-style' }, CSS),
            h('button', {
              type: 'button',
              className: 'dsf-sidebar-action',
              'data-compact': wide ? 'false' : 'true',
              'data-error': error ? 'true' : 'false',
              onClick,
              disabled: busy,
              title,
              'aria-label': a11yLabel,
              'aria-busy': busy ? 'true' : 'false',
            },
            h(ArrangeGlyph),
            wide ? h('span', { className: 'dsf-sidebar-text' }, label) : null));
        }

        ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
          name: 'conversation.session.header.utilities',
          id: 'task-float',
          order: 20,
        }, HeaderAction));

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'task-float',
          order: 20,
        }, SidebarAction));

        ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
          name: 'sidebar.footer.action',
          id: 'task-float-arrange',
          order: 21,
        }, ArrangeAction));
      },
    };
  },
});
