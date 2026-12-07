import test from 'node:test';
import assert from 'node:assert/strict';
import { workspaceExcludeSet, workspacesForSync } from '../lib/workspace-selection.js';
import { workspaceSyncMethods } from '../lib/engine/workspace-sync.js';

const projects = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

test('no exclusions keeps every project, including future ones', () => {
  assert.deepEqual(workspacesForSync(projects, {}), projects);
  assert.equal(workspaceExcludeSet({ workspaceSyncExcludeIds: [] }).size, 0);
});

test('excluded project ids are omitted and all others remain', () => {
  const cfg = { workspaceSyncExcludeIds: ['b'] };
  assert.deepEqual(
    workspacesForSync(projects, cfg).map(p => p.id),
    ['a', 'c'],
  );
  assert.deepEqual(
    workspacesForSync([...projects, { id: 'new' }], cfg).map(p => p.id),
    ['a', 'c', 'new'],
  );
});

test('invalid entries are ignored instead of excluding everything', () => {
  const cfg = { workspaceSyncExcludeIds: [null, '', 7, 'b'] };
  assert.deepEqual([...workspaceExcludeSet(cfg)], ['b']);
  assert.deepEqual(
    workspacesForSync(projects, cfg).map(p => p.id),
    ['a', 'c'],
  );
});

test('syncAllWorkspaces only invokes the projects that are not excluded', async () => {
  const called = [];
  const engine = {
    gitMissing: false,
    workspaces: () => projects,
    workspaceRealPathOf: () => null,
    syncWorkspace: async ws => {
      called.push(ws.id);
      return { id: ws.id, committed: false, pushed: false, pulled: false };
    },
  };
  const result = await workspaceSyncMethods.syncAllWorkspaces.call(
    engine,
    { workspaceSync: true, workspaceSyncExcludeIds: ['b'] },
    'test',
    {},
  );
  assert.equal(result.total, 2);
  assert.deepEqual(called.sort(), ['a', 'c']);
});
