import fs from 'node:fs';
import path from 'node:path';

// Resolve junctions even when the final directory has not been created yet.
export function canonicalWorkspacePath(target) {
  let current = path.resolve(target),
    suffix = [];
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) break;
    suffix.unshift(path.basename(current));
    current = parent;
  }
  const resolved = path.join(fs.realpathSync.native(current), ...suffix);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/** Validate the existing portion of a proposed directory without creating it. */
export function checkWorkspaceDirectory(target) {
  const resolved = path.resolve(target);
  let current = resolved;
  for (;;) {
    let status;
    try {
      status = fs.statSync(current, { throwIfNoEntry: false });
    } catch (error) {
      if (error.code === 'ENOTDIR') throw new Error('路径中有文件，请选择项目文件夹。');
      throw error;
    }
    if (status) {
      if (!status.isDirectory()) throw new Error('路径指向文件，请选择项目文件夹。');
      return { canonical: canonicalWorkspacePath(resolved), exists: current === resolved };
    }
    const parent = path.dirname(current);
    if (parent === current) throw new Error('本机无法访问这个盘符或共享位置，请检查后重试。');
    current = parent;
  }
}

function pathInside(candidate, root, { allowEqual = true } = {}) {
  const relative = path.relative(root, candidate);
  if (!allowEqual && relative === '') return false;
  return relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative);
}

export function workspacePathsOverlap(a, b) {
  return pathInside(a, b) || pathInside(b, a);
}

/**
 * Decide which registered directory owns project files.
 * A directory strictly inside another belongs to the outermost project.
 * Sessions stay on every project. Identical directories have no outermost
 * owner, so those projects do not transfer files.
 * @param {{ id: string, root: string | null }[]} targets
 */
export function classifyProjectRoots(targets) {
  const present = (targets || []).filter(target => target && target.root);
  const container = new Map();
  for (let i = 0; i < present.length; i++) {
    for (let j = i + 1; j < present.length; j++) {
      const a = present[i],
        b = present[j];
      if (a.root === b.root) continue;
      const aInsideB = pathInside(a.root, b.root, { allowEqual: false });
      const bInsideA = pathInside(b.root, a.root, { allowEqual: false });
      if (!aInsideB && !bInsideA) continue;
      const inner = aInsideB ? a : b,
        outer = aInsideB ? b : a;
      const current = container.get(inner.id);
      if (!current || outer.root.length < current.root.length) container.set(inner.id, outer);
    }
  }
  const outermost = id => {
    let owner = container.get(id),
      seen = new Set([id]);
    while (owner && container.has(owner.id) && !seen.has(owner.id)) {
      seen.add(owner.id);
      owner = container.get(owner.id);
    }
    return owner || null;
  };
  const sameRoot = new Map();
  for (const target of present) {
    if (outermost(target.id)) continue;
    const group = sameRoot.get(target.root) || [];
    group.push(target.id);
    sameRoot.set(target.root, group);
  }
  const conflicts = new Set();
  for (const group of sameRoot.values()) {
    if (group.length < 2) continue;
    for (const id of group) conflicts.add(id);
  }
  for (const target of present) {
    const owner = outermost(target.id);
    if (owner && conflicts.has(owner.id)) conflicts.add(target.id);
  }
  const covered = [];
  for (const target of present) {
    const owner = outermost(target.id);
    if (!owner || conflicts.has(target.id) || conflicts.has(owner.id)) continue;
    covered.push({ id: target.id, ownerId: owner.id });
  }
  return { covered, conflicts };
}
