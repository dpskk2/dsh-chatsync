import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  applyWorkspaceNameMerge,
  keepWorkspaceNameConflict,
  listWorkspaceNameConflicts,
  mergeWorkspaceRecords,
  recordWorkspaceNameConflicts,
  workspaceNameGroups,
} from '../lib/workspace-name-conflict.js';

const registry = rows => ({
  global: { workspaceIds: Object.keys(rows), archivedSessionIds: [], pinnedSessionIds: [] },
  tables: { workspaces: rows },
});
const row = (title, projectPath, sessionIds) => ({
  path: projectPath,
  title,
  sessionIds,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

function homeWith(rows) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'chatsync-name-conflict-'));
  fs.mkdirSync(path.join(home, 'storages'), { recursive: true });
  fs.writeFileSync(path.join(home, 'storages', 'workspace.json'), JSON.stringify(registry(rows), null, 2) + '\n');
  return home;
}

test('same display titles with different ids form one group', () => {
  const groups = workspaceNameGroups(
    registry({
      'id-a': row('实验', '/Users/a/Experiment', ['s1']),
      'id-b': row(' 实验 ', '/Users/b/Experiment', ['s2', 's3']),
      'id-c': row('其他', '/Users/a/Other', []),
    }),
  );
  assert.equal(groups.length, 1);
  assert.equal(groups[0].title, '实验');
  assert.deepEqual(groups[0].ids, ['id-a', 'id-b']);
  assert.deepEqual(
    groups[0].projects.map(project => project.sessions),
    [1, 2],
  );
});

test('a blank title uses the folder name', () => {
  const groups = workspaceNameGroups(
    registry({
      'id-a': row('', '/Users/a/readmeX', []),
      'id-b': row('readmeX', '/tmp/readmeX', ['s1']),
      'id-c': row('', '/tmp/other', []),
    }),
  );
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].ids, ['id-a', 'id-b']);
});

test('a finished sync records same-name projects, and keep hides that exact set', () => {
  const home = homeWith({
    'id-a': row('实验', '/Users/a/Experiment', ['s1']),
    'id-b': row('实验', '/Users/b/Lab', ['s2']),
  });
  const found = recordWorkspaceNameConflicts(home);
  assert.equal(found.length, 1);
  assert.equal(listWorkspaceNameConflicts(home).length, 1);
  recordWorkspaceNameConflicts(home);
  keepWorkspaceNameConflict(home, ['id-b', 'id-a']);
  assert.equal(listWorkspaceNameConflicts(home).length, 0);
  assert.equal(recordWorkspaceNameConflicts(home).length, 0);
  const again = JSON.parse(
    fs.readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8'),
  ).tables.workspaces;
  assert.deepEqual(again['id-a'].sessionIds, ['s1']);
  assert.deepEqual(again['id-b'].sessionIds, ['s2']);
});

test('a pending group disappears after one project is renamed', () => {
  const home = homeWith({
    'id-a': row('实验', '/Users/a/Experiment', []),
    'id-b': row('实验', '/Users/b/Lab', []),
  });
  recordWorkspaceNameConflicts(home);
  const data = JSON.parse(fs.readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8'));
  data.tables.workspaces['id-b'].title = '实验副本';
  fs.writeFileSync(path.join(home, 'storages', 'workspace.json'), JSON.stringify(data));
  assert.equal(listWorkspaceNameConflicts(home).length, 0);
});

test('merge keeps the selected project and unions session lists', () => {
  const before = registry({
    'id-a': row('实验', '/Users/a/Experiment', ['s1', 's2']),
    'id-b': row('实验', '/Users/b/Lab', ['s2', 's3']),
    'id-c': row('其他', '/Users/a/Other', ['s9']),
  });
  const merged = mergeWorkspaceRecords(before, 'id-a', ['id-a', 'id-b']);
  assert.equal(merged.tables.workspaces['id-b'], undefined);
  assert.deepEqual(merged.tables.workspaces['id-a'].sessionIds, ['s1', 's2', 's3']);
  assert.equal(merged.tables.workspaces['id-a'].path, '/Users/a/Experiment');
  assert.deepEqual(merged.global.workspaceIds, ['id-a', 'id-c']);
  assert.deepEqual(before.tables.workspaces['id-b'].sessionIds, ['s2', 's3']);
});

test('apply writes the merged registry and clears the pending group', () => {
  const home = homeWith({
    'id-a': row('实验', '/Users/a/Experiment', ['s1']),
    'id-b': row('实验', '/Users/b/Lab', ['s2']),
  });
  recordWorkspaceNameConflicts(home);
  const saved = [];
  const result = applyWorkspaceNameMerge(
    {
      home,
      inFlight: null,
      recovery: {
        save(meta, sides) {
          saved.push({ meta, local: sides.local.toString(), remote: JSON.parse(sides.remote.toString()) });
          return { id: 'backup' };
        },
      },
    },
    'id-b',
    ['id-a', 'id-b'],
  );
  const written = JSON.parse(fs.readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8'));
  assert.equal(result.survivorId, 'id-b');
  assert.equal(written.tables.workspaces['id-a'], undefined);
  assert.deepEqual(written.tables.workspaces['id-b'].sessionIds, ['s2', 's1']);
  assert.equal(written.tables.workspaces['id-b'].path, '/Users/b/Lab');
  assert.equal(saved[0].meta.reason, 'workspace-name-merge');
  assert.match(saved[0].local, /id-a/);
  assert.equal(listWorkspaceNameConflicts(home).length, 0);
  assert.throws(() => keepWorkspaceNameConflict(home, ['id-a', 'id-b']), /已变化/);
});

test('merge refuses a set that was not recorded by sync', () => {
  const home = homeWith({
    'id-a': row('实验', '/Users/a/Experiment', []),
    'id-b': row('实验', '/Users/b/Lab', []),
  });
  assert.throws(
    () => applyWorkspaceNameMerge({ home, inFlight: null, recovery: { save() {} } }, 'id-a', ['id-a', 'id-b']),
    /已变化/,
  );
  const written = JSON.parse(fs.readFileSync(path.join(home, 'storages', 'workspace.json'), 'utf8'));
  assert.ok(written.tables.workspaces['id-b']);
});
