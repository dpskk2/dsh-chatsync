// Same-generation session logs cannot be chosen automatically. A saved choice keeps
// one active path and, on the next sync, moves the others out of sessions/ so they
// stay in the private repository without blocking import.
import fs from 'node:fs';
import path from 'node:path';
import { atomicJson, digest, LOCAL_DATA, safePath } from './recovery.js';
import { sessionIdOfLogPath, sessionIdPattern, sessionLogGeneration } from './session-path.js';
import { selectSessionGenerations } from './session-transfer.js';

const CHOICES = LOCAL_DATA + '/generation-choices.json';
export const GENERATION_CONFLICT_HINT =
  '同一会话有多份当前日志。在同步页选择要保留的一份，再点「立即同步」。另一份会移入同步仓库的恢复目录，本机原件不删除。';

export function workspaceLabel(file) {
  const dir = String(file || '').split('/')[1] || '';
  return dir || file;
}

function listSessionLogs(folder) {
  const root = path.join(folder, 'sessions');
  if (!fs.existsSync(root)) return [];
  const files = [];
  const walk = (dir, prefix) => {
    for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
      if (item.isSymbolicLink()) continue;
      const rel = prefix + '/' + item.name;
      if (item.isDirectory()) walk(path.join(dir, item.name), rel);
      else if (sessionIdOfLogPath(rel)) files.push(rel);
    }
  };
  walk(root, 'sessions');
  return files;
}

function copyInfo(folder, file, home) {
  const abs = safePath(folder, file);
  const bytes = fs.statSync(abs).size;
  let local = false;
  if (home) {
    try {
      local = fs.existsSync(safePath(home, file));
    } catch {
      local = false;
    }
  }
  return {
    file,
    bytes,
    hash: digest(fs.readFileSync(abs)),
    local,
    workspace: workspaceLabel(file),
  };
}

export function describeGenerationConflicts(files, folder, home) {
  const grouped = new Map();
  for (const file of files) {
    const id = sessionIdOfLogPath(file);
    const version = sessionLogGeneration(file);
    if (!id || version === null) continue;
    const rows = grouped.get(id) || [];
    rows.push({ file, version });
    grouped.set(id, rows);
  }
  const conflicts = [];
  for (const [sessionId, rows] of grouped) {
    const generation = Math.max(...rows.map(row => row.version));
    const active = [...new Map(rows.filter(row => row.version === generation).map(row => [row.file, row])).values()];
    if (active.length < 2) continue;
    const copies = active
      .filter(row => {
        try {
          return fs.statSync(safePath(folder, row.file)).isFile();
        } catch {
          return false;
        }
      })
      .map(row => copyInfo(folder, row.file, home))
      .sort((a, b) => Number(b.local) - Number(a.local) || b.bytes - a.bytes || a.file.localeCompare(b.file));
    if (copies.length > 1)
      conflicts.push({ sessionId, generation, copies });
  }
  conflicts.sort((a, b) => a.sessionId.localeCompare(b.sessionId));
  return conflicts;
}

export function scanMirrorGenerationConflicts(folder, home) {
  if (!folder || !fs.existsSync(folder)) return [];
  return describeGenerationConflicts(listSessionLogs(folder), folder, home);
}

export function loadGenerationChoices(home) {
  try {
    const value = JSON.parse(fs.readFileSync(safePath(home, CHOICES), 'utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('同代日志选择记录损坏，已停止同步');
    return value;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    if (error.message === '同代日志选择记录损坏，已停止同步') throw error;
    throw new Error('同代日志选择记录损坏，已停止同步');
  }
}

export function archivedSessionFiles(choices) {
  const files = new Set();
  for (const choice of Object.values(choices || {})) {
    if (!choice || typeof choice.keep !== 'string' || !Array.isArray(choice.archive)) continue;
    for (const file of choice.archive) if (typeof file === 'string' && file !== choice.keep) files.add(file);
  }
  return files;
}

export function saveGenerationChoice(home, folder, sessionId, keep) {
  if (!sessionIdPattern.test(sessionId || '')) throw new Error('会话身份无效');
  if (typeof keep !== 'string' || !keep) throw new Error('请选择当前列出的一份日志');
  const conflict = scanMirrorGenerationConflicts(folder, home).find(item => item.sessionId === sessionId);
  if (!conflict?.copies.some(copy => copy.file === keep)) throw new Error('请选择当前列出的一份日志');
  const choices = loadGenerationChoices(home);
  choices[sessionId] = {
    keep,
    archive: conflict.copies.map(copy => copy.file).filter(file => file !== keep),
    at: Date.now(),
  };
  const choiceFile = safePath(home, CHOICES);
  fs.mkdirSync(path.dirname(choiceFile), { recursive: true });
  atomicJson(choiceFile, choices);
  return { ...conflict, choice: keep };
}

export function archiveRelPath(sessionId, file, hash) {
  const base = path.posix.basename(file).replace(/[^A-Za-z0-9._-]/g, '_');
  return 'recovery/generation-conflicts/' + sessionId + '/' + String(hash || '').slice(0, 16) + '-' + base;
}

export function selectOrExplain(files, folder) {
  try {
    return selectSessionGenerations(files);
  } catch (error) {
    if (!/同代多份日志/.test(String(error.message))) throw error;
    const explained = new Error(error.message);
    explained.generationConflicts = folder ? describeGenerationConflicts(files, folder) : [];
    throw explained;
  }
}

export function generationConflictStop(result, error) {
  if (!error?.generationConflicts?.length) return null;
  return {
    ...result,
    error: error.message,
    hint: GENERATION_CONFLICT_HINT,
    generationConflicts: error.generationConflicts,
  };
}

export async function applyGenerationChoices(mirror, folder, choices) {
  const conflicts = scanMirrorGenerationConflicts(folder);
  const moved = [];
  for (const conflict of conflicts) {
    const choice = choices?.[conflict.sessionId];
    if (!choice || !conflict.copies.some(copy => copy.file === choice.keep)) continue;
    for (const copy of conflict.copies) {
      if (copy.file === choice.keep) continue;
      const destRel = archiveRelPath(conflict.sessionId, copy.file, copy.hash);
      safePath(folder, destRel);
      const dest = path.join(folder, destRel);
      if (fs.existsSync(dest)) {
        const removed = await mirror.git(['rm', '-f', '--ignore-unmatch', '--', copy.file]);
        if (!mirror.ok(removed)) throw new Error('无法归档同代日志：' + copy.file);
      } else {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const renamed = await mirror.git(['mv', '-f', '--', copy.file, destRel]);
        if (!mirror.ok(renamed)) throw new Error('无法把同代日志移入恢复目录：' + copy.file);
      }
      moved.push({ sessionId: conflict.sessionId, file: copy.file, dest: destRel });
    }
  }
  return moved;
}
