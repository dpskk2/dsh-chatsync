import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const source = fs.readFileSync(new URL('../lib/client.js', import.meta.url), 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
function all(node) {
  if (!node || typeof node !== 'object') return [];
  return [node, ...(node.children || []).flatMap(all)];
}
function text(node) {
  if (node == null || node === false) return '';
  return typeof node === 'object' ? (node.children || []).map(text).join(' ') : String(node);
}

// Load the shipped browser bundle through its normal slot registration contract.
// Only React hooks and HTTP transport are replaced; no user data or Git is accessed.
function harness(
  fetchImpl,
  componentName = 'SyncPreferences',
  {
    timers = true,
    confirm = () => false,
    interval,
    document,
    timeout = setTimeout,
    ui = {},
    shortPackage = false,
  } = {},
) {
  let hooks = [],
    cursor = 0,
    effects = [],
    bundle;
  const navigationCalls = [];
  const slots = new Map();
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props || {}, children: children.flat(Infinity) }),
    useState(initial) {
      const i = cursor++;
      if (!(i in hooks)) hooks[i] = typeof initial === 'function' ? initial() : initial;
      return [
        hooks[i],
        next => {
          hooks[i] = typeof next === 'function' ? next(hooks[i]) : next;
        },
      ];
    },
    useRef(initial) {
      const [ref] = react.useState({ current: initial });
      return ref;
    },
    useEffect(fn, deps) {
      const i = cursor++;
      if (!hooks[i] || !deps || deps.some((d, n) => d !== hooks[i][n])) effects.push(fn);
      hooks[i] = deps;
    },
    useLayoutEffect: (fn, deps) => react.useEffect(fn, deps),
    useMemo: fn => fn(),
    useCallback: fn => fn,
  };
  vm.runInNewContext(
    (shortPackage ? source.replaceAll('@dpskk2/dsh-chatsync', 'chatsync') : source).replace(
      'module.exports = {',
      'module.exports = { testComponents: { RecoveryReadableVersion, RecoveryReadableComparison, RecoveryTranscriptComparison, SessionForkNotice, RecoveryMarkdown, syncMessagePresentation, useSync, scrollDialogWheel, StorageOverview, SessionsDialog, SessionPreview, UsageDialog, HistoryDialog, BackupDialog, RemoteFilesDialog, WorkspaceLocations, SidebarVisibilityProvider, PluginPreferences, RepairPage, openRepairPage, GroupingRepairOverlay, installSendProtection, showSendBlock, DataHealth, recoveryRows, RecoveryDialog, RecoveryComparison, SyncPreferences, ConnectionSettings, RecoveryCenter, RecoveryItem, TransferReview, StartupSyncOverlay, StartupProgress, SyncIssues, TransferLine, STYLE },',
    ),
    {
      window: {
        confirm,
        __ModuleLoader__: {
          load(def) {
            bundle = def.factory(name => {
              if (name === '@deepseek-ai/dsh-client-ui-primitives') return ui;
              assert.equal(name, 'react');
              return react;
            });
          },
        },
      },
      fetch: fetchImpl,
      document,
      AbortSignal,
      getComputedStyle: node => node.style || {},
      setTimeout: timeout,
      clearTimeout,
      /* 设置分节内的状态轮询是 3s setInterval:测试里不真起定时器,避免进程被挂住 */
      setInterval: interval || (timers ? setInterval : () => 0),
      clearInterval: timers ? clearInterval : () => {},
    },
  );
  bundle.apply({
    inject: (names, callback) => {
      if (names.includes('layout'))
        callback({ layout: { selectPanel: id => navigationCalls.push(id) }, effect: () => {} });
    },
    slots: {
      inject: (_name, cb) => cb(),
      register: (meta, component) => {
        if (meta.name === 'plugins.bundle.config' && slots.has(meta.key)) throw Error('duplicate bundle settings key');
        slots.set(meta.id ?? meta.key, component);
        return () => slots.delete(meta.id ?? meta.key);
      },
    },
  });
  /* 设置分节本身就是一个组件(Section),直接用槽位注册到的组件;
     子组件(SyncPreferences / ConnectionSettings)仍按名字从分节树里取。 */
  const root = slots.get('dsh-sync-manage');
  const Preferences = componentName === 'Section' ? root : bundle.testComponents[componentName];
  hooks = [];
  cursor = 0;
  effects = [];
  return {
    functions: bundle.testComponents,
    slots,
    navigationCalls,
    render(props = {}) {
      cursor = 0;
      return Preferences({ busy: false, ...props });
    },
    async effects() {
      const pending = effects;
      effects = [];
      pending.forEach(fn => fn());
      await tick();
    },
  };
}
const response = data => Promise.resolve({ ok: true, json: async () => data });
const initial = { mode: 'manual', workspaceSync: true, enabled: true, intervalSeconds: 300 };

test('persisted current-sync messages render DeepSeek blue even with a stale failure flag', async () => {
  for (const lastOk of [false, true]) {
    const h = harness(
      url =>
        response(
          url.endsWith('/status')
            ? {
                ok: true,
                remote: 'https://github.com/fixture/test.git',
                lastOk,
                lastMessage: '已是最新,无需变更',
                lastDetail: { durationMs: 3 },
              }
            : { ok: true, config: initial },
        ),
      'Section',
      { timers: false },
    );
    h.render();
    await h.effects();
    const tree = h.render();
    const notice = all(tree).find(n => n.props.className?.includes('dss-current-status'));
    assert.equal(text(notice).trim(), '已是最新,无需变更');
    assert.equal(notice.props.role, 'status');
    assert.equal(notice.props.style.color, '#4d6bfe');
    assert.doesNotMatch(text(tree), /同步异常/);
    assert.equal(
      all(tree).some(n => n.props.className === 'dss-err' && text(n) === '已是最新,无需变更'),
      false,
    );
  }
});

test('no-change wording cannot hide a failed workspace or pending sync', () => {
  const { syncMessagePresentation } = harness(() => response({ ok: true })).functions;
  for (const message of ['当前已是最新无需同步', '当前已是最新，无需同步', '已是最新,无需变更']) {
    assert.equal(syncMessagePresentation(message, false, null).current, true);
  }
  for (const detail of [
    { error: 'network' },
    { deferred: true },
    { needsReview: true },
    { downloadPending: true },
    { workspaces: { total: 0, errors: [{ error: 'failed' }] } },
  ]) {
    const notice = syncMessagePresentation('已是最新,无需变更', false, detail);
    assert.equal(notice.current, false);
    assert.equal(notice.ok, false);
  }
});

test('manual sync keeps request errors in the existing status details and omits duplicate completion feedback', async () => {
  for (const error of ['', '无法连接同步服务']) {
    const status = {
      ok: true,
      remote: 'https://github.com/fixture/test',
      lastOk: true,
      lastDetail: { durationMs: 10 },
    };
    const h = harness(
      url => response(url.endsWith('/run') ? (error ? { ok: false, error } : { ok: true, detail: {} }) : status),
      'Section',
      { timers: false },
    );
    h.render();
    await h.effects();
    await all(h.render())
      .find(n => n.props.className?.includes('dss-run-button'))
      .props.onClick();
    const tree = h.render();
    const summary = all(tree).find(n => n.props.id === 'dss-run');
    const detail = all(summary).find(n => n.type === 'details');
    assert.equal(detail.props.open, error ? true : undefined);
    assert.match(text(summary), new RegExp(error ? '同步失败' : '同步完成'));
    if (error) assert.match(text(detail), new RegExp(error));
    assert.ok(!all(tree).some(n => n.props.className === 'dss-feedback'));
  }
});

test('project locations are visible without expanding and save only the chosen local path', async () => {
  const calls = [];
  const h = harness((url, options) => {
    calls.push({ url, body: options?.body && JSON.parse(options.body) });
    return response(
      url.endsWith('/workspaces')
        ? { ok: true, workspaces: [{ id: 'project-a', title: '项目 A', localPath: 'C:/projects/a' }] }
        : { ok: true, hint: '已保存本机位置。' },
    );
  }, 'WorkspaceLocations');
  let tree = h.render();
  await h.effects();
  await tick();
  tree = h.render();
  assert.match(text(tree), /C:\/projects\/a/);
  assert.ok(!all(tree).some(n => n.type === 'input' && n.props.type !== 'checkbox'));
  button(tree, '更改').props.onClick();
  tree = h.render();
  all(tree)
    .find(n => n.type === 'input' && n.props.type !== 'checkbox')
    .props.onChange({ target: { value: 'D:/project-a' } });
  tree = h.render();
  const save = () => all(h.render()).find(n => n.type === 'button' && text(n) === '保存本机位置');
  assert.equal(save().props.disabled, false);
  await save().props.onClick();
  assert.deepEqual(
    calls.map(c => c.url),
    ['/dsh-sync/api/data-health/workspaces', '/dsh-sync/api/data-health/workspace-path'],
  );
  assert.deepEqual(calls[1].body, { workspaceId: 'project-a', localPath: 'D:/project-a' });
  assert.match(text(h.render()), /已保存本机位置/);
  assert.equal(button(h.render({ busy: true }), '更改').props.disabled, true);
});

test('project selection keeps new projects automatic and excludes only unchecked ones', async () => {
  const calls = [];
  const h = harness(
    () =>
      response({
        ok: true,
        workspaces: [
          { id: 'project-a', title: '项目 A', localPath: 'C:/projects/a' },
          { id: 'project-b', title: '项目 B', localPath: 'C:/projects/b' },
        ],
      }),
    'WorkspaceLocations',
  );
  let tree = h.render({ excludedIds: ['project-b'], onSelectionChange: ids => calls.push(ids) });
  await h.effects();
  tree = h.render({ excludedIds: ['project-b'], onSelectionChange: ids => calls.push(ids) });
  const picks = all(tree).filter(n => n.type === 'input' && n.props.type === 'checkbox');
  assert.equal(picks.length, 2);
  assert.deepEqual(
    picks.map(n => n.props.checked),
    [true, false],
  );
  picks[0].props.onChange({ target: { checked: false } });
  assert.deepEqual([...calls[0]].sort(), ['project-a', 'project-b']);
  const selectAll = all(tree).find(n => n.type === 'button' && text(n) === '全选');
  assert.ok(selectAll);
});

test('data health scans only on demand and queues only the exact confirmed repair preview', async () => {
  const requests = [];
  const h = harness(
    (url, options) => {
      requests.push({ url, body: options?.body ? JSON.parse(options.body) : null });
      if (url.endsWith('/scan'))
        return response({
          ok: true,
          checkedLogs: 1,
          issues: [
            { key: 'damaged-log', kind: 'log', file: 'session.jsonl', message: '残缺日志', action: '预览可恢复内容' },
          ],
          workspaces: [],
        });
      const body = options?.body ? JSON.parse(options.body) : {};
      if (url.endsWith('/preview'))
        return response(
          body.candidateHash
            ? { ok: true, planId: 'exact-plan', warning: '保留原件，退出后修复', files: [{ file: 'session.jsonl' }] }
            : {
                ok: true,
                issue: { key: 'damaged-log' },
                warning: '请选择可靠来源',
                candidates: [{ hash: 'candidate-hash', source: '完整备份' }],
              },
        );
      return response({ ok: true, queued: true, hint: '已安排' });
    },
    'DataHealth',
    { timers: false, confirm: () => true },
  );
  h.render();
  assert.equal(requests.length, 0);
  const button = label => all(h.render()).find(n => n.type === 'button' && text(n) === label);
  await button('检查本机数据').props.onClick();
  await button('预览可恢复内容').props.onClick();
  await button('完整备份').props.onClick();
  assert.equal(
    requests.some(r => r.url.endsWith('/queue')),
    false,
  );
  await button('确认预览，安排修复').props.onClick();
  assert.deepEqual(requests.find(r => r.url.endsWith('/queue')).body, { planId: 'exact-plan' });
  assert.ok(button('取消修复安排'));
});

test('repair blockers open a dedicated repair page without acknowledging or starting sync', async () => {
  for (const [state, label] of [
    [
      { dataVerificationPending: true, lastOk: false, lastDetail: { error: 'old saved repair message' } },
      '前往核对修复结果',
    ],
    [{ queuedRepairs: 1, lastOk: false }, '前往处理修复安排'],
  ]) {
    const calls = [];
    const h = harness(
      url => {
        calls.push(url);
        return response(
          url.endsWith('/status')
            ? { ok: true, remote: 'https://github.com/fixture/data', ...state }
            : { ok: true, config: initial },
        );
      },
      'Section',
      { timers: false },
    );
    let closed = 0;
    const sectionProps = { close: () => closed++ };
    h.render(sectionProps);
    await h.effects();
    let tree = h.render(sectionProps);
    assert.match(text(tree), /同步已暂停/);
    const jump = all(tree).find(n => n.type === 'button' && text(n) === label);
    assert.equal(jump.props['aria-controls'], 'dss-repair-page');
    jump.props.onClick();
    tree = h.render(sectionProps);
    assert.deepEqual(h.navigationCalls, ['dsh-sync-repair']);
    assert.equal(closed, 1, 'leaving the native Settings modal uses its owner-provided close action');
    assert.equal(
      all(tree).some(n => n.type?.name === 'DataHealth'),
      false,
    );
    assert.equal(
      calls.some(url => /\/verify$|\/run$|\/scan$/.test(url)),
      false,
    );
  }
});

test('clear version record appears only for a version pause and does nothing when not confirmed', async () => {
  const pause =
    '同步仓库中的设置由较新的 DSH 0.2.2-rc.1 写入，本机是 0.2.1-rc.5，本轮暂停同步设置；把这台电脑的 DSH 更新到 0.2.2-rc.1 或更新版本后自动恢复。会话和附件照常同步。';
  for (const [detail, shown] of [
    [{ settingsPause: pause, settingsPauseVersions: { own: '0.2.1-rc.5', other: '0.2.2-rc.1' } }, true],
    [{ settingsPause: pause }, false],
    [{}, false],
  ]) {
    const calls = [];
    let confirmed = '';
    const h = harness(
      (url, options) => {
        calls.push({ url, body: options?.body });
        if (url.endsWith('/settings-version/reset')) return response({ ok: true, backups: 2 });
        return response(
          url.endsWith('/status')
            ? { ok: true, remote: 'https://github.com/fixture/data', lastOk: true, lastDetail: detail }
            : { ok: true, config: initial },
        );
      },
      'Section',
      {
        timers: false,
        confirm: message => {
          confirmed = message;
          return false;
        },
      },
    );
    h.render();
    await h.effects();
    const tree = h.render();
    const button = all(tree).find(n => n.type === 'button' && text(n) === '清除版本记录');
    assert.equal(Boolean(button), shown, JSON.stringify(detail));
    if (!button) continue;
    await button.props.onClick();
    assert.equal(confirmed, '清除 DSH 0.2.2-rc.1 的版本记录，由这台电脑接管设置同步？当前设置会先另存为恢复记录。');
    assert.equal(
      calls.some(call => /settings-version|\/run$/.test(call.url)),
      false,
      'a cancelled confirmation sends nothing',
    );
  }
});

test('a confirmed clear sends the shown version and then starts a sync', async () => {
  const calls = [];
  const h = harness(
    (url, options) => {
      calls.push({ url, body: options?.body ? JSON.parse(options.body) : null });
      if (url.endsWith('/settings-version/reset')) return response({ ok: true, backups: 2 });
      if (url.endsWith('/run')) return response({ ok: true, summary: '同步完成' });
      return response(
        url.endsWith('/status')
          ? {
              ok: true,
              remote: 'https://github.com/fixture/data',
              lastOk: true,
              lastDetail: { settingsPause: 'x', settingsPauseVersions: { own: '0.2.1', other: '0.2.2' } },
            }
          : { ok: true, config: initial },
      );
    },
    'Section',
    { timers: false, confirm: () => true },
  );
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.type === 'button' && text(n) === '清除版本记录')
    .props.onClick();
  await h.effects();
  const reset = calls.findIndex(call => call.url === '/dsh-sync/api/settings-version/reset');
  assert.ok(reset >= 0);
  assert.deepEqual(calls[reset].body, { expectedVersion: '0.2.2' });
  assert.ok(calls.findIndex(call => call.url === '/dsh-sync/api/run') > reset, calls.map(call => call.url).join(','));
});

test('repair verification stays visible and clears only after successful explicit acknowledgment', async () => {
  let succeeds = false,
    changed = 0;
  const calls = [];
  const props = { expanded: true, onVerified: () => changed++ };
  const h = harness(
    url => {
      calls.push(url);
      return response(
        url.endsWith('/scan')
          ? { ok: true, checkedLogs: 0, issues: [], verificationPending: true }
          : succeeds
            ? { ok: true, hint: '已记录，可以手动同步' }
            : { ok: false, error: '保存失败' },
      );
    },
    'DataHealth',
    { timers: false },
  );
  h.render(props);
  await h.effects();
  let tree = h.render(props);
  assert.match(text(tree), /左侧项目和会话列表.*最近几条消息.*立即同步/);
  assert.equal(calls.filter(url => url.endsWith('/scan')).length, 1);
  assert.equal(
    calls.some(url => url.endsWith('/verify')),
    false,
  );
  assert.equal(tree.type, 'section');
  assert.equal(tree.props.onToggle, undefined);
  const confirm = () => all(h.render(props)).find(n => n.type === 'button' && text(n) === '已检查修复结果，允许同步');
  await confirm().props.onClick();
  assert.ok(confirm());
  assert.equal(changed, 0);
  assert.match(text(h.render(props)), /保存失败/);
  succeeds = true;
  await confirm().props.onClick();
  assert.equal(confirm(), undefined);
  assert.equal(changed, 1);
  assert.equal(
    calls.some(url => url.endsWith('/run')),
    false,
  );
});

test('sync status shows an inline light and actionable state without duplicating automation settings', async () => {
  for (const [state, expected] of [
    [{ lastOk: true }, '同步完成'],
    [{ lastOk: false }, '同步失败'],
    [{ lastOk: false, lastDetail: { failure: { op: 'push' } } }, '上传失败'],
    [{ lastOk: false, lastDetail: { failure: { op: 'fetch' } } }, '下载失败'],
    [{ lastOk: false, dataVerificationPending: true }, '修复完成，待核对'],
    [{ lastOk: false, dataVerificationPending: true, lastDetail: { cancelled: true } }, '修复完成，待核对'],
    [{ lastOk: true, lastDetail: { downloadPending: true } }, '有内容待取回'],
    [{ lastOk: false, lastDetail: { needsReview: true } }, '等待确认'],
    [{ lastOk: false, lastDetail: { cancelled: true } }, '同步已取消'],
    [{ queuedRepairs: 1 }, '有修复待执行'],
    [{}, '尚未同步'],
  ]) {
    const h = harness(
      url =>
        response(
          url.endsWith('/status')
            ? {
                ok: true,
                remote: 'https://github.com/fixture/hidden.git',
                branch: 'hidden-branch',
                workspaceCount: 3,
                auto: true,
                ...state,
              }
            : { ok: true, config: initial },
        ),
      'Section',
      { timers: false },
    );
    h.render();
    await h.effects();
    const tree = h.render();
    const summary = all(tree).find(n => n.props.id === 'dss-run');
    const line = all(summary).find(n => n.props.className?.includes('dss-sync-title'));
    assert.equal(text(all(line).find(n => n.props.role === 'status')).trim(), expected);
    assert.doesNotMatch(text(summary), /自动同步已开启|传输完成/);
    assert.doesNotMatch(text(tree), /hidden.git|hidden-branch|3 个工作区|立即重启|手动重启|交接与换机检查/);
    assert.ok(!all(summary).some(n => n.props['aria-label'] === '同步后分组检查'));
    const settings = all(tree).find(n => n.props['data-sync-settings']);
    assert.equal(settings.type, 'div');
    assert.ok(!all(tree).some(n => n.props['aria-label'] === '同步后分组检查'));
  }
  assert.doesNotMatch(source, /API\.restart|dsh-sync-restart-guide|取消会保留已完成/);
});

test('ungrouped notice survives failed startup, deduplicates dismissal and rearms after unarchive', async () => {
  let poll,
    snapshot = { ok: true, enabled: true, count: 0, signature: '', busy: false };
  const requests = [];
  const h = harness(
    url => {
      requests.push(url);
      return response(snapshot);
    },
    'GroupingRepairOverlay',
    {
      timers: false,
      interval: fn => {
        poll = fn;
        return 0;
      },
    },
  );
  h.render();
  await h.effects();
  assert.equal(h.render(), null);
  snapshot = { ...snapshot, count: 1, signature: 'old', issueKey: 'membership:old' };
  await poll();
  assert.equal(h.render(), null);
  await poll();
  let tree = h.render();
  assert.match(text(tree), /发现 1 个未分组会话/);
  assert.ok(
    requests.every(url => url.endsWith('/grouping')),
    'no dependency on startup success or network sync',
  );
  all(tree)
    .find(n => n.type === 'button' && text(n) === '稍后处理')
    .props.onClick();
  await poll();
  await poll();
  assert.equal(h.render(), null);
  snapshot = { ...snapshot, count: 0, signature: '' };
  await poll(); // archived
  snapshot = { ...snapshot, count: 1, signature: 'old' };
  await poll();
  await poll(); // unarchived
  tree = h.render();
  assert.match(text(tree), /发现 1 个未分组会话/);
  assert.equal(
    all(tree).some(n => n.type === 'details' || n.type?.name === 'DataHealth'),
    false,
  );
  assert.doesNotMatch(text(tree), /登记|完全退出|检查与修复|原件/);
  assert.deepEqual(
    all(tree)
      .filter(n => n.type === 'button')
      .map(text),
    ['去处理', '稍后处理'],
  );
  all(tree)
    .find(n => n.type === 'button' && text(n) === '去处理')
    .props.onClick();
  assert.deepEqual(h.navigationCalls, ['dsh-sync-repair']);
  assert.equal(h.render(), null);
});

test('grouping automation respects busy and disabled state', async () => {
  let poll,
    snapshot = { ok: true, enabled: false, count: 1, signature: 'a', busy: false };
  const h = harness(() => response(snapshot), 'GroupingRepairOverlay', {
    timers: false,
    interval: fn => {
      poll = fn;
      return 0;
    },
  });
  h.render();
  await h.effects();
  await poll();
  assert.equal(h.render(), null);
  snapshot.enabled = true;
  snapshot.busy = true;
  await poll();
  assert.equal(h.render(), null);
  snapshot.busy = false;
  await poll();
  assert.match(text(h.render()), /发现/);
  all(h.render())
    .find(n => text(n) === '稍后处理')
    .props.onClick();
});

test('the processing page shows grouped tasks directly, with no folded repair area or automatic write', async () => {
  const calls = [];
  const h = harness(
    (url, options) => {
      calls.push({ url, body: options?.body && JSON.parse(options.body) });
      return response(
        url.endsWith('/scan')
          ? {
              ok: true,
              checkedLogs: 1,
              issues: [],
              ungroupedSessions: [
                {
                  key: 'grouping:one',
                  kind: 'grouping',
                  sessionId: 'one',
                  file: 'sessions/encoded/log',
                  cwd: 'C:/old',
                  title: '我的旧聊天',
                },
              ],
            }
          : {
              ok: true,
              relocation: true,
              recoveryId: 'r',
              expectedHash: 'hash',
              workspaces: [{ id: 'w', title: '本机项目' }],
              warning: '原件保留',
            },
      );
    },
    'DataHealth',
    { timers: false },
  );
  const props = { expanded: true, grouping: true };
  h.render(props);
  await h.effects();
  let tree = h.render(props);
  assert.equal(tree.type, 'section');
  assert.match(text(tree), /1 个未分组会话.*我的旧聊天.*查看处理方案/);
  assert.doesNotMatch(text(tree), /保存位置|修复备份|尚未正确登记/);
  assert.equal(calls.length, 1);
  await all(tree)
    .find(n => n.type === 'button' && text(n) === '查看处理方案')
    .props.onClick();
  tree = h.render(props);
  assert.match(text(tree), /处理方案.*将此会话放入哪个本机项目/);
  assert.deepEqual(calls[1].body, { key: 'grouping:one', relocate: true });
  assert.equal(all(tree).find(n => n.type === 'button' && text(n) === '在本机项目继续会话').props.disabled, true);
  assert.equal(
    calls.some(c => /\/import$|\/queue$/.test(c.url)),
    false,
  );
});

test('the dedicated repair page receives grouping navigation and always renders its task area', () => {
  const h = harness(() => response({ ok: true }), 'RepairPage', { timers: false });
  h.functions.openRepairPage({ mode: 'grouping' });
  const tree = h.render();
  assert.equal(tree.props['aria-label'], '处理未分组会话');
  const health = all(tree).find(n => n.type?.name === 'DataHealth');
  assert.equal(health.props.grouping, true);
  assert.equal(health.props.expanded, true);
  const heading = all(tree).find(n => n.type?.name === 'SyncPageHeading');
  assert.equal(heading.props.title, '处理未分组会话');
  button(heading.type(heading.props), '返回同步').props.onClick();
  assert.deepEqual(h.navigationCalls, ['dsh-sync-repair', 'dsh-sync']);
});

test('opening grouping repair previews the current issue and preserves an already queued plan', async () => {
  for (const queued of [0, 1]) {
    const requests = [];
    const h = harness(
      (url, options) => {
        requests.push({ url, body: options?.body && JSON.parse(options.body) });
        return response(
          url.endsWith('/scan')
            ? { ok: true, checkedLogs: 1, issues: [{ key: 'membership:a' }], queued }
            : { ok: true, planId: 'new-plan', warning: '原件保留' },
        );
      },
      'DataHealth',
      { timers: false },
    );
    h.render({ expanded: true, initialIssueKey: 'membership:a' });
    await h.effects();
    const tree = h.render({ expanded: true, initialIssueKey: 'membership:a' });
    assert.equal(
      requests.some(r => r.url.endsWith('/preview')),
      !queued,
    );
    assert.equal(
      requests.some(r => r.url.endsWith('/queue')),
      false,
    );
    assert.match(text(tree), queued ? /已有已确认的修复安排/ : /确认预览，安排修复/);
  }
});

test('startup errors stay nonmodal until an old-session send is attempted', async () => {
  const h = harness(
    () => response({ ok: true, allowed: false, startup: { required: true, phase: 'error', message: 'offline' } }),
    'StartupSyncOverlay',
    { timers: false },
  );
  h.render();
  await h.effects();
  assert.equal(h.render().type.name, 'UpdateNotice');
  assert.equal(
    all(h.render()).some(n => n.type === 'dialog'),
    false,
  );
  h.functions.showSendBlock({ sessionId: 'old', message: '消息未发送，输入内容已保留' });
  const tree = h.render();
  assert.match(tree.props.title, /还不能发送/);
  assert.match(text(tree), /消息未发送.*输入内容已保留/);
  assert.ok(all(tree).some(n => n.type === 'button' && text(n) === '返回编辑'));
});

test('settings expose progress without a cancellation action', async () => {
  for (const component of ['Section']) {
    let finish;
    const calls = [];
    const h = harness(
      (url, options) => {
        calls.push(url);
        if (url.endsWith('/run'))
          return new Promise(resolve => {
            finish = resolve;
          });
        if (url.endsWith('/progress')) return response({ running: true, stage: 'fetch', label: '获取远端状态…' });
        return response(
          url.endsWith('/status')
            ? { ok: true, remote: 'https://github.com/u/data' }
            : { ok: true, config: initial, conflicts: [] },
        );
      },
      component,
      { timers: false },
    );
    h.render();
    await h.effects();
    const button = all(h.render()).find(n => n.type === 'button' && text(n).includes('立即同步'));
    const running = button.props.onClick({ currentTarget: null });
    await tick();
    await tick();
    const tree = h.render();
    assert.doesNotMatch(text(tree), /取消同步|正在停止/);
    assert.equal(
      calls.some(url => url.endsWith('/cancel')),
      false,
    );
    finish({ json: async () => ({ ok: true, summary: '同步完成', detail: {} }) });
    await running;
  }
});

test('content changes save immediately, failed saves return to the confirmed selection', async () => {
  let fail = true,
    saved,
    current = { ...initial };
  const h = harness((_url, options) => {
    if (!options) return response({ ok: true, config: current });
    saved = JSON.parse(options.body);
    if (fail) return response({ ok: false, error: 'fixture save failed' });
    current = { ...current, ...saved };
    return response({ ok: true, config: current });
  });
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.props['aria-label'] === '聊天附件')
    .props.onChange({ target: { checked: false } });
  assert.equal(saved.contentScope.attachments, false);
  assert.match(text(h.render()), /fixture save failed/);
  assert.equal(all(h.render()).find(n => n.props['aria-label'] === '聊天附件').props.checked, true);
  fail = false;
  await all(h.render())
    .find(n => n.props['aria-label'] === '聊天附件')
    .props.onChange({ target: { checked: false } });
  assert.equal(all(h.render()).find(n => n.props['aria-label'] === '聊天附件').props.checked, false);
  assert.doesNotMatch(text(h.render()), /已保存/);
});

test('manual transfer requires explicit preview confirmation and sends only its current ID', async () => {
  const requests = [];
  let detail = null;
  const h = harness(
    (url, options) => {
      if (url.endsWith('/run')) {
        requests.push(JSON.parse(options.body));
        detail =
          requests.length === 1
            ? { needsReview: true, review: { id: 'current-preview', summary: '本次删除较多' } }
            : {};
        return response({ ok: requests.length > 1, detail });
      }
      return response(
        url.endsWith('/status')
          ? { ok: true, remote: 'https://github.com/u/data', lastDetail: detail }
          : { ok: true, config: initial, conflicts: [] },
      );
    },
    'Section',
    {
      timers: false,
      confirm: () => {
        throw Error('must show inline preview');
      },
    },
  );
  h.render();
  await h.effects();
  const button = all(h.render()).find(n => n.type === 'button' && text(n).includes('立即同步'));
  await button.props.onClick({ currentTarget: null });
  await tick();
  await tick();
  assert.equal(requests.length, 1);
  const card = all(h.render()).find(n => n.type.name === 'TransferReview');
  assert.equal(card.props.review.summary, '本次删除较多');
  const view = harness(() => response({}), 'TransferReview', { timers: false });
  const tree = view.render(card.props);
  assert.match(text(tree), /本次删除较多/);
  await all(tree)
    .find(n => n.type === 'button')
    .props.onClick();
  await tick();
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(requests[1].approval, 'current-preview');
  assert.equal(all(h.render()).find(n => n.type.name === 'TransferReview').props.review, null);
});

test('a missing-files preview leads with restore and lets users leave without approval', async () => {
  const answers = [];
  let dismissed = false;
  const view = harness(() => response({}), 'TransferReview', { timers: false });
  const props = {
    review: {
      id: 'delete-id',
      summary: '这台电脑上缺少 12 个之前已同步的文件',
      confirmLabel: '确认删除',
      alternatives: [{ id: 'restore-id', action: 'restore', label: '从远端取回' }],
    },
    busy: false,
    onConfirm: id => answers.push(id),
    onDismiss: () => (dismissed = true),
  };
  const tree = view.render(props);
  const buttons = all(tree).filter(n => n.type === 'button');
  assert.deepEqual(buttons.map(text), ['从远端取回', '确认删除', '暂不处理']);
  assert.match(buttons[0].props.className, /dss-primary/);
  assert.match(buttons[1].props.className, /dss-danger/);
  buttons[2].props.onClick();
  assert.equal(dismissed, true);
  assert.deepEqual(answers, []);
  const collapsed = view.render({ ...props, collapsed: true, onExpand: () => (dismissed = false) });
  assert.match(text(collapsed), /缺少文件，待处理/);
  all(collapsed)
    .find(n => n.type === 'button' && text(n) === '处理缺少文件')
    .props.onClick();
  assert.equal(dismissed, false);
  buttons[0].props.onClick();
  buttons[1].props.onClick();
  assert.deepEqual(answers, ['restore-id', 'delete-id']);
});

test('startup running, offline and old review snapshots never open a dialog by themselves', async () => {
  for (const phase of ['running', 'review', 'error', 'pending', 'offline']) {
    const h = harness(
      () => response({ ok: true, startup: { required: true, phase, review: { summary: 'stale' } } }),
      'StartupSyncOverlay',
      { timers: false },
    );
    h.render();
    await h.effects();
    assert.equal(
      all(h.render()).some(n => n.type === 'dialog'),
      false,
      phase,
    );
    assert.equal(h.render().type.name, 'UpdateNotice');
  }
});

test('composer preflight rejects queue, steer and attachment sends before transport, and never resends automatically', async () => {
  let allowed = false,
    calls = 0;
  const h = harness(() => response({ ok: true, allowed, message: '消息未发送' }), 'StartupSyncOverlay', {
    timers: false,
  });
  h.render();
  await h.effects();
  const service = {
    async sendSession() {
      calls++;
      return { kind: 'success' };
    },
  };
  const restore = h.functions.installSendProtection(service),
    attachmentIds = ['keep-file'];
  for (const mode of ['queue', 'steer']) {
    assert.equal((await service.sendSession({ sessionId: 'old' }, 'keep draft', attachmentIds, mode)).kind, 'error');
    assert.equal(calls, 0);
    assert.deepEqual(attachmentIds, ['keep-file']);
  }
  assert.match(h.render().props.title, /还不能发送/);
  allowed = true;
  await tick();
  assert.equal(calls, 0);
  assert.equal((await service.sendSession({ sessionId: 'old' }, 'keep draft', attachmentIds, 'queue')).kind, 'success');
  assert.equal(calls, 1);
  restore();
});

test('startup distinguishes actual transfer percentage and unknown progress', () => {
  const transfer = harness(() => response({}), 'TransferLine', { timers: false });
  const t = transfer.render({ t: { op: 'fetch', pct: 72, done: 72, total: 100, size: 1048576, speed: 524288 } });
  assert.equal(all(t).find(n => n.props.role === 'progressbar').props['aria-valuenow'], 72);
  assert.match(text(t), /72%/);
  assert.match(text(t), /72 \/ 100/);
  const p = harness(() => response({}), 'StartupProgress', { timers: false });
  const waiting = p.render({
    progress: { stage: 'wait-lock', label: '等待', startedAt: Date.now() },
    phase: 'running',
  });
  assert.match(text(waiting), /另一端正在同步/);
  assert.equal(all(waiting).find(n => n.props.role === 'progressbar').props['aria-valuenow'], undefined);
});

test('switches save only their changed fields without a save button or setup navigation', async () => {
  const requests = [];
  let current = { ...initial },
    refreshed = 0,
    continued = 0;
  const h = harness((_url, options) => {
    if (!options) return response({ ok: true, config: current });
    const patch = JSON.parse(options.body);
    requests.push(patch);
    current = { ...current, ...patch };
    return response({ ok: true, config: current });
  });
  const props = { onChanged: () => refreshed++, onSaved: () => continued++ };
  h.render(props);
  await h.effects();
  await all(h.render(props))
    .find(n => n.props['aria-label'] === '自动同步')
    .props.onClick();
  await all(h.render(props))
    .find(n => n.props['aria-label'] === '项目文件')
    .props.onChange({ target: { checked: false } });
  assert.deepEqual(requests, [{ automatic: false }, { workspaceSync: false }]);
  assert.equal(refreshed, 2);
  assert.equal(continued, 0);
  const tree = h.render(props);
  assert.equal(tree.type, 'div');
  assert.ok(!all(tree).some(n => n.props.type === 'submit'));
  assert.doesNotMatch(text(tree), /已保存/);
  assert.match(text(tree), /上传到对话的图片、文件/);
  assert.match(text(tree), /项目文件夹中的文件/);
  assert.doesNotMatch(text(tree), /修改后需保存|当前自动同步已关闭|始终使用已保存/);
});

test('legacy auto mode never exposes periodic or idle upload controls', async () => {
  const h = harness(() => response({ ok: true, config: { ...initial, mode: 'auto', intervalSeconds: 30 } }));
  h.render();
  await h.effects();
  const tree = h.render();
  assert.equal(all(tree).filter(n => n.props.type === 'number').length, 0);
  assert.doesNotMatch(text(tree), /后台检查|空闲后|每.*分钟/);
  assert.ok(all(tree).find(n => n.props['aria-label'] === '启动时自动同步').props.checked);
  assert.ok(all(tree).find(n => n.props['aria-label'] === '退出时自动同步').props.checked);
});

test('one immediate master switch respects explicit pauses regardless of legacy mode', async () => {
  for (const mode of ['manual', 'auto'])
    for (const enabled of [false, true]) {
      const requests = [];
      let current = { ...initial, mode, enabled };
      const h = harness((_url, options) => {
        if (options) {
          const patch = JSON.parse(options.body);
          requests.push(patch);
          current = { ...current, ...patch };
        }
        return response({ ok: true, config: current });
      });
      h.render();
      await h.effects();
      const tree = h.render();
      assert.equal(all(tree).filter(n => n.props.role === 'switch').length, 1);
      assert.equal(all(tree).find(n => n.props.role === 'switch').props['aria-checked'], enabled);
      assert.equal(all(tree).filter(n => n.props.type === 'checkbox').length, 7);
      assert.deepEqual(requests, []);
      await all(tree)
        .find(n => n.props.role === 'switch')
        .props.onClick();
      assert.deepEqual(requests, [{ automatic: !enabled }]);
    }
});

test('default backup needs no address or checkbox and saves automatic repository creation', async () => {
  const calls = [];
  const h = harness((url, options) => {
    if (options?.body) calls.push({ url, body: JSON.parse(options.body) });
    if (url.endsWith('/account')) return response({ ok: true, owner: 'alice' });
    if (url.endsWith('/check')) return response({ ok: true, message: '将在首次同步时创建仓库。' });
    return response({ ok: true, config: { remote: '', autoRepo: true } });
  }, 'ConnectionSettings');
  h.render();
  await h.effects();
  h.render();
  await h.effects();
  const tree = h.render();
  assert.equal(
    all(tree).some(n => n.type === 'input'),
    false,
  );
  assert.equal(button(tree, '使用 GitHub 仓库').props.className, 'dss-pill');
  assert.match(text(tree), /alice 账号下的 dsh-sync 私有仓库/);
  await tree.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(calls, [{ url: '/dsh-sync/api/connection', body: { remote: '', expectedRemote: '' } }]);
  assert.match(text(h.render()), /首次同步/);
});

test('configured backup hides its address until an explicit edit and cancel discards the draft without saving', async () => {
  let posts = 0;
  const remote = 'git@gitee.com:alice/dsh-sync2.git';
  const remoteWeb = { url: 'https://gitee.com/alice/dsh-sync2', label: 'Gitee' };
  const h = harness((_url, options) => {
    if (options) posts++;
    return response({ ok: true, config: { remote, remoteWeb, autoRepo: false } });
  }, 'ConnectionSettings');
  h.render();
  await h.effects();
  let tree = h.render();
  assert.equal(
    all(tree).some(n => n.type === 'input'),
    false,
  );
  const link = all(tree).find(n => n.props.href === 'https://gitee.com/alice/dsh-sync2');
  assert.equal(link, undefined);
  assert.match(text(all(tree).find(n => n.props.className === 'dss-title-status')), /同步仓库 已连接/);
  assert.doesNotMatch(text(tree), /不受支持/);
  assert.equal(helpPanel(tree), undefined);
  all(tree)
    .find(n => n.type === 'button' && text(n) === '更换同步仓库')
    .props.onClick();
  tree = h.render();
  // A connected Gitee repository opens the login help on the other-hosts tab only.
  const panel = all(tree).find(n => n.props.role === 'tabpanel');
  assert.equal(panel.props['aria-labelledby'], 'dss-login-help-tab-other');
  assert.ok(text(panel).includes('git ls-remote https://gitee.com/用户名/dsh-sync.git'));
  assert.doesNotMatch(text(panel), /GitHub CLI/);
  all(tree)
    .find(n => n.type === 'input')
    .props.onChange({ target: { value: 'https://github.com/alice/draft.git' } });
  tree = h.render();
  all(tree)
    .find(n => n.type === 'button' && text(n) === '取消')
    .props.onClick();
  h.render();
  await h.effects();
  assert.equal(
    all(h.render()).some(n => n.type === 'input'),
    false,
  );
  assert.equal(posts, 0);
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '更换同步仓库')
    .props.onClick();
  assert.equal(all(h.render()).find(n => n.type === 'input').props.value, remote);
});

const helpTabs = tree => all(tree).filter(n => n.props.role === 'tab');
const helpPanel = tree => all(tree).find(n => n.props.role === 'tabpanel');
const selectedHelpTab = tree => helpTabs(tree).find(n => n.props['aria-selected'] === true);

test('login help shows one tab at a time and opens on GitHub before a repository is connected', async () => {
  const h = harness(() => response({ ok: true, config: { remote: '', autoRepo: true } }), 'ConnectionSettings');
  h.render({ setup: true });
  await h.effects();
  let tree = h.render({ setup: true });
  assert.equal(all(tree).find(n => n.props['aria-label'] === '登录帮助').type, 'section');
  assert.ok(!all(tree).some(n => n.type === 'details'));
  assert.deepEqual(
    helpTabs(tree).map(n => text(n)),
    ['GitHub 仓库', 'Gitee、GitLab 等其他托管站'],
  );
  assert.equal(all(tree).find(n => n.props.role === 'tablist').props['aria-label'], '仓库类型');
  assert.equal(all(tree).filter(n => n.props.role === 'tabpanel').length, 1);
  assert.equal(selectedHelpTab(tree).props.id, 'dss-login-help-tab-github');
  assert.deepEqual(
    helpTabs(tree).map(n => n.props.tabIndex),
    [0, -1],
  );
  for (const tab of helpTabs(tree)) {
    assert.equal(tab.type, 'button');
    assert.equal(tab.props.type, 'button');
    assert.equal(tab.props['aria-controls'], helpPanel(tree).props.id);
  }
  let panel = helpPanel(tree);
  assert.equal(panel.props['aria-labelledby'], 'dss-login-help-tab-github');
  assert.equal(
    text(all(panel).find(n => n.type === 'strong' && n.props.className === 'dss-gh-proxy')),
    '如需通过代理访问 GitHub，请确保已通过环境变量为 GitHub CLI（gh）配置可用代理，或已启用能够代理 GitHub 流量的 TUN 模式',
  );
  assert.deepEqual(
    all(panel)
      .filter(n => n.props.className === 'dss-command')
      .map(n => text(n)),
    ['gh auth login --hostname github.com --git-protocol https --web'],
  );
  assert.match(text(panel), /根据指引完成授权。/);
  assert.deepEqual(
    all(panel)
      .filter(n => n.type === 'a')
      .map(n => text(n)),
    ['Git', 'GitHub CLI'],
  );
  // The terminal diagram contains a single sequence and no real account.
  const badges = all(panel).filter(n => n.props.className === 'dss-gh-badge');
  assert.deepEqual(
    badges.map(n => text(n)),
    ['1', '2', '3', '4', '5'],
  );
  assert.doesNotMatch(text(panel), /终端里会看到这些|Sign up|点 Authorize/);
  assert.equal(all(panel).filter(n => n.props.role === 'img').length, 1);
  assert.match(text(panel), /One-time code \(\s*ABCD-1234\s*\) copied to clipboard/);
  assert.match(text(panel), /Logged in as 你的用户名/);
  assert.ok(all(panel).some(n => n.props.role === 'img' && /终端授权过程/.test(n.props['aria-label'])));

  // Clicking another tab switches the single panel.
  helpTabs(tree)[1].props.onClick();
  tree = h.render({ setup: true });
  assert.equal(selectedHelpTab(tree).props.id, 'dss-login-help-tab-other');
  assert.deepEqual(
    helpTabs(tree).map(n => n.props['aria-selected']),
    [false, true],
  );
  panel = helpPanel(tree);
  assert.equal(all(panel).filter(n => n.props.className === 'dss-gh-badge').length, 0);
  assert.deepEqual(
    all(panel)
      .filter(n => n.props.className === 'dss-command')
      .map(n => text(n)),
    ['git ls-remote https://gitee.com/用户名/dsh-sync.git'],
  );
  assert.match(text(panel), /按 Git 的提示输入该站的账号和密码或访问令牌。/);
  assert.match(text(panel), /或 SSH 地址：为这台电脑生成 SSH 密钥/);
  assert.deepEqual(
    all(panel)
      .filter(n => n.type === 'a')
      .map(n => text(n)),
    ['Git', '其他托管站说明'],
  );

  // Arrow keys move between tabs and wrap around.
  const keyed = [];
  const tablist = () => all(h.render({ setup: true })).find(n => n.props.role === 'tablist');
  tablist().props.onKeyDown({ key: 'ArrowRight', preventDefault: () => keyed.push('right') });
  assert.equal(selectedHelpTab(h.render({ setup: true })).props.id, 'dss-login-help-tab-github');
  tablist().props.onKeyDown({ key: 'ArrowLeft', preventDefault: () => keyed.push('left') });
  assert.equal(selectedHelpTab(h.render({ setup: true })).props.id, 'dss-login-help-tab-other');
  tablist().props.onKeyDown({ key: 'Enter', preventDefault: () => keyed.push('enter') });
  assert.deepEqual(keyed, ['right', 'left']);
});

test('login help opens on the tab of the connected repository', async () => {
  for (const [config, tab] of [
    [{ remote: 'https://github.com/alice/dsh-sync.git', remoteWeb: { label: 'GitHub', url: 'x' } }, 'github'],
    [{ remote: 'git@gitee.com:alice/dsh-sync.git', remoteWeb: { label: 'Gitee', url: 'x' } }, 'other'],
  ]) {
    const h = harness(() => response({ ok: true, config: { autoRepo: false, ...config } }), 'ConnectionSettings');
    h.render({ setup: true });
    await h.effects();
    const tree = h.render({ setup: true });
    assert.equal(all(tree).find(n => n.props['aria-label'] === '登录帮助').type, 'section');
    assert.ok(!all(tree).some(n => n.type === 'details'));
    assert.equal(selectedHelpTab(tree).props.id, 'dss-login-help-tab-' + tab, config.remote);
    assert.equal(helpPanel(tree).props['aria-labelledby'], 'dss-login-help-tab-' + tab);
  }
});

test('connection form submits a custom repository for server verification', async () => {
  let saved;
  const config = { remote: '', branch: 'my-existing-backup', autoRepo: true };
  const h = harness((_url, options) => {
    if (!options) return response({ ok: true, config });
    assert.equal(_url, '/dsh-sync/api/connection');
    saved = JSON.parse(options.body);
    return response({ ok: true, config: { ...config, remote: saved.remote, autoRepo: false } });
  }, 'ConnectionSettings');
  h.render();
  await h.effects();
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '使用其他仓库（实验性）')
    .props.onClick();
  let tree = h.render();
  all(tree)
    .find(n => n.type === 'input' && n.props.type === 'text')
    .props.onChange({ target: { value: ' https://github.com/alice/existing.git ' } });
  tree = h.render();
  await tree.props.onSubmit({ preventDefault() {} });
  assert.deepEqual(saved, { remote: 'https://github.com/alice/existing.git', expectedRemote: '' });
  assert.match(text(h.render()), /已验证并保存同步仓库/);
  assert.equal(
    all(h.render()).some(n => n.type === 'input'),
    false,
  );
  assert.doesNotMatch(text(tree), /同步分支|新建私有仓库/);
  assert.ok(
    all(tree)
      .filter(n => n.type === 'a')
      .every(n => n.props.href.startsWith('https://') && n.props.rel.includes('noopener')),
  );
});

test('connection form preserves user input on failure and blocks writes while syncing', async () => {
  let posts = 0;
  const h = harness((_url, options) => {
    if (!options)
      return response({
        ok: true,
        config: { remote: 'https://github.com/alice/data.git', branch: 'main', autoRepo: false },
      });
    posts++;
    return response({ ok: false, error: '请完成同步后重试' });
  }, 'ConnectionSettings');
  h.render();
  await h.effects();
  await h.render({ busy: true }).props.onSubmit({ preventDefault() {} });
  assert.equal(posts, 0);
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '更换同步仓库')
    .props.onClick();
  await h.render().props.onSubmit({ preventDefault() {} });
  assert.match(text(h.render()), /请完成同步后重试/);
  assert.equal(all(h.render()).find(n => n.type === 'input').props.value, 'https://github.com/alice/data.git');
  assert.doesNotMatch(text(h.render()), /连接设置已保存/);
});

test('background status refresh never replaces an unsaved connection draft', async () => {
  let calls = 0;
  const h = harness(url => {
    if (url.endsWith('/config')) calls++;
    return response({ ok: true, config: { remote: '', branch: 'main', autoRepo: true } });
  }, 'ConnectionSettings');
  h.render({ remote: '' });
  await h.effects();
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '使用其他仓库（实验性）')
    .props.onClick();
  all(h.render({ remote: '' }))
    .find(n => n.type === 'input')
    .props.onChange({ target: { value: 'https://github.com/alice/draft.git' } });
  h.render({ remote: 'https://github.com/alice/auto-created.git' });
  await h.effects();
  const tree = h.render({ remote: 'https://github.com/alice/auto-created.git' });
  assert.equal(all(tree).find(n => n.type === 'input').props.value, 'https://github.com/alice/draft.git');
  assert.equal(calls, 1);
});

test('failed config loading offers a working retry', async () => {
  let calls = 0;
  const h = harness(() =>
    ++calls === 1 ? Promise.reject(new Error('连接失败')) : response({ ok: true, config: initial }),
  );
  h.render();
  await h.effects();
  let tree = h.render();
  assert.match(text(tree), /连接失败/);
  all(tree)
    .find(n => n.type === 'button')
    .props.onClick();
  h.render();
  await h.effects();
  tree = h.render();
  assert.ok(all(tree).some(n => n.props.role === 'switch'));
  assert.equal(calls, 2);
});

test('a malformed success response is a recoverable load error', async () => {
  const h = harness(() => response({ ok: true }));
  h.render();
  await h.effects();
  assert.match(text(h.render()), /无法读取同步偏好/);
});

test('failed immediate toggles show the actual persisted value and the error', async () => {
  const h = harness((_url, options) =>
    response(options ? { ok: false, error: '磁盘只读' } : { ok: true, config: initial }),
  );
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.props['aria-label'] === '自动同步')
    .props.onClick();
  const tree = h.render();
  assert.equal(all(tree).find(n => n.props['aria-label'] === '自动同步').props['aria-checked'], true);
  assert.match(text(tree), /磁盘只读/);
  assert.doesNotMatch(text(tree), /已保存/);
});

test('syncing blocks immediate settings writes', async () => {
  let posts = 0;
  const h = harness((_url, options) => {
    if (options) posts++;
    return response({ ok: true, config: { ...initial, enabled: false } });
  });
  h.render();
  await h.effects();
  const tree = h.render({ busy: true });
  assert.equal(all(tree).find(n => n.type === 'fieldset').props.disabled, true);
  await all(tree)
    .find(n => n.props.role === 'switch')
    .props.onClick();
  assert.equal(posts, 0);
  assert.equal(all(tree).find(n => n.props.role === 'switch').props['aria-checked'], false);
});

test('pending immediate saves prevent same-tick duplicate writes and report their pending state', async () => {
  let finish,
    posts = 0;
  const pending = [];
  const h = harness((_url, options) => {
    if (!options) return response({ ok: true, config: initial });
    posts++;
    return new Promise(resolve => {
      finish = () => resolve({ json: async () => ({ ok: true, config: { ...initial, automatic: true } }) });
    });
  });
  const props = { onSavingChange: value => pending.push(value) };
  h.render(props);
  await h.effects();
  const button = all(h.render(props)).find(n => n.props.role === 'switch');
  const saving = button.props.onClick();
  await button.props.onClick();
  assert.equal(posts, 1);
  assert.equal(all(h.render(props)).find(n => n.type === 'fieldset').props.disabled, true);
  assert.deepEqual(pending, [true]);
  finish();
  await saving;
  assert.deepEqual(pending, [true, false]);
  assert.equal(all(h.render(props)).find(n => n.type === 'fieldset').props.disabled, false);
});

test('unsupported old repository is shown without silently converting it', async () => {
  const h = harness(
    () =>
      response({ ok: true, config: { remote: 'https://gitee.com/alice/data.git', branch: 'main', autoRepo: false } }),
    'ConnectionSettings',
  );
  h.render();
  await h.effects();
  assert.match(text(h.render()), /现有地址不受支持/);
  assert.equal(
    all(h.render()).some(n => n.type === 'input'),
    false,
  );
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '更换同步仓库')
    .props.onClick();
  assert.equal(all(h.render()).find(n => n.type === 'input').props.value, 'https://gitee.com/alice/data.git');
  assert.equal(
    all(h.render()).some(n => n.props.type === 'password'),
    false,
  );
});

test('first setup gates navigation, focuses committed headings and keeps the last step concise', async () => {
  const focused = [];
  const h = harness(
    url => response(url.endsWith('/status') ? { ok: true, remote: '' } : { ok: true, config: initial, conflicts: [] }),
    'Section',
    { timers: false, document: { getElementById: id => ({ focus: () => focused.push(id) }) } },
  );
  h.render();
  await h.effects();
  let tree = h.render();
  assert.ok(all(tree).some(n => n.type?.name === 'ConnectionSettings'));
  assert.ok(!all(tree).some(n => n.type?.name === 'SyncPreferences'));
  const steps = view =>
    all(all(view).find(n => n.props['aria-label'] === '同步设置步骤')).filter(n => n.type === 'button');
  assert.deepEqual(
    steps(tree).map(n => n.props.disabled),
    [true, true, true],
  );
  steps(tree)[2].props.onClick();
  assert.equal(
    all(h.render()).some(n => n.props.id === 'dss-run'),
    false,
  );
  await h.effects();
  const candidate = { config: { remote: '', branch: 'backup' }, hint: '将复用 dsh-sync 私有仓库。' };
  all(tree)
    .find(n => n.type?.name === 'ConnectionSettings')
    .props.onSaved(candidate);
  tree = h.render();
  await h.effects();
  assert.deepEqual(
    steps(tree).map(n => n.props.disabled),
    [false, true, true],
  );
  assert.ok(!all(tree).some(n => n.type?.name === 'ConnectionSettings'));
  all(tree)
    .find(n => n.type?.name === 'SyncPreferences')
    .props.onSaved(initial);
  tree = h.render();
  await h.effects();
  assert.ok(all(tree).some(n => n.props.id === 'dss-run'));
  assert.ok(!all(tree).some(n => n.props.id === 'dss-result'));
  assert.doesNotMatch(text(tree), /会话、聊天附件、设置、项目文件|同步分支：backup|已取回/);
  assert.ok(all(tree).some(n => n.type?.name === 'NetworkStatus'));
  assert.deepEqual(focused, ['dss-setup-heading-2', 'dss-setup-heading-3']);
  steps(tree)[0].props.onClick();
  tree = h.render();
  await h.effects();
  assert.equal(all(tree).find(n => n.type?.name === 'ConnectionSettings').props.candidate, candidate);
  assert.equal(focused.at(-1), 'dss-setup-heading-1');
});

test('a failed setup repository check leaves the user on the same step', async () => {
  const requests = [];
  const h = harness((_url, options) => {
    if (!options) return response({ ok: true, config: { remote: '', branch: 'main', autoRepo: true } });
    requests.push(JSON.parse(options.body));
    return response({ ok: false, error: '无法验证仓库' });
  }, 'ConnectionSettings');
  const props = { setup: true, onSaved: () => assert.fail('must stay on step one') };
  h.render(props);
  await h.effects();
  await h.render(props).props.onSubmit({ preventDefault() {} });
  assert.match(text(h.render(props)), /无法验证仓库/);
  assert.deepEqual(requests, [
    { remote: '', expectedRemote: '', expectedBranch: 'main', expectedAutoRepo: true, validateOnly: true },
  ]);
});

test('first sync rechecks scope and binds the confirmed connection to the manual run', async () => {
  const requests = [];
  const target = { remote: '', branch: 'main', autoRepo: true };
  const h = harness(
    (url, options) => {
      if (options) requests.push([url.split('/').at(-1), JSON.parse(options.body)]);
      if (url.endsWith('/config')) return response({ ok: true, config: { ...initial, workspaceSync: false } });
      if (url.endsWith('/connection')) return response({ ok: true, config: target });
      if (url.endsWith('/run')) return response({ ok: true });
      return response({ ok: true, remote: '' });
    },
    'Section',
    { timers: false },
  );
  h.render();
  await h.effects();
  all(h.render())
    .find(n => n.type?.name === 'ConnectionSettings')
    .props.onSaved({
      remote: '',
      expectedRemote: '',
      expectedBranch: 'main',
      expectedAutoRepo: true,
      config: target,
      defaultOwner: 'alice',
    });
  all(h.render())
    .find(n => n.type?.name === 'SyncPreferences')
    .props.onSaved(initial);
  const runButton = () => all(h.render()).find(n => n.type === 'button' && text(n).trim() === '立即同步');
  await runButton().props.onClick();
  assert.match(text(h.render()), /同步范围已变化/);
  assert.deepEqual(requests, []);
  assert.equal(runButton(), undefined);
  all(h.render())
    .find(n => n.type?.name === 'SyncPreferences')
    .props.onSaved({ ...initial, workspaceSync: false });
  await runButton().props.onClick();
  assert.deepEqual(requests, [
    ['connection', { remote: '', expectedRemote: '', expectedBranch: 'main', expectedAutoRepo: true }],
    [
      'run',
      {
        expectedConnection: {
          ...target,
          defaultOwner: 'alice',
          scope: {
            sessions: true,
            attachments: true,
            settings: true,
            syncInstructions: false,
            workspaceSync: false,
          },
        },
      },
    ],
  ]);
  assert.doesNotMatch(text(h.render()), /日常同步|第一次设置/);
});

test('a failed first setup scope save stays on the same step until it is read back and retried', async () => {
  let succeeds = false,
    config;
  const setupScope = {
    contentScope: { sessions: true, attachments: false, settings: false },
    syncInstructions: false,
    workspaceSync: false,
  };
  const h = harness((_url, options) =>
    response(
      options
        ? succeeds
          ? { ok: true, config: { ...initial, ...JSON.parse(options.body) } }
          : { ok: false, error: '保存失败' }
        : { ok: true, config: initial },
    ),
  );
  const props = { setup: true, setupScope, onSaved: actual => (config = actual) };
  h.render(props);
  await h.effects();
  await button(h.render(props), '继续').props.onClick();
  const failed = h.render(props);
  assert.match(text(failed), /保存失败/);
  assert.equal(button(failed, '继续').props.disabled, true);
  assert.equal(config, undefined);
  button(failed, '重新读取').props.onClick();
  h.render(props);
  await h.effects();
  succeeds = true;
  await button(h.render(props), '继续').props.onClick();
  assert.deepEqual(config.contentScope, setupScope.contentScope);
});

test('daily sync is the default for configured users after restart, success or failure', async () => {
  for (const lastOk of [null, true, false]) {
    const h = harness(
      url =>
        response(
          url.endsWith('/status')
            ? { ok: true, remote: 'https://github.com/u/data', lastOk, lastSyncAt: 1 }
            : { ok: true, config: initial, conflicts: [] },
        ),
      'Section',
      { timers: false },
    );
    h.render();
    await h.effects();
    let tree = h.render();
    assert.ok(all(tree).some(n => n.props.id === 'dss-run'));
    assert.ok(all(tree).some(n => n.type?.name === 'ConnectionSettings'));
    assert.ok(!all(tree).some(n => n.props['aria-label'] === '同步设置步骤'));
    assert.ok(!all(tree).some(n => n.type?.name === 'RecoveryCenter'));
    assert.ok(all(tree).some(n => n.props['data-storage-entry']));
    assert.ok(!all(tree).some(n => n.props['data-storage-row']));
    assert.equal(all(tree).find(n => n.props['data-sync-settings']).type, 'div');
    assert.ok(all(tree).some(n => n.type?.name === 'ConnectionSettings'));
    assert.ok(all(tree).some(n => n.type?.name === 'SyncPreferences'));
    assert.ok(!all(tree).some(n => n.type?.name === 'ContentScopeSettings'));
    assert.ok(
      all(tree).some(n => n.props.id === 'dss-run'),
      'settings disclosure never replaces daily sync',
    );
  }
});

test('startup and exit choices save independently without an interval setting', async () => {
  const requests = [];
  let current = { ...initial, automatic: true, autoPullOnStart: true, autoPushOnExit: true };
  const h = harness((_url, options) => {
    if (options) {
      const p = JSON.parse(options.body);
      requests.push(p);
      current = { ...current, ...p };
    }
    return response({ ok: true, config: current });
  });
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.props['aria-label'] === '启动时自动同步')
    .props.onChange({ target: { checked: false } });
  await all(h.render())
    .find(n => n.props['aria-label'] === '退出时自动同步')
    .props.onChange({ target: { checked: false } });
  assert.deepEqual(requests, [{ autoPullOnStart: false }, { autoPushOnExit: false }]);
  assert.equal(all(h.render()).filter(n => n.props.type === 'number').length, 0);
});

test('lost save response is reconciled with the committed configuration', async () => {
  let current = { ...initial };
  const h = harness((_url, options) => {
    if (!options) return response({ ok: true, config: current });
    current = { ...current, ...JSON.parse(options.body) };
    return Promise.reject(new Error('response lost'));
  });
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.props.role === 'switch')
    .props.onClick();
  assert.equal(all(h.render()).find(n => n.props.role === 'switch').props['aria-checked'], false);
  assert.match(text(h.render()), /response lost/);
  assert.doesNotMatch(text(h.render()), /已保存/);
});

test('unconfirmed save disables controls until a successful reread', async () => {
  let reads = 0,
    offline = true;
  const h = harness((_url, options) => {
    if (options) return Promise.reject(new Error('offline'));
    if (++reads > 1 && offline) return Promise.reject(new Error('offline'));
    return response({ ok: true, config: initial });
  });
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.props.role === 'switch')
    .props.onClick();
  assert.match(text(h.render()), /保存状态未知/);
  assert.equal(all(h.render()).find(n => n.type === 'fieldset').props.disabled, true);
  offline = false;
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '重新读取')
    .props.onClick();
  h.render();
  await h.effects();
  assert.equal(all(h.render()).find(n => n.type === 'fieldset').props.disabled, false);
});

test('host overrides are displayed without claiming the requested switch is enabled', async () => {
  const h = harness((_url, options) => response({ ok: true, config: { ...initial, automatic: false } }));
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.props.role === 'switch')
    .props.onClick();
  assert.equal(all(h.render()).find(n => n.props.role === 'switch').props['aria-checked'], false);
  assert.match(text(h.render()), /受宿主配置限制/);
});

test('first setup starts with every content category unchecked and saves only the chosen scope on Continue', async () => {
  let current = { ...initial, automatic: true },
    advanced = 0;
  const requests = [];
  const h = harness((_url, options) => {
    if (!options) return response({ ok: true, config: current });
    const patch = JSON.parse(options.body);
    requests.push(patch);
    current = { ...current, ...patch };
    return response({ ok: true, config: current });
  });
  const props = {
    setup: true,
    onScopeChange: scope => {
      props.setupScope = scope;
    },
    onSaved: () => advanced++,
  };
  h.render(props);
  await h.effects();
  let tree = h.render(props);
  for (const label of ['会话', '聊天附件', '设置', '指令与技能', '项目文件'])
    assert.equal(checkbox(tree, label).props.checked, false);
  assert.equal(button(tree, '继续').props.disabled, true);
  assert.ok(!all(tree).some(n => n.type?.name === 'WorkspaceLocations'));
  checkbox(tree, '项目文件').props.onChange({ target: { checked: true } });
  tree = h.render(props);
  const locations = all(tree).find(n => n.type?.name === 'WorkspaceLocations');
  assert.ok(locations.props.setup);
  assert.equal(button(tree, '继续').props.disabled, true);
  locations.props.onPendingChange(false);
  tree = h.render(props);
  assert.equal(button(tree, '继续').props.disabled, false);
  assert.deepEqual(requests, []);
  await button(tree, '继续').props.onClick();
  assert.equal(advanced, 1);
  assert.deepEqual(requests, [
    {
      contentScope: { sessions: false, attachments: false, settings: false },
      syncInstructions: false,
      workspaceSync: true,
    },
  ]);
});

test('pending preferences prevent connection writes and starting a transfer', async () => {
  const requests = [];
  const h = harness(
    (url, options) => {
      if (options) requests.push(url);
      return response(
        url.endsWith('/status')
          ? { ok: true, remote: 'https://github.com/u/data' }
          : { ok: true, config: initial, conflicts: [] },
      );
    },
    'Section',
    { timers: false },
  );
  h.render();
  await h.effects();
  all(h.render())
    .find(n => n.type?.name === 'SyncPreferences')
    .props.onSavingChange(true);
  const tree = h.render();
  assert.equal(all(tree).find(n => n.type === 'button' && text(n).includes('立即同步')).props.disabled, true);
  assert.equal(all(tree).find(n => n.type?.name === 'ConnectionSettings').props.busy, true);
  assert.deepEqual(requests, []);
});

test('legacy manual mode can enable lifecycle automation through the master switch', async () => {
  const requests = [];
  let current = { ...initial, enabled: false, automatic: false };
  const h = harness((_url, options) => {
    if (options) {
      const p = JSON.parse(options.body);
      requests.push(p);
      current = { ...current, ...p };
    }
    return response({ ok: true, config: current });
  });
  h.render();
  await h.effects();
  await all(h.render())
    .find(n => n.props.role === 'switch')
    .props.onClick();
  assert.deepEqual(requests, [{ automatic: true }]);
  assert.equal(current.mode, 'manual');
  assert.equal(all(h.render()).find(n => n.props.role === 'switch').props['aria-checked'], true);
  assert.doesNotMatch(text(h.render()), /自动操作已暂停/);
});

test('recovery preview opens a dedicated dialog, closes while busy and can reopen', async () => {
  let reads = 0;
  const record = {
    id: 'fixture',
    kind: 'main',
    path: 'storages/sync-meta/profiles/web/package.json.vmap.json',
    status: 'merged',
    versions: {},
    createdAt: 1,
  };
  const h = harness(() => {
    reads++;
    return response({
      ok: true,
      currentHash: 'a',
      local: { text: 'a\nb', sha256: 'a' },
      remote: { text: 'a\nc', sha256: 'b' },
    });
  }, 'RecoveryItem');
  const button = () => all(h.render({ record })).find(n => n.type === 'button' && /查看内容|关闭内容/.test(text(n)));
  assert.match(text(h.render({ record })), /package.json.vmap.json/);
  await button().props.onClick();
  assert.equal(button().props['aria-expanded'], true);
  const dialog = all(h.render({ record })).find(n => n.type?.name === 'RecoveryDialog');
  assert.ok(dialog);
  assert.equal(
    all(h.render({ record, busy: true })).find(n => n.type === 'button' && /关闭内容/.test(text(n))).props.disabled,
    false,
  );
  dialog.props.onClose();
  assert.equal(button().props['aria-expanded'], false);
  assert.ok(!all(h.render({ record })).some(n => n.type?.name === 'RecoveryComparison'));
  await button().props.onClick();
  assert.equal(reads, 2);
});

test('recovery comparison ignores JSON layout while preserving message whitespace and real events', () => {
  const h = harness(() => response({}), 'RecoveryComparison');
  const preview = {
    local: { text: '{"seq":0}\n{"seq":1}\n{"seq":2}\n\n{"seq":3}\n' },
    remote: { text: '{"seq":0}\n{"seq":1}\n\n{ "seq": 2 }\n{"seq":3}\n' },
  };
  let tree = h.render({ preview });
  assert.match(text(tree), /仅空行或排版空白不同/);
  assert.ok(!all(tree).some(n => /dss-diff-(add|remove)/.test(n.props.className || '')));
  all(tree)
    .find(n => n.type === 'input')
    .props.onChange({ target: { checked: false } });
  assert.match(text(h.render({ preview })), /处差异/);
  const diff = harness(() => response({}), 'recoveryRows');
  assert.deepEqual(
    JSON.parse(JSON.stringify(diff.functions.recoveryRows(preview.local.text, preview.remote.text, true).rows)).map(
      ([left, right, i, j, different]) => [i, j, different],
    ),
    [
      [1, 1, false],
      [2, 2, false],
      [null, 3, false],
      [3, 4, false],
      [4, null, false],
      [5, 5, false],
      [6, 6, false],
    ],
  );
  const separate = harness(() => response({}), 'RecoveryComparison');
  tree = separate.render({
    preview: { local: { text: '{"n":9007199254740992}' }, remote: { text: '{"n":9007199254740993}' } },
  });
  assert.match(text(tree), /处差异/);
  tree = separate.render({ preview: { local: { text: '{"text":"hello "}' }, remote: { text: '{"text":"hello"}' } } });
  assert.match(text(tree), /处差异/);
  tree = separate.render({ preview: { local: { text: '{"seq":0}\n{"seq":1}\n' }, remote: { text: '{"seq":0}\n' } } });
  assert.match(text(tree), /处差异/);
});

test('recovery opens a readable view first and keeps technical records behind an explicit action', () => {
  const h = harness(() => response({}), 'RecoveryDialog');
  const props = {
    record: { path: 'sessions/project/session-a/session.v4.jsonl.zstd', sessionTitle: '问候' },
    preview: { local: {}, remote: {} },
  };
  let tree = h.render(props);
  assert.equal(all(tree).filter(n => n.type?.name === 'RecoveryReadableComparison').length, 1);
  assert.equal(all(tree).filter(n => n.type?.name === 'RecoveryComparison').length, 0);
  all(tree.props.tools)
    .find(n => n.type === 'button' && text(n) === '原始记录')
    .props.onClick();
  tree = h.render(props);
  assert.equal(all(tree).filter(n => n.type?.name === 'RecoveryComparison').length, 1);
});

test('conversation preview uses user and assistant messages and the native Markdown primitive', () => {
  const h = harness(() => response({}), 'RecoveryReadableVersion');
  const tree = h.render({
    value: {
      presentation: {
        kind: 'conversation',
        total: 2,
        messages: [
          { id: 'u', role: 'user', content: [{ type: 'text', text: '你好' }] },
          { id: 'a', role: 'assistant', content: [{ type: 'text', text: '你好！👋\n\n- 写代码\n- 查资料' }] },
        ],
      },
    },
  });
  assert.equal(all(tree).filter(n => n.props['aria-label'] === '用户消息').length, 1);
  assert.equal(all(tree).filter(n => n.props['aria-label'] === '助手回复').length, 1);
  assert.match(text(tree), /你好/);
  const markdown = all(tree).find(n => n.type?.name === 'RecoveryMarkdown');
  assert.equal(markdown.props.text, '你好！👋\n\n- 写代码\n- 查资料');
  const NativeMarkdown = () => null;
  const native = harness(() => response({}), 'RecoveryMarkdown', { ui: { MarkdownText: NativeMarkdown } }).render({
    text: '# 内容',
  });
  assert.equal(native.type, NativeMarkdown);
  assert.equal(native.props.text, '# 内容');
  assert.equal(native.props.streaming, false);
});

test('conversation differences align by visible message and use one scroll area', () => {
  const h = harness(() => response({}), 'RecoveryTranscriptComparison');
  const message = (id, text) => ({ id, role: 'user', content: [{ type: 'text', text }] });
  const props = {
    headings: ['本机版本', '云端版本'],
    local: { messages: [message('1', '共同消息'), message('2', '本机消息'), message('3', '再次相同')] },
    remote: { messages: [message('1', '共同消息'), message('2', '云端消息'), message('9', '再次相同')] },
  };
  const tree = h.render(props);
  const scroll = all(tree).filter(n => n.props.className === 'dss-transcript-scroll');
  assert.equal(scroll.length, 1);
  const differences = all(scroll[0]).filter(n => n.props.className?.includes('dss-message-different'));
  assert.deepEqual(differences.map(text), ['本机消息', '云端消息']);
  const incomplete = h.render({ ...props, remote: { ...props.remote, hasMore: true } });
  assert.match(text(incomplete), /继续显示对话/);
  assert.equal(all(incomplete).filter(n => n.props.className?.includes('dss-message-different')).length, 2);
});

test('conflicts list stays on the sync page and only a selected record opens comparison', async () => {
  const rows = ['one', 'two'].map(id => ({ id, path: 'sessions/project/' + id + '/session.jsonl', sessionTitle: id }));
  const h = harness(() => response({ ok: true, records: rows, pendingSessionForks: rows }), 'SessionForkNotice');
  const selected = [];
  const props = { count: rows.length, onSelect: record => selected.push(record.id) };
  assert.equal(h.render(props).props.open, true);
  await h.effects();
  const tree = h.render(props);
  assert.match(text(tree), /2个冲突会话待处理/);
  assert.ok(!all(tree).some(n => n.type === 'dialog' || n.type?.name === 'Modal'));
  const compare = all(tree).filter(n => n.type === 'button' && n.props['aria-label']?.startsWith('查看冲突：'));
  assert.equal(compare.length, 2);
  compare[1].props.onClick({ currentTarget: {} });
  assert.deepEqual(selected, ['two']);
  assert.ok(!all(h.render(props)).some(n => n.type?.name === 'RecoveryItem'));
  tree.props.onToggle({ currentTarget: { open: false } });
  assert.equal(h.render(props).props.open, false);
  await h.effects();
  assert.equal(h.render(props).props.open, false);
  const more = { ...props, count: 3 };
  h.render(more);
  await h.effects();
  assert.equal(h.render(more).props.open, true);
});

test('conflict only offers to save the version missing from the current session', async () => {
  const record = {
    id: 's',
    kind: 'main',
    path: 'sessions/project/s/session.jsonl',
    sessionTitle: '计划',
    status: 'merged',
    sessionConflict: true,
    versions: { local: { sha256: 'local' }, remote: { sha256: 'remote' } },
  };
  const calls = [];
  const h = harness((url, options) => {
    calls.push([url, JSON.parse(options.body)]);
    if (url.endsWith('/import-session')) return response({ ok: true, conflictComplete: true, restartRequired: true });
    return response({
      ok: true,
      local: { sha256: 'local' },
      remote: { sha256: 'remote' },
      branches: { currentVersions: { local: true, remote: false } },
      sessionImport: {
        available: true,
        sourceProject: { id: 'w', title: '项目一' },
        workspaces: [{ id: 'w', title: '项目一' }],
      },
    });
  }, 'RecoveryItem');
  await all(h.render({ record }))
    .find(n => n.type === 'button' && text(n) === '查看内容')
    .props.onClick();
  let tree = h.render({ record });
  assert.doesNotMatch(text(tree), /另存本机版本|分别恢复|共同历史|保存到项目|放回待查看/);
  assert.equal(all(tree).filter(n => n.type === 'button' && text(n) === '保留两个版本').length, 1);
  assert.equal(
    all(tree)
      .find(n => n.type?.name === 'RecoveryDialog')
      .props.headings.join('/'),
    '本机版本/云端版本',
  );
  assert.ok(all(tree).some(n => n.type === 'button' && text(n) === '仅保留本机版本'));
  await all(tree)
    .find(n => n.type === 'button' && text(n) === '保留两个版本')
    .props.onClick();
  assert.equal(calls.at(-1)[1].side, 'remote');
  assert.equal(calls.at(-1)[1].workspaceId, 'w');
  assert.equal(calls.at(-1)[1].sourceProjectOnly, true);
  tree = h.render({ record });
  assert.match(text(tree), /项目「项目一」中已保留会话「计划」的两个版本/);
  assert.equal(all(tree).find(n => n.props.className?.includes('dss-conflict-actions')).props.inert, true);
});

test('readable settings and image backups use fields and pictures rather than JSON serialization', () => {
  const h = harness(() => response({}), 'RecoveryReadableVersion');
  const fields = h.render({ value: { presentation: { kind: 'fields', fields: [{ name: '标题', value: '问候' }] } } });
  assert.equal(all(fields).find(n => n.type === 'dt').children[0], '标题');
  assert.equal(all(fields).find(n => n.type === 'dd').children[0], '问候');
  const image = h.render({
    value: { presentation: { kind: 'image', name: '示例.png', url: 'data:image/png;base64,aA==' } },
  });
  assert.equal(all(image).find(n => n.type === 'img').props.alt, '示例.png');
});

test('loading more transcript messages appends the selected side without rewriting either saved version', async () => {
  const calls = [];
  const message = text => ({ id: text, role: 'user', content: [{ type: 'text', text }] });
  const h = harness((_url, options) => {
    const body = JSON.parse(options.body);
    calls.push(body);
    return response({
      ok: true,
      local: {
        sha256: 'same',
        presentation: {
          kind: 'conversation',
          messages: [message(body.offsets ? 'second' : 'first')],
          nextOffset: body.offsets ? 2 : 1,
        },
      },
      remote: { sha256: 'same', presentation: { kind: 'conversation', messages: [message('remote')], nextOffset: 1 } },
    });
  }, 'RecoveryItem');
  const props = {
    record: {
      id: 's',
      path: 'sessions/project/session-a/session.v4.jsonl.zstd',
      versions: { local: { sha256: 'same' }, remote: { sha256: 'same' } },
    },
  };
  await all(h.render(props))
    .find(n => n.type === 'button' && text(n) === '查看内容')
    .props.onClick();
  await all(h.render(props))
    .find(n => n.type?.name === 'RecoveryDialog')
    .props.onMore('local');
  const preview = all(h.render(props)).find(n => n.type?.name === 'RecoveryDialog').props.preview;
  assert.deepEqual(calls, [{ id: 's' }, { id: 's', offsets: { local: 1 } }]);
  assert.deepEqual(
    Array.from(preview.local.presentation.messages, m => m.id),
    ['first', 'second'],
  );
  assert.deepEqual(
    Array.from(preview.remote.presentation.messages, m => m.id),
    ['remote'],
  );
});

test('a saved migration original is shown once rather than as two conflicting sides', () => {
  const h = harness(() => response({}), 'RecoveryComparison');
  const tree = h.render({
    record: { reason: 'local-project-unavailable' },
    preview: { local: { text: 'original', sha256: 'same' }, remote: { text: 'original', sha256: 'same' } },
  });
  assert.equal(all(tree).filter(n => n.props.className === 'dss-diff-side').length, 1);
  assert.match(text(tree), /保存的会话原件/);
  assert.doesNotMatch(text(tree), /远端原件|本机独有|远端独有/);
});

test('recovery actions name the new session destination and distinguish hiding a record from deleting it', async () => {
  const record = {
    id: 'migration',
    path: 'sessions/project/session-a/session.v4.jsonl.zstd',
    status: 'merged',
    category: 'attention',
    reason: 'local-project-unavailable',
    versions: { local: { sha256: 'same' }, remote: { sha256: 'same' } },
    imports: { local: { status: 'verified' } },
    relocation: { archivedSource: true },
  };
  const h = harness(
    () =>
      response({
        ok: true,
        local: { text: 'old', sha256: 'same' },
        remote: { text: 'old', sha256: 'same' },
        sessionImport: { available: true, workspaces: [{ id: 'ws', title: '本机项目' }] },
      }),
    'RecoveryItem',
  );
  let tree = h.render({ record });
  assert.match(text(tree), /已迁移的会话原件/);
  await all(tree)
    .find(n => n.type === 'button' && text(n) === '查看内容')
    .props.onClick();
  tree = h.render({ record });
  assert.doesNotMatch(text(tree), /保存到项目|另存迁移前会话/);
  assert.match(text(tree), /移入留存备份/);
  assert.doesNotMatch(text(tree), /共同历史|另存云端版本/);
});

test('comparison aligns insertions, marks changed rows and links both scroll axes', () => {
  const h = harness(() => response({}), 'RecoveryComparison');
  const tree = h.render({
    preview: { local: { text: 'one\ntwo' }, remote: { text: 'zero\none\ntwo', truncated: true } },
  });
  const rows = all(tree).filter(n => n.props.className?.startsWith('dss-diff-line '));
  assert.equal(all(tree).filter(n => n.props['aria-label'] === '双方原件同步滚动比较').length, 1);
  assert.match(text(tree), /预览已截断/);
  assert.equal(rows.length, 1);
  assert.match(text(rows[0]), /zero/);
  const panes = all(tree).filter(n => n.props.className === 'dss-diff-pane');
  const left = { scrollTop: 0, scrollLeft: 0 },
    right = { scrollTop: 0, scrollLeft: 0 };
  panes[0].props.ref(left);
  panes[1].props.ref(right);
  left.scrollTop = 216;
  left.scrollLeft = 75;
  panes[0].props.onScroll({ currentTarget: left });
  assert.deepEqual(right, left);
  right.scrollTop = 72;
  right.scrollLeft = 12;
  panes[1].props.onScroll({ currentTarget: right });
  assert.deepEqual(left, right);
});

test('binary previews do not manufacture text differences, and large text is explicitly limited', () => {
  const h = harness(() => response({}), 'RecoveryComparison');
  const binary = h.render({ preview: { local: { binary: true }, remote: { missing: true } } });
  assert.match(text(binary), /不能进行文本差异比较/);
  assert.ok(!all(binary).some(n => /dss-diff-(add|remove)/.test(n.props.className || '')));
  const large = h.render({
    preview: { local: { text: 'line\n'.repeat(4000) }, remote: { text: 'line\n'.repeat(4000) } },
  });
  assert.match(text(large), /未计算差异.*预览已截断/);
});

test('recovery list omits file essays and keeps data repair outside conflict browsing', async () => {
  const record = {
    id: 'file',
    kind: 'ws',
    path: 'project/notes.md',
    status: 'merged',
    kept: 'local',
    createdAt: 1,
    guide: { meaning: 'long meaning', nextStep: 'long next step', evidence: 'long evidence' },
  };
  const item = harness(() => response({}), 'RecoveryItem').render({ record });
  assert.match(text(item), /notes.md.*已保留本机版本.*查看内容/);
  assert.doesNotMatch(text(item), /long meaning|long next step|long evidence|你需要做什么|文件用途说明依据/);
  const h = harness(() => response({ ok: true, records: [record] }), 'RecoveryCenter');
  assert.match(text(h.render()), /正在读取/);
  await h.effects();
  assert.ok(!all(h.render()).some(n => n.type?.name === 'DataHealth'));
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '查看')
    .props.onClick();
  assert.equal(all(h.render()).filter(n => n.type?.name === 'RecoveryItem').length, 1);
});

test('a session record is named by its title, not its log file', () => {
  const record = {
    id: 's',
    kind: 'main',
    path: 'sessions/project/session-a/session.v4.jsonl.zstd',
    sessionTitle: '同步方案整理',
    status: 'merged',
    kept: 'local',
    createdAt: 1,
  };
  const item = text(harness(() => response({}), 'RecoveryItem').render({ record }));
  assert.match(item, /会话「同步方案整理」/);
  assert.doesNotMatch(item, /jsonl|session-a/);
  const untitled = text(
    harness(() => response({}), 'RecoveryItem').render({ record: { ...record, sessionTitle: '' } }),
  );
  assert.match(untitled, /会话「未命名」/);
});

test('historical originals stay collapsed and do not count as pending conflicts', async () => {
  const h = harness(() => response({ ok: true, records: [{ id: 'archived', category: 'history' }] }), 'RecoveryCenter');
  h.render();
  await h.effects();
  assert.match(text(h.render()), /1 条记录 · 待查看 0 条 · 留存备份 1 条/);
  assert.equal(all(h.render()).filter(n => n.type?.name === 'RecoveryItem').length, 0, 'records stay collapsed');
  all(h.render())
    .find(n => n.type === 'button' && text(n) === '查看')
    .props.onClick();
  const tree = h.render();
  assert.equal(all(tree).filter(n => n.type?.name === 'Modal').length, 0);
  assert.equal(all(tree).filter(n => n.type?.name === 'RecoveryItem').length, 1);
  assert.equal(all(tree).filter(n => n.type === 'details').length, 0, 'nothing is folded');
});

test('recovery counts distinguish records to view from retained copies without calling all of them conflicts', async () => {
  const records = [
    { id: 'b1', kind: 'scope-backup', category: 'history' },
    { id: 'b2', kind: 'scope-backup', category: 'history' },
    { id: 'b3', kind: 'restore-backup', category: 'history' },
    { id: 'c1', kind: 'main', status: 'merged', reviewState: 'archived', category: 'history' },
    { id: 'open', kind: 'main', status: 'merged', category: 'attention' },
  ];
  const h = harness(() => response({ ok: true, records }), 'RecoveryCenter');
  h.render();
  await h.effects();
  const shown = text(h.render());
  assert.match(shown, /5 条记录 · 待查看 1 条 · 留存备份 4 条/);
  assert.doesNotMatch(shown, /冲突/);
});

test('project restore sends the selected side and the preview hash, then refreshes records', async () => {
  const calls = [];
  let refreshed = 0;
  const record = { id: 'project', kind: 'ws', path: 'notes.md', createdAt: 1 };
  const h = harness(
    (url, options) => {
      if (url.endsWith('/preview'))
        return response({
          ok: true,
          canRestore: true,
          currentHash: 'current-hash',
          local: { text: 'old', sha256: 'local-hash' },
          remote: { text: 'new', sha256: 'remote-hash' },
        });
      calls.push(JSON.parse(options.body));
      return response({ ok: true });
    },
    'RecoveryItem',
    { confirm: () => true },
  );
  const props = { record, onRestored: () => refreshed++ };
  await all(h.render(props))
    .find(n => n.type === 'button')
    .props.onClick();
  await all(h.render(props))
    .find(n => n.type === 'button' && text(n) === '恢复云端版本')
    .props.onClick();
  assert.deepEqual(calls, [{ id: 'project', side: 'remote', expectedHash: 'current-hash' }]);
  assert.equal(refreshed, 1);
  assert.ok(!all(h.render(props)).some(n => n.type?.name === 'RecoveryDialog'));
});

test('global sidebar provider applies default visibility and retains main and settings entries when hidden', async () => {
  for (const showSidebarSync of [undefined, false]) {
    const h = harness(
      () => response({ ok: true, config: { ...initial, showSidebarSync } }),
      'SidebarVisibilityProvider',
      { timers: false },
    );
    assert.equal(h.slots.get('dsh-sync-sidebar-preference'), h.functions.SidebarVisibilityProvider);
    h.render();
    await h.effects();
    assert.equal(h.slots.has('dsh-sync'), showSidebarSync !== false);
    for (const key of ['dsh-sync-panel', 'dsh-sync-repair-panel', 'dsh-sync-manage']) assert.ok(h.slots.has(key));
  }
});

test('plugin settings sidebar switch immediately removes and restores only the sidebar entry, even while syncing', async () => {
  let current = { ...initial, showSidebarSync: true };
  const calls = [];
  const h = harness(
    (url, options) => {
      if (options) {
        const patch = JSON.parse(options.body);
        calls.push(patch);
        current = { ...current, ...patch };
      }
      return response({ ok: true, config: current });
    },
    'PluginPreferences',
    { timers: false },
  );
  h.render({ busy: true });
  await h.effects();
  h.render({ busy: true });
  const toggle = () => all(h.render({ busy: true })).find(n => n.props.role === 'switch');
  assert.equal(toggle().props['aria-checked'], true);
  assert.equal(toggle().props.disabled, false);
  await toggle().props.onClick();
  assert.equal(h.slots.has('dsh-sync'), false);
  assert.equal(toggle().props['aria-checked'], false);
  assert.ok(h.slots.has('dsh-sync-panel'));
  await toggle().props.onClick();
  assert.equal(h.slots.has('dsh-sync'), true);
  assert.deepEqual(calls, [{ showSidebarSync: false }, { showSidebarSync: true }]);
});

test('sidebar preference reconciles a lost save response and rejects duplicate pending saves', async () => {
  let current = { ...initial, showSidebarSync: true },
    finish,
    posts = 0;
  const h = harness(
    (_url, options) => {
      if (!options) return response({ ok: true, config: current });
      posts++;
      current = { ...current, ...JSON.parse(options.body) };
      return new Promise((_resolve, reject) => {
        finish = () => reject(Error('响应丢失'));
      });
    },
    'PluginPreferences',
    { timers: false },
  );
  h.render();
  await h.effects();
  const button = all(h.render()).find(n => n.props.role === 'switch');
  const pending = button.props.onClick();
  await button.props.onClick();
  assert.equal(posts, 1);
  finish();
  await pending;
  assert.equal(all(h.render()).find(n => n.props.role === 'switch').props['aria-checked'], false);
  assert.equal(h.slots.has('dsh-sync'), false);
  assert.match(text(h.render()), /响应丢失/);
});

test('each packaged identity registers its own settings once in the native plugin details slot', async () => {
  for (const shortPackage of [false, true]) {
    const remote = shortPackage ? 'https://github.com/alice/data.git' : '';
    const h = harness(
      url => response(url.endsWith('/status') ? { ok: true, remote } : { ok: true, config: initial }),
      'Section',
      { timers: false, shortPackage },
    );
    h.render();
    await h.effects();
    assert.equal(all(h.render()).filter(n => n.type?.name === 'PluginPreferences').length, 0);
    assert.equal(h.slots.has('chatsync'), shortPackage);
    assert.equal(h.slots.has('@dpskk2/dsh-chatsync'), !shortPackage);
    assert.equal(h.slots.get(shortPackage ? 'chatsync' : '@dpskk2/dsh-chatsync'), h.functions.PluginPreferences);
  }
});

test('the plugin details automatic switch saves the lifecycle master setting and keeps the other choices', async () => {
  let current = { ...initial, automatic: true, autoPullOnStart: true, autoPushOnExit: false };
  const calls = [];
  const h = harness(
    (_url, options) => {
      if (options) {
        const patch = JSON.parse(options.body);
        calls.push(patch);
        current = { ...current, ...patch };
      }
      return response({ ok: true, config: current });
    },
    'PluginPreferences',
    { timers: false, shortPackage: true },
  );
  h.render({ view: 'page' });
  await h.effects();
  const switches = () => all(h.render({ view: 'page' })).filter(node => node.props.role === 'switch');
  assert.deepEqual(
    switches().map(node => node.props['aria-label']),
    ['侧边栏显示同步', '自动同步', '自动检查更新'],
  );
  await switches()[1].props.onClick();
  assert.equal(switches()[1].props['aria-checked'], false);
  await switches()[1].props.onClick();
  assert.equal(switches()[1].props['aria-checked'], true);
  assert.deepEqual(calls, [{ automatic: false }, { automatic: true }]);
  assert.equal(current.autoPullOnStart, true);
  assert.equal(current.autoPushOnExit, false);
});

const button = (tree, label) => all(tree).find(n => n.type === 'button' && text(n) === label);
const checkbox = (tree, label) => all(tree).find(n => n.type === 'input' && n.props['aria-label'] === label);

test('the storage section checks every kind on demand and opens one dialog at a time', async () => {
  const calls = [];
  const replies = {
    '/dsh-sync/api/sessions': {
      ok: true,
      sharedKnown: true,
      removedCount: 0,
      sessions: [
        { id: 's1', title: 'a', folder: 'f', project: 'p', archived: false },
        { id: 's2', title: 'b', folder: 'f', project: 'p', archived: true },
        { id: 's3', title: 'c', folder: 'f', project: null, archived: false },
      ],
    },
    '/dsh-sync/api/repo-usage': { ok: true, totalBytes: 3 * 1048576, historyBytes: 2 * 1048576, groups: [] },
    '/dsh-sync/api/local-storage/scan': {
      ok: true,
      totalBytes: 2048,
      items: [
        { id: 'x', bytes: 1024, protected: false },
        { id: 'y', bytes: 1024, protected: true },
      ],
    },
    '/dsh-sync/api/remote-cleanup': { ok: false, error: '还没有建立同步副本，请先同步一次。' },
  };
  const h = harness(url => {
    calls.push(url);
    return response(replies[url]);
  }, 'StorageOverview');
  let tree = h.render({ remote: true });
  assert.equal(calls.length, 0, 'nothing is read before opening the page');
  await h.effects();
  assert.deepEqual(calls.sort(), Object.keys(replies).sort());
  tree = h.render({ remote: true });
  const row = key => all(tree).find(n => n.props?.['data-storage-row'] === key);
  assert.match(text(row('sessions')), /3 个（已归档 1，DSH 中看不到 1）/);
  assert.match(text(row('usage')), /当前内容 .*同步分支历史 2\.00 MiB/);
  assert.match(text(row('backups')), /共 2\.0 KiB，可清理 1\.0 KiB/);
  assert.match(text(row('remoteFiles')), /请先同步一次/);
  assert.ok(button(row('remoteFiles'), '重试'));
  assert.equal(button(tree, '重新检查'), undefined);
  assert.equal(all(tree).filter(n => n.type?.name?.endsWith('Dialog')).length, 0, 'dialogs stay closed');
  button(row('sessions'), '明细').props.onClick();
  tree = h.render({ remote: true });
  const dialogs = all(tree).filter(n => n.type?.name?.endsWith('Dialog'));
  assert.deepEqual(
    dialogs.map(n => n.type.name),
    ['SessionsDialog'],
  );
  assert.equal(dialogs[0].props.data.sessions.length, 3);

  const local = harness(url => response(replies[url]), 'StorageOverview');
  local.render({ remote: false });
  await local.effects();
  assert.deepEqual(
    all(local.render({ remote: false }))
      .filter(n => n.props?.['data-storage-row'])
      .map(n => n.props['data-storage-row']),
    ['backups'],
    'without a sync repository only local backups are listed',
  );
});

test('removing sessions from sync takes a group choice and a second confirmation', async () => {
  const calls = [];
  const sessions = [
    {
      id: 'session-a',
      title: 'say hi',
      folder: 'w',
      project: 'w',
      archived: false,
      onThisComputer: true,
      updatedAt: 2,
    },
    { id: 'session-b', title: '', folder: '聊天', project: 'w', archived: true, onThisComputer: true, updatedAt: 1 },
    { id: 'session-c', title: '', folder: '项目', project: null, archived: false, onThisComputer: false, updatedAt: 1 },
  ];
  const messages = [];
  const h = harness((url, options) => {
    calls.push({ url, body: options?.body && JSON.parse(options.body) });
    return response({ ok: true, removed: JSON.parse(options.body).ids });
  }, 'SessionsDialog');
  const props = {
    data: { ok: true, sharedKnown: true, removedCount: 0, sessions },
    onClose: () => {},
    onDone: m => messages.push(m),
  };
  let tree = h.render(props);
  const groups = all(tree).filter(n => n.type?.name === 'PickGroup');
  assert.deepEqual(
    groups.map(g => g.props.title),
    ['在 DSH 中可见 · 1 个', '已归档 · 1 个', '在 DSH 中看不到 · 1 个'],
  );
  assert.equal(button(tree, '移出同步…').props.disabled, true);
  groups[1].props.onPick(groups[1].props.ids, true);
  groups[2].props.onPick(groups[2].props.ids, true);
  tree = h.render(props);
  assert.match(text(tree), /已选 2 个/);
  button(tree, '移出同步…').props.onClick();
  tree = h.render(props);
  assert.match(all(tree).find(n => n.type?.name === 'Modal').props.note, /各电脑上的副本留在原处/);
  assert.equal(calls.length, 0, 'nothing is removed before the second confirmation');
  await button(tree, '移出同步').props.onClick();
  assert.deepEqual(calls[0].body.ids.sort(), ['session-b', 'session-c']);
  assert.match(messages[0], /已把 2 个会话移出同步/);
});

test('local backups keep protected items unselectable and need a preview plus separate confirmation', async () => {
  const calls = [];
  const item = {
    id: 'backup-a',
    name: '旧备份',
    path: 'C:/fixture/backup-a',
    bytes: 1024,
    category: 'config',
    protected: false,
  };
  const kept = {
    id: 'backup-b',
    name: '在用',
    path: 'C:/fixture/b',
    bytes: 1,
    category: 'config',
    protected: true,
    reason: '仍在所选保留时间内',
  };
  const scan = {
    ok: true,
    totalBytes: 1025,
    policy: { retentionDays: 30 },
    categories: [{ id: 'config', title: '配置历史', bytes: 1025, purpose: '恢复旧配置' }],
    items: [item, kept],
    warnings: [],
    note: '逻辑大小',
  };
  let rescans = 0;
  const h = harness((url, options) => {
    calls.push({ url, body: options?.body && JSON.parse(options.body) });
    if (url.endsWith('/preview'))
      return response({
        ok: true,
        token: 'preview-token',
        items: [item],
        bytes: 1024,
        warning: '永久删除',
        separateConfirmation: true,
      });
    return response({ ok: true, removedBytes: 1024, results: [{ id: item.id, name: item.name, ok: true }] });
  }, 'BackupDialog');
  const props = { scan, onClose: () => {}, onRescan: () => rescans++ };
  let tree = h.render(props);
  assert.equal(checkbox(tree, '在用 · 1 B').props.disabled, true, 'protected items cannot be chosen');
  assert.match(text(tree), /保留：仍在所选保留时间内/);
  assert.deepEqual(all(tree).find(n => n.type?.name === 'PickGroup').props.ids, ['backup-a']);
  checkbox(tree, '旧备份 · 1.0 KiB').props.onChange({ target: { checked: true } });
  tree = h.render(props);
  assert.equal(button(h.render({ ...props, busy: true }), '删除…').props.disabled, true);
  tree = h.render(props);
  await button(tree, '删除…').props.onClick();
  assert.deepEqual(calls[0].body, { ids: ['backup-a'] });
  tree = h.render(props);
  assert.equal(button(tree, '永久删除').props.disabled, true, 'old sync copies need their own confirmation');
  all(tree)
    .find(n => n.type === 'input' && n.props['aria-label']?.startsWith('我已核对所选原件和旧仓库'))
    .props.onChange({ target: { checked: true } });
  tree = h.render(props);
  assert.equal(
    calls.some(c => c.url.endsWith('/apply')),
    false,
  );
  await button(tree, '永久删除').props.onClick();
  assert.deepEqual(calls.find(c => c.url.endsWith('/apply')).body, {
    token: 'preview-token',
    confirm: true,
    confirmSeparate: true,
  });
  assert.equal(rescans, 1);
  tree = h.render(props);
  assert.match(all(tree).find(n => n.type?.name === 'Modal').props.note, /已删除 1\.0 KiB/);
  assert.match(text(tree), /旧备份 已删除/);
});

test('remote old files wait for every computer, and only retired ones can be confirmed past', async () => {
  const calls = [];
  const messages = [];
  const preview = {
    ok: true,
    files: ['ext-bridge-token', 'profiles/desktop/package.json'],
    minVersion: '0.21.0',
    previewId: 'p1',
    blockers: [{ deviceId: 'd1', deviceName: '设备 d1', reason: '仍是 0.20.3', appliedAt: 1 }],
  };
  const h = harness((url, options) => {
    calls.push({ url, body: options?.body && JSON.parse(options.body) });
    return response({ ok: true, removed: 2 });
  }, 'RemoteFilesDialog');
  const props = { preview, onClose: () => {}, onDone: m => messages.push(m) };
  let tree = h.render(props);
  assert.match(text(tree), /2 个文件/);
  assert.match(text(tree), /最后同步/, 'each computer shows its status and last sync time');
  assert.equal(button(tree, '移除…').props.disabled, true, 'a computer on an older version blocks the removal');
  checkbox(tree, '设备 d1 已不再使用').props.onChange({ target: { checked: true } });
  tree = h.render(props);
  assert.equal(button(tree, '移除…').props.disabled, false);
  button(tree, '移除…').props.onClick();
  tree = h.render(props);
  assert.equal(calls.length, 0, 'nothing is removed before the second confirmation');
  await button(tree, '移除').props.onClick();
  assert.deepEqual(calls[0], {
    url: '/dsh-sync/api/remote-cleanup',
    body: { previewId: 'p1', retiredDevices: ['d1'] },
  });
  assert.match(messages[0], /已从同步仓库移除 2 个旧文件/);
});

test('repository usage offers removal next to sessions and old files, and history clearing below', () => {
  const opened = [];
  const data = {
    ok: true,
    commits: 423,
    totalBytes: 190e6,
    currentBytes: 15e6,
    historyBytes: 166e6,
    structureBytes: 9e6,
    groups: [
      { id: 'sessions', title: '正在用的会话', files: 6, storedBytes: 1, historyBytes: 1 },
      { id: 'hidden', title: '在 DSH 中看不到的会话', files: 4, storedBytes: 1, historyBytes: 157e6 },
      { id: 'attachments', title: '附件', files: 295, storedBytes: 1, historyBytes: 0 },
      { id: 'leftover', title: '不再同步的旧文件', files: 0, storedBytes: 0, historyBytes: 7e6 },
    ],
    branches: { project: 0, backup: 2, device: 2, other: 0 },
  };
  const tree = harness(() => response({}), 'UsageDialog').render({
    data,
    onClose: () => {},
    onRefresh: () => {},
    onOpen: (key, focus) => opened.push([key, focus]),
  });
  const row = id => all(tree).find(n => n.props?.['data-usage-row'] === id);
  assert.equal(all(row('sessions')).filter(n => n.type === 'button').length, 0, 'sessions in use stay');
  assert.equal(all(row('attachments')).filter(n => n.type === 'button').length, 0, 'attachments stay');
  assert.equal(all(row('leftover')).filter(n => n.type === 'button').length, 0, 'nothing current to remove');
  button(row('hidden'), '移出同步').props.onClick();
  button(tree, '清除历史版本…').props.onClick();
  assert.deepEqual(opened, [
    ['sessions', 'hidden'],
    ['history', undefined],
  ]);
  assert.doesNotMatch(text(tree), /历史中最大的文件|jsonl/);
});

test('opening the sessions list from usage preselects that group', () => {
  const sessions = [
    { id: 'session-a', title: '在用', folder: 'w', project: 'w', archived: false },
    { id: 'session-b', title: '', folder: 'w', project: null, archived: false },
  ];
  const h = harness(() => response({}), 'SessionsDialog');
  const tree = h.render({
    data: { ok: true, sharedKnown: true, removedCount: 0, sessions },
    focus: 'hidden',
    onClose: () => {},
    onDone: () => {},
  });
  assert.match(text(tree), /已选 1 个/);
  const hidden = all(tree).find(n => n.type?.name === 'PickGroup' && n.props.title.startsWith('在 DSH 中看不到'));
  assert.equal(hidden.props.open, true);
  assert.ok(all(tree).some(n => n.type?.name === 'SessionPreview' && n.props.id === 'session-b'));
  assert.ok(all(tree).some(n => n.type === 'input' && n.props['aria-label'] === '未命名会话 · ession-b'));
});

test('a session preview loads only when asked and shows the first messages', async () => {
  const calls = [];
  const h = harness((url, options) => {
    calls.push(JSON.parse(options.body));
    return response({ ok: true, messages: 2, preview: ['帮我整理同步方案'], firstAt: 1, source: 'history' });
  }, 'SessionPreview');
  assert.equal(calls.length, 0);
  await button(h.render({ id: 'session-x' }), '预览').props.onClick();
  const shown = text(h.render({ id: 'session-x' }));
  assert.deepEqual(calls, [{ id: 'session-x' }]);
  assert.match(shown, /2 条提问/);
  assert.match(shown, /只在同步历史中/);
  assert.match(shown, /帮我整理同步方案/);
});

test('clearing history waits for every computer and takes a second confirmation', async () => {
  const calls = [];
  const messages = [];
  const preview = {
    ok: true,
    commits: 423,
    previewId: 'h1',
    minVersion: '0.21.0',
    backupBranches: ['backup/a', 'backup/b'],
    blockers: [{ deviceId: 'd1', deviceName: '设备 d1', reason: '仍是 0.20.3', appliedAt: 1 }],
  };
  const h = harness((url, options) => {
    calls.push({ url, method: options?.method || 'GET', body: options?.body && JSON.parse(options.body) });
    return response(
      options?.method === 'POST'
        ? {
            ok: true,
            commit: 'new-tip',
            removedCommits: 422,
            deletedBranches: ['backup/a', 'backup/b'],
            backup: 'x.bundle',
            localCleanupError: '远端历史已清除，但本机空间回收未完成，请重新检查。',
          }
        : preview,
    );
  }, 'HistoryDialog');
  const props = { onClose: () => {}, onDone: m => messages.push(m) };
  h.render(props);
  await h.effects();
  let tree = h.render(props);
  assert.equal(calls.length, 1, 'the check runs when the window opens');
  assert.match(text(tree), /423 次同步记录/);
  assert.match(text(tree), /最后同步/);
  assert.equal(button(tree, '清除…').props.disabled, true, 'an older computer blocks the clearing');
  checkbox(tree, '设备 d1 已不再使用').props.onChange({ target: { checked: true } });
  checkbox(tree, '同时删除同步仓库中 2 个同步前备份分支').props.onChange({ target: { checked: true } });
  tree = h.render(props);
  button(tree, '清除…').props.onClick();
  tree = h.render(props);
  assert.match(text(tree), /删除 2 个同步前备份分支/);
  assert.equal(calls.length, 1, 'nothing changes before the second confirmation');
  await button(tree, '清除').props.onClick();
  assert.deepEqual(calls[1].body, { previewId: 'h1', retiredDevices: ['d1'], deleteBackupBranches: true });
  assert.match(messages[0], /同步分支已改为只含当前内容/);
  assert.match(messages[0], /没有生成本机备份/);
  assert.match(messages[0], /本机空间回收未完成/);
});

test('history inspection exits a failed loading state and exposes a working retry', async () => {
  let calls = 0;
  const h = harness((_url, options) => {
    assert.ok(options.signal, 'inspection is cancellable and bounded');
    calls++;
    return calls === 1
      ? Promise.reject(new Error('检查超时'))
      : response({ ok: true, commits: 1, shallow: true, previewId: 's', blockers: [], backupBranches: [] });
  }, 'HistoryDialog');
  h.render();
  await h.effects();
  let tree = h.render();
  assert.doesNotMatch(text(tree), /正在读取同步仓库与设备回执/);
  assert.match(text(tree), /检查超时/);
  await button(tree, '重新检查').props.onClick();
  tree = h.render();
  assert.equal(calls, 2);
  assert.equal(
    button(tree, '清除…').props.disabled,
    false,
    'a shallow current snapshot does not claim the server has no older history',
  );
});

test('dialog wheel scrolls over text and hands off nested lists at their boundary', () => {
  const h = harness(() => response({}));
  const root = { style: { overflowY: 'auto' }, clientHeight: 200, scrollHeight: 800, scrollTop: 0, scrollLeft: 0 };
  const inner = {
    parentElement: root,
    style: { overflowY: 'auto' },
    clientHeight: 100,
    scrollHeight: 200,
    scrollTop: 100,
    scrollLeft: 0,
  };
  const textNode = { nodeType: 3, parentElement: inner };
  let prevented = 0;
  const event = {
    target: textNode,
    deltaX: 0,
    deltaY: 3,
    deltaMode: 1,
    preventDefault: () => prevented++,
    stopPropagation: () => {},
  };
  h.functions.scrollDialogWheel(event, root);
  assert.equal(root.scrollTop, 72);
  assert.equal(inner.scrollTop, 100);
  event.deltaY = -2;
  h.functions.scrollDialogWheel(event, root);
  assert.equal(inner.scrollTop, 52);
  assert.equal(root.scrollTop, 72);
  assert.equal(prevented, 2);
  h.functions.scrollDialogWheel({ ...event, ctrlKey: true }, root);
  assert.equal(prevented, 2, 'browser zoom remains available');
});
