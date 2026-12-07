import fs from 'node:fs';
import path from 'node:path';
import { atomicJson, replaceBytes, LOCAL_DATA } from './recovery.js';
import { parseWorkspaceRegistry } from './workspace-registry.js';

const FILE = 'workspace-name-conflicts.json';

/** The name shown for a project: its title, or the folder name when the title is blank. */
export function workspaceDisplayTitle(row) {
  const title = typeof row?.title === 'string' ? row.title.trim() : '';
  if (title) return title;
  return path.basename(String(row?.path || '').replace(/[\\/]+$/, ''));
}

function idKey(ids) {
  return [...ids].sort().join('\n');
}

function stateFile(home) {
  return path.join(home, LOCAL_DATA, FILE);
}

function emptyState() {
  return { pending: [], kept: [] };
}

function loadState(home) {
  const file = stateFile(home);
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!value || typeof value !== 'object' || !Array.isArray(value.pending) || !Array.isArray(value.kept))
      throw new Error('格式损坏');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return emptyState();
    throw new Error('同名项目的处理记录无法读取，未改项目登记。请检查 workspace-name-conflicts.json。');
  }
}

function writeState(home, state) {
  const file = stateFile(home);
  if (!state.pending.length && !state.kept.length) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  atomicJson(file, state);
}

function readRegistry(home) {
  const file = path.join(home, 'storages', 'workspace.json');
  try {
    return parseWorkspaceRegistry(fs.readFileSync(file));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function listedIds(registry) {
  const rows = registry.tables?.workspaces || {};
  const order = registry.global?.workspaceIds;
  const ids = Array.isArray(order) ? order.filter(id => rows[id]) : Object.keys(rows);
  return ids.length ? ids : Object.keys(rows);
}

/** Projects that currently share a display name but have different ids. */
export function workspaceNameGroups(registry) {
  const rows = registry?.tables?.workspaces || {};
  const byTitle = new Map();
  for (const id of listedIds(registry || {})) {
    const row = rows[id];
    if (!row) continue;
    const title = workspaceDisplayTitle(row);
    if (!title) continue;
    const projects = byTitle.get(title) || [];
    projects.push({
      id,
      title,
      path: row.path,
      sessions: Array.isArray(row.sessionIds) ? row.sessionIds.length : 0,
    });
    byTitle.set(title, projects);
  }
  return [...byTitle.entries()]
    .filter(([, projects]) => projects.length > 1)
    .map(([title, projects]) => ({
      title,
      ids: projects.map(project => project.id).sort(),
      projects: projects.sort((a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id)),
    }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

function sameList(left, right) {
  return left.length === right.length && left.every((item, index) => idKey(item.ids) === idKey(right[index].ids));
}

/**
 * Remember same-name projects seen after a finished sync.
 * A set the user already chose to keep separate is not asked again.
 */
export function recordWorkspaceNameConflicts(home) {
  const registry = readRegistry(home);
  if (!registry) return [];
  const state = loadState(home);
  const kept = new Set(state.kept.map(item => idKey(item.ids)));
  const pending = workspaceNameGroups(registry)
    .filter(group => !kept.has(idKey(group.ids)))
    .map(group => ({ title: group.title, ids: group.ids }));
  if (!sameList(state.pending, pending)) writeState(home, { pending, kept: state.kept });
  return pending;
}

/** Pending groups still present, with the directories and session counts on disk now. */
export function listWorkspaceNameConflicts(home) {
  const registry = readRegistry(home);
  const state = loadState(home);
  if (!registry) return [];
  const live = new Map(workspaceNameGroups(registry).map(group => [idKey(group.ids), group]));
  const pending = [];
  for (const item of state.pending) {
    const group = live.get(idKey(item.ids));
    if (!group) continue;
    pending.push(group);
  }
  if (!sameList(state.pending, pending)) writeState(home, { pending: pending.map(summarize), kept: state.kept });
  return pending;
}

function summarize(group) {
  return { title: group.title, ids: group.ids };
}

function requirePending(home, ids) {
  const key = idKey(ids);
  const state = loadState(home);
  const item = state.pending.find(group => idKey(group.ids) === key);
  if (!item) throw new Error('这组同名项目已变化，请重新打开。');
  return state;
}

/** Stop asking about this exact set of projects. The registry is left unchanged. */
export function keepWorkspaceNameConflict(home, ids) {
  if (!Array.isArray(ids) || ids.length < 2 || ids.some(id => typeof id !== 'string'))
    throw new Error('请选择要保留的一组项目。');
  const state = requirePending(home, ids);
  const key = idKey(ids);
  const item = state.pending.find(group => idKey(group.ids) === key);
  writeState(home, {
    pending: state.pending.filter(group => idKey(group.ids) !== key),
    kept: [...state.kept.filter(group => idKey(group.ids) !== key), { title: item.title, ids: [...ids].sort() }],
  });
}

/**
 * Fold every other project in the group into `survivorId`.
 * Session logs and their original directories are not modified.
 * @param {object} registry
 * @param {string} survivorId
 * @param {string[]} sourceIds
 */
export function mergeWorkspaceRecords(registry, survivorId, sourceIds) {
  const ids = [...new Set(sourceIds)];
  if (!ids.includes(survivorId) || ids.length < 2) throw new Error('请选择要保留的项目。');
  const next = structuredClone(registry);
  const rows = next.tables.workspaces;
  const survivor = rows[survivorId];
  if (!survivor) throw new Error('要保留的项目已不在登记中，请重新打开。');
  const title = workspaceDisplayTitle(survivor);
  for (const id of ids) {
    const row = rows[id];
    if (!row) throw new Error('同名项目已变化，请重新打开。');
    if (workspaceDisplayTitle(row) !== title) throw new Error('这些项目的名称已不同，请重新打开。');
  }
  const sessionIds = [...(survivor.sessionIds || [])];
  const seen = new Set(sessionIds);
  for (const id of ids) {
    if (id === survivorId) continue;
    for (const sid of rows[id].sessionIds || []) {
      if (seen.has(sid)) continue;
      seen.add(sid);
      sessionIds.push(sid);
    }
    delete rows[id];
  }
  survivor.sessionIds = sessionIds;
  if (typeof survivor.updatedAt === 'string') survivor.updatedAt = new Date().toISOString();
  if (Array.isArray(next.global?.workspaceIds)) {
    next.global.workspaceIds = next.global.workspaceIds.filter(id => id === survivorId || !ids.includes(id));
    if (!next.global.workspaceIds.includes(survivorId)) next.global.workspaceIds.unshift(survivorId);
  }
  parseWorkspaceRegistry(Buffer.from(JSON.stringify(next)));
  return next;
}

/** Write a user-confirmed merge. The previous registry is kept in a local recovery record. */
export function applyWorkspaceNameMerge(engine, survivorId, ids) {
  if (engine.inFlight) throw new Error('同步正在进行，请完成后再处理同名项目。');
  if (!Array.isArray(ids) || typeof survivorId !== 'string') throw new Error('请选择要保留的项目。');
  const state = requirePending(engine.home, ids);
  const file = path.join(engine.home, 'storages', 'workspace.json');
  const before = fs.readFileSync(file);
  const next = mergeWorkspaceRecords(parseWorkspaceRegistry(before), survivorId, ids);
  const after = Buffer.from(JSON.stringify(next, null, 2) + '\n');
  engine.recovery.save(
    {
      kind: 'scope-backup',
      path: 'storages/workspace.json',
      status: 'prepared',
      reason: 'workspace-name-merge',
    },
    { local: before, remote: after },
  );
  replaceBytes(file, after);
  const key = idKey(ids);
  writeState(engine.home, {
    pending: state.pending.filter(group => idKey(group.ids) !== key),
    kept: state.kept,
  });
  const survivor = next.tables.workspaces[survivorId];
  return {
    survivorId,
    title: workspaceDisplayTitle(survivor),
    path: survivor.path,
    hint:
      '已合并到「' +
      workspaceDisplayTitle(survivor) +
      '」。会话正文没有改动。请完全退出并重新打开，侧栏才会按合并结果刷新；退出前不要新建或修改项目，否则正在运行的程序可能用旧登记盖掉这次合并。目录和保留项目不同的会话，重新打开后可能出现在未分组。处理完后请再同步一次。',
  };
}
