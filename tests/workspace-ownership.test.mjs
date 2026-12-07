import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { SyncEngine } from '../lib/sync.js';
import { classifyProjectRoots } from '../lib/workspace-target.js';
import { removeFixture } from './helpers/fixture-cleanup.mjs';

test('nested project files belong to the outermost project', () => {
  const top = '/work/Experiment',
    mid = '/work/Experiment/plugins',
    leaf = '/work/Experiment/plugins/todo',
    aside = '/work/other';
  const result = classifyProjectRoots([
    { id: 'leaf', root: leaf },
    { id: 'top', root: top },
    { id: 'mid', root: mid },
    { id: 'aside', root: aside },
  ]);
  assert.equal(result.conflicts.size, 0);
  assert.deepEqual(result.covered.map(item => item.id).sort(), ['leaf', 'mid']);
  assert.equal(result.covered.find(item => item.id === 'leaf').ownerId, 'top');
  assert.equal(result.covered.find(item => item.id === 'mid').ownerId, 'top');
});

test('identical directories do not transfer, including a project inside them', () => {
  const result = classifyProjectRoots([
    { id: 'a', root: '/work/same' },
    { id: 'b', root: '/work/same' },
    { id: 'child', root: '/work/same/child' },
  ]);
  assert.deepEqual([...result.conflicts].sort(), ['a', 'b', 'child']);
  assert.deepEqual(result.covered, []);
});

test('outermost snapshot includes nested project files and leaves sessions in place', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chatsync-ownership-'));
  t.after(() => removeFixture(root));
  const home = path.join(root, 'home'),
    parent = path.join(root, 'Experiment'),
    child = path.join(parent, 'plugins', 'todo'),
    aside = path.join(root, 'aside'),
    vendor = path.join(parent, 'vendor');
  fs.mkdirSync(path.join(home, 'storages'), { recursive: true });
  fs.mkdirSync(child, { recursive: true });
  fs.mkdirSync(path.join(child, 'node_modules'), { recursive: true });
  fs.mkdirSync(aside, { recursive: true });
  fs.mkdirSync(vendor, { recursive: true });
  const registry = {
    global: {},
    tables: {
      workspaces: {
        outer: { title: 'Experiment', path: parent, sessionIds: ['session-outer'] },
        inner: { title: 'todo', path: child, sessionIds: ['session-inner'] },
        aside: { title: 'aside', path: aside, sessionIds: ['session-aside'] },
      },
    },
  };
  const registryFile = path.join(home, 'storages', 'workspace.json');
  fs.writeFileSync(registryFile, JSON.stringify(registry));
  const before = fs.readFileSync(registryFile);
  fs.writeFileSync(path.join(parent, 'root.txt'), 'parent\n');
  fs.writeFileSync(path.join(child, 'keep.txt'), 'nested project\n');
  fs.writeFileSync(path.join(child, 'node_modules', 'skip.js'), 'skip\n');
  fs.writeFileSync(path.join(aside, 'note.txt'), 'aside\n');
  fs.writeFileSync(path.join(vendor, 'secret.txt'), 'not a project\n');
  const git = (args, cwd) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(['init'], child);
  git(['init'], vendor);
  const engine = new SyncEngine(home, { autoRepo: false, workspaceSync: true });
  const result = await engine.syncAllWorkspaces(engine.loadConfig(), 'ownership', { forceCommit: true });
  assert.deepEqual(result.errors, [], JSON.stringify(result.errors));
  assert.equal(result.synced, 2);
  assert.deepEqual(
    result.covered.map(item => item.id),
    ['inner'],
  );
  assert.equal(result.covered[0].ownerId, 'outer');
  assert.deepEqual(fs.readFileSync(registryFile), before);
  const files = git(['--git-dir=' + engine.workspaceGitDir('outer'), 'ls-files']);
  assert.match(files, /^root\.txt$/m);
  assert.match(files, /^plugins\/todo\/keep\.txt$/m);
  assert.doesNotMatch(files, /secret\.txt|node_modules|\.git/);
  assert.equal(fs.existsSync(engine.workspaceGitDir('inner')), false);
  assert.match(git(['--git-dir=' + engine.workspaceGitDir('aside'), 'ls-files']), /^note\.txt$/m);
  assert.equal(fs.readFileSync(path.join(child, 'keep.txt'), 'utf8'), 'nested project\n');
  assert.equal(fs.existsSync(path.join(child, '.git')), true);
});
