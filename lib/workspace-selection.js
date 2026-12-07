// Project-folder sync selection: every registered workspace syncs unless its id
// is explicitly excluded. New projects are therefore included automatically.
export function workspaceExcludeSet(cfg) {
  const ids = Array.isArray(cfg?.workspaceSyncExcludeIds) ? cfg.workspaceSyncExcludeIds : [];
  return new Set(ids.filter(id => typeof id === 'string' && id));
}

export function workspacesForSync(list, cfg) {
  const excluded = workspaceExcludeSet(cfg);
  return excluded.size ? list.filter(ws => !excluded.has(ws.id)) : list;
}
