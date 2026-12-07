/* ---------- 侧栏入口与页面 ---------- */
let sidebarBinding = null,
  preferenceLoad = null;
let pluginPreferences = { config: null, saving: false, error: '' };
const preferenceListeners = new Set();
function publishPreferences(patch) {
  pluginPreferences = { ...pluginPreferences, ...patch };
  for (const listener of preferenceListeners) listener(pluginPreferences);
}
function acceptPreferences(data) {
  if (!data?.ok || !data.config) throw new Error(data?.error || translate('error.readPrefs'));
  if (pluginPreferences.config?.autoCheckUpdates !== data.config.autoCheckUpdates) updateRequest = null;
  sidebarBinding?.(data.config.showSidebarSync !== false);
  publishPreferences({ config: data.config });
}
function loadPluginPreferences() {
  if (preferenceLoad) return preferenceLoad;
  publishPreferences({ error: '' });
  preferenceLoad = API.config()
    .then(acceptPreferences)
    .catch(error => {
      if (!pluginPreferences.config) sidebarBinding?.(true);
      publishPreferences({ error: error.message || translate('error.readPrefs') });
    })
    .finally(() => {
      preferenceLoad = null;
    });
  return preferenceLoad;
}
function usePluginPreferences() {
  const [state, setState] = useState(pluginPreferences);
  useEffect(() => {
    preferenceListeners.add(setState);
    setState(pluginPreferences);
    if (!pluginPreferences.config) loadPluginPreferences();
    return () => preferenceListeners.delete(setState);
  }, []);
  return state;
}
function pluginPreferenceEnabled(config, key) {
  if (key === 'automatic') return config.automatic ?? config.enabled !== false;
  return config[key] !== false;
}
async function togglePluginPreference(key) {
  if (!pluginPreferences.config || pluginPreferences.saving) return;
  const next = !pluginPreferenceEnabled(pluginPreferences.config, key);
  publishPreferences({ saving: true, error: '' });
  try {
    const data = await API.saveConfig({ [key]: next });
    acceptPreferences(data);
    if (pluginPreferenceEnabled(data.config, key) !== next)
      publishPreferences({ error: translate('error.pinnedPref') });
  } catch (error) {
    try {
      acceptPreferences(await API.config());
      publishPreferences({ error: error.message || translate('error.savePref') });
    } catch {
      publishPreferences({ config: null, error: translate('error.unknownPref') });
    }
  } finally {
    publishPreferences({ saving: false });
  }
}
function SidebarVisibilityProvider() {
  usePluginPreferences();
  return null;
}
function PluginPreferences({ view } = {}) {
  const { config, saving, error } = usePluginPreferences();
  if (view === 'summary') return null;
  return e(
    'div',
    { className: 'dss-plugin-prefs' },
    ...[
      ['showSidebarSync', translate('prefs.sidebar'), translate('prefs.sidebarDesc')],
      ['automatic', translate('prefs.auto'), translate('prefs.autoDesc')],
      ['autoCheckUpdates', translate('prefs.updates'), translate('prefs.updatesDesc')],
    ].map(([key, label, description]) => {
      const checked = Boolean(config && pluginPreferenceEnabled(config, key));
      const descriptionId = 'dss-plugin-preference-' + key;
      return e(
        'div',
        { className: 'dss-rowline', key },
        e('div', { className: 'dss-rowtext' }, e('span', null, label), e('small', { id: descriptionId }, description)),
        e(
          'button',
          {
            type: 'button',
            role: 'switch',
            'aria-label': label,
            'aria-describedby': descriptionId,
            'aria-checked': checked,
            disabled: !config || saving,
            className: 'dss-switch' + (checked ? ' dss-switch-on' : ''),
            onClick: () => togglePluginPreference(key),
          },
          e('span', { className: 'dss-switch-knob' }),
        ),
      );
    }),
    error ? e('p', { role: 'alert', className: 'dss-err' }, error) : null,
    !config && error ? pill(translate('prefs.reload'), loadPluginPreferences) : null,
  );
}

function SidebarSyncIcon(props = {}) {
  const { busy, progress, status } = useSync();
  const title = busy
    ? progress?.label || translate('nav.running')
    : status?.lastOk === false
      ? translate('nav.attention')
      : translate('nav.open');
  return e(
    'span',
    { className: 'dss-nav-progress', title, 'aria-label': title },
    e(SyncIcon, { spin: busy, size: props.size || 16 }),
  );
}
function SyncPanel() {
  return e('div', { className: 'dss-panel' }, e(Section));
}
let conflictRequest = null;
function openSessionConflict(record) {
  conflictRequest = record;
  repairNavigation.selectPanel('dsh-sync-conflict');
}
function SessionConflictPage() {
  const { busy, refresh } = useSync();
  const request = conflictRequest;
  const close = () => repairNavigation.selectPanel('dsh-sync');
  return e(
    ManagementPage,
    { className: 'dss-conflict-page' },
    request
      ? e(RecoveryItem, {
          record: request,
          busy,
          page: true,
          initiallyOpen: true,
          onRestored: refresh,
          onPreviewClosed: close,
        })
      : e(SyncPageHeading, { title: translate('nav.syncConflict') }),
  );
}
function usePageStart() {
  const root = useRef(null);
  useLayoutEffect(() => {
    const page = root.current;
    if (!page) return;
    const parent = scrollParent(page);
    if (parent) parent.scrollTop = 0;
    page.scrollTop = 0;
    page.focus({ preventScroll: true });
  }, []);
  return root;
}
function ManagementPage({ title, className = '', children }) {
  const root = usePageStart();
  return e(
    'div',
    { className: 'dss-panel dss-management-panel' },
    e(
      'main',
      { className: 'dss-wrap dss-manage-page ' + className, tabIndex: -1, ref: root, 'aria-label': title },
      title ? e(SyncPageHeading, { title }) : null,
      children,
    ),
  );
}
function SyncPageHeading({ title }) {
  return e(
    'header',
    { className: 'dss-page-heading' },
    e('h1', null, title),
    pill(translate('action.backToSync'), () => repairNavigation.selectPanel('dsh-sync')),
  );
}
function ConnectionPage() {
  const { busy, status } = useSync();
  return e(
    ManagementPage,
    { title: translate('conn.changeRepo') },
    e(ConnectionSettings, { manage: true, busy, remote: status?.remote, branch: status?.branch }),
  );
}
function isSyncBackup(record) {
  return Boolean(record.conflictResolution) || record.kind === 'settings-version-reset';
}
function SyncBackupPage() {
  const [section, setSection] = useState('conflicts');
  const [query, setQuery] = useState('');
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const [selection, setSelection] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async () => {
    try {
      const data = await API.recovery();
      if (!data.ok) throw new Error(data.error);
      setRecords(data.records.filter(isSyncBackup));
      setError('');
    } catch (error) {
      setError(error.message || String(error));
    }
  };
  useEffect(() => {
    load();
  }, []);
  const remove = async () => {
    if (busy || !selection) return;
    setBusy(true);
    setError('');
    try {
      const preview = await API.localStorage('preview', { recoveryId: selection.id });
      if (!preview.ok) throw new Error(preview.error);
      const result = await API.localStorage('apply', { token: preview.token, confirm: true });
      if (!result.ok)
        throw new Error(result.error || result.results?.find(item => !item.ok)?.error || translate('error.delete'));
      setSelection(null);
      await load();
      setStatus(translate('backup.deleted'));
    } catch (error) {
      setError(error.message || String(error));
    } finally {
      setBusy(false);
    }
  };
  const matches = (records || []).filter(
    record =>
      Boolean(record.conflictResolution) === (section === 'conflicts') &&
      [record.projectTitle, record.sessionTitle, record.path]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  const projects = Map.groupBy(matches, record => (record.conflictResolution ? record.projectTitle || '' : ''));
  return e(
    ManagementPage,
    { className: 'dss-sync-backups', title: translate('section.backups.title') },
    e(
      'div',
      { className: 'dss-help-tabs', role: 'group', 'aria-label': translate('backup.typeAria') },
      ...[
        ['conflicts', translate('backup.tabConflicts')],
        ['settings', translate('backup.tabSettings')],
      ].map(([id, title]) =>
        e(
          'button',
          {
            key: id,
            type: 'button',
            className: 'dss-help-tab',
            'aria-pressed': id === section,
            onClick: () => {
              setSection(id);
              setQuery('');
            },
          },
          title,
        ),
      ),
    ),
    e('input', {
      className: 'dss-input',
      value: query,
      type: 'search',
      'aria-label': translate('backup.searchAria'),
      placeholder: section === 'conflicts' ? translate('backup.searchProject') : translate('backup.searchSettings'),
      onChange: event => setQuery(event.target.value),
    }),
    status ? e('p', { role: 'status' }, status) : null,
    error && !selection
      ? e('p', { role: 'alert', className: 'dss-err' }, error, ' ', pill(translate('backup.reload'), load))
      : null,
    !records && !error
      ? e('p', { role: 'status' }, translate('backup.reading'))
      : records && !matches.length
        ? e('p', { role: 'status' }, query.trim() ? translate('backup.noMatch') : translate('backup.empty'))
        : null,
    ...Array.from(projects, ([project, rows]) =>
      e(
        'section',
        { key: project },
        project ? e('h2', { className: 'dss-subtitle' }, translate('backup.project', { title: project })) : null,
        ...rows.map(record =>
          e(
            'div',
            { className: 'dss-backup-record', key: record.id },
            e(RecoveryItem, { record, onRestored: load, readOnly: true }),
            pill(
              translate('backup.delete'),
              () => {
                setError('');
                setStatus('');
                setSelection(record);
              },
              { disabled: busy },
            ),
          ),
        ),
      ),
    ),
    selection
      ? e(
          Modal,
          {
            title: translate('backup.deleteTitle'),
            onClose: () => {
              if (!busy) {
                setSelection(null);
                setError('');
              }
            },
          },
          dialogBody(
            e('p', null, selection.sessionTitle || selection.path),
            error ? e('p', { role: 'alert', className: 'dss-err' }, error) : null,
          ),
          dialogActions(
            '',
            pill(
              translate('backup.cancel'),
              () => {
                setSelection(null);
                setError('');
              },
              { disabled: busy },
            ),
            pill(busy ? translate('backup.deleting') : translate('backup.deleteForever'), remove, {
              kind: 'danger',
              disabled: busy,
            }),
          ),
        )
      : null,
  );
}

let repairNavigation = null,
  repairRequest = { mode: 'all', sequence: 0 };
const repairListeners = new Set();
function openRepairPage(request = {}) {
  if (!repairNavigation) throw new Error(translate('repair.notReady'));
  repairRequest = { ...request, sequence: repairRequest.sequence + 1 };
  repairNavigation.selectPanel('dsh-sync-repair');
  for (const listener of repairListeners) listener(repairRequest);
}
function RepairPage() {
  const root = usePageStart();
  const [request, setRequest] = useState(repairRequest);
  const { busy, refresh } = useSync();
  useEffect(() => {
    repairListeners.add(setRequest);
    return () => repairListeners.delete(setRequest);
  }, []);
  const grouping = request.mode === 'grouping';
  return e(
    'main',
    {
      id: 'dss-repair-page',
      className: 'dss-panel dss-management-panel',
      ref: root,
      tabIndex: -1,
      'aria-label': grouping ? translate('repair.groupingAria') : translate('repair.titleAria'),
    },
    e(
      'div',
      { className: 'dss-wrap' },
      e('style', null, STYLE),
      e(SyncPageHeading, {
        title: grouping ? translate('repair.groupingTitle') : translate('repair.title'),
      }),
      e(DataHealth, {
        key: request.sequence,
        expanded: true,
        grouping,
        initialIssueKey: request.initialIssueKey,
        busy,
        onVerified: refresh,
      }),
    ),
  );
}

function recoveryFileInfo(record) {
  const file = record.path.replace(/\\/g, '/');
  if (typeof record.sessionTitle === 'string')
    return {
      name:
        translate('repair.sessionLabel', {
          title: record.sessionTitle || translate('repair.unnamed'),
        }) + (/^storages\/session_projcache\//.test(file) ? translate('repair.cacheSuffix') : ''),
      location: '',
    };
  const project = record.kind === 'ws' || record.kind === 'restore-backup';
  const title =
    record.guide?.title ||
    (/^storages\/sync-meta\/.+\.vmap\.json$/.test(file)
      ? translate('repair.ledger')
      : project
        ? translate('repair.projectFile')
        : translate('repair.unknownPurpose'));
  return {
    name: translate('repair.fileName', { name: file.split('/').pop(), title }),
    location: translate('repair.location', { path: project ? file : '.dsh/' + file }),
  };
}
