/* ---------- 同步仓库与本机存储 ---------- */
// One section with a summary line per kind; lists, choices and confirmations open
// in a dialog whose body scrolls while its buttons stay in view.
function Modal({ title, note, wide = false, comparison = false, label, tools, onClose, children }) {
  const dialog = useRef(null);
  useDialogWheel(dialog);
  useEffect(() => {
    const node = dialog.current;
    const previous = node?.ownerDocument.activeElement;
    if (node && !node.open) node.showModal?.();
    return () => {
      if (node?.open) node.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return e(
    'dialog',
    {
      ref: dialog,
      className: 'dss-confirm-dialog' + (comparison ? ' dss-recovery-dialog' : wide ? ' dss-dialog-wide' : ''),
      'aria-modal': true,
      'aria-label': label || title,
      onCancel: event => {
        event.preventDefault();
        onClose();
      },
      onKeyDown: event => event.stopPropagation(),
    },
    e(
      'div',
      { className: 'dss-confirm-head' },
      e('div', null, e('h2', null, title), note ? e('p', { className: 'dss-desc' }, note) : null),
      tools,
    ),
    children,
  );
}
function dialogBody(...children) {
  return e('div', { className: 'dss-confirm-body' }, ...children);
}
function dialogActions(status, ...buttons) {
  return e(
    'div',
    { className: 'dss-confirm-actions' },
    e('span', { className: 'dss-confirm-status' }, status || ''),
    ...buttons,
  );
}
function pill(label, onClick, { disabled = false, kind = '' } = {}) {
  return e(
    'button',
    { type: 'button', className: 'dss-pill' + (kind ? ' dss-' + kind : ''), disabled, onClick },
    label,
  );
}
// A folded group: one row with a select-all box, a count and a toggle.
function PickGroup({ title, note, ids, selected, disabled, open, onToggleOpen, onPick, children }) {
  const selectable = ids.filter(Boolean);
  const all = selectable.length > 0 && selectable.every(id => selected.includes(id));
  return e(
    'div',
    { className: 'dss-group' },
    e(
      'div',
      { className: 'dss-group-row' },
      e('input', {
        type: 'checkbox',
        'aria-label': translate('storage.selectAll', { title }),
        checked: all,
        disabled: disabled || !selectable.length,
        onChange: event => onPick(selectable, event.target.checked),
      }),
      e(
        'div',
        { className: 'dss-group-text' },
        e('span', null, title),
        note ? e('small', { className: 'dss-desc' }, note) : null,
      ),
      e(
        'button',
        { type: 'button', className: 'dss-link', 'aria-expanded': Boolean(open), onClick: onToggleOpen },
        open ? translate('storage.collapse') : translate('storage.expand'),
      ),
    ),
    open ? e('div', { className: 'dss-group-items' }, children) : null,
  );
}
function pickRow({ key, label, detail, checked, disabled, onChange }) {
  return e(
    'label',
    { key, className: 'dss-pick' },
    e('input', {
      type: 'checkbox',
      'aria-label': label,
      checked,
      disabled,
      onChange: event => onChange(event.target.checked),
    }),
    e('span', { className: 'dss-choice' }, label, detail ? e('small', null, detail) : null),
  );
}
const togglePick = (setSelected, ids, on) =>
  setSelected(old => (on ? [...new Set([...old, ...ids])] : old.filter(id => !ids.includes(id))));

/* —— 同步的会话 —— */
function sessionLabel(session) {
  return session.title || translate('storage.sessions.unnamed', { id: session.id.slice(-8) });
}
function sessionGroups(sessions) {
  return [
    {
      key: 'visible',
      title: translate('storage.visible'),
      rows: sessions.filter(s => !s.archived && s.project !== null),
    },
    { key: 'archived', title: translate('storage.archived'), rows: sessions.filter(s => s.archived) },
    {
      key: 'hidden',
      title: translate('storage.invisible'),
      note: translate('storage.unregistered'),
      rows: sessions.filter(s => !s.archived && s.project === null),
    },
  ].filter(group => group.rows.length);
}
function sessionsSummary(data) {
  const archived = data.sessions.filter(s => s.archived).length,
    hidden = data.sessions.filter(s => !s.archived && s.project === null).length;
  const parts = [
    archived ? translate('storage.archivedPart', { count: archived }) : '',
    hidden ? translate('storage.hiddenPart', { count: hidden }) : '',
  ].filter(Boolean);
  return parts.length
    ? translate('storage.countParts', {
        count: data.sessions.length,
        parts: parts.join(translate('storage.partSeparator')),
      })
    : String(data.sessions.length);
}
// The first messages of a session, loaded when the user asks for them.
function SessionPreview({ id }) {
  const [state, setState] = useState(null);
  const load = async () => {
    setState({ loading: true });
    try {
      const d = await API.sessionPreview(id);
      if (!d?.ok) throw new Error(d?.error || translate('storage.readFailed'));
      setState({ data: d });
    } catch (err) {
      setState({ error: err.message || String(err) });
    }
  };
  if (!state)
    return e('button', { type: 'button', className: 'dss-link', onClick: load }, translate('storage.preview'));
  if (state.loading) return e('span', { className: 'dss-desc' }, translate('storage.reading'));
  if (state.error) return e('span', { className: 'dss-err' }, state.error);
  const d = state.data;
  return e(
    'div',
    { className: 'dss-session-preview' },
    e(
      'small',
      { className: 'dss-desc' },
      translate('storage.questions', { count: d.messages }) +
        (d.firstAt ? ' · ' + new Date(d.firstAt).toLocaleString() : '') +
        (d.source === 'history' ? translate('storage.historyOnly') : ''),
    ),
    d.preview.length
      ? d.preview.map((text, i) => e('p', { key: i }, text))
      : e('p', { className: 'dss-desc' }, translate('storage.noTextQuestions')),
  );
}
function SessionsDialog({ data, busy, focus, onClose, onDone }) {
  const focused = focus ? sessionGroups(data.sessions).find(group => group.key === focus) : null;
  const [selected, setSelected] = useState(() => (focused ? focused.rows.map(s => s.id) : [])),
    [expanded, setExpanded] = useState(() => (focus ? { [focus]: true } : {})),
    [confirming, setConfirming] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const blocked = busy || pending;
  const chosen = data.sessions.filter(s => selected.includes(s.id));
  const remove = async () => {
    setPending(true);
    setError('');
    try {
      const d = await API.removeSessions(selected);
      if (!d?.ok) throw new Error(d?.error || translate('storage.removeFailed'));
      onDone(translate('storage.removedDone', { count: selected.length }));
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setPending(false);
    }
  };
  if (confirming)
    return e(
      Modal,
      {
        title: translate('storage.removeTitle', { count: chosen.length }),
        note: translate('storage.removeNote'),
        onClose,
      },
      dialogBody(
        error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null,
        chosen.map(s =>
          e(
            'div',
            { key: s.id, className: 'dss-confirm-row' },
            e('span', null, sessionLabel(s)),
            e('span', { className: 'dss-desc' }, s.project || translate('storage.untracked')),
          ),
        ),
      ),
      dialogActions(
        '',
        pill(translate('storage.back'), () => setConfirming(false), { disabled: pending }),
        pill(pending ? translate('storage.processing') : translate('storage.removeFromSync'), remove, {
          disabled: blocked,
          kind: 'danger',
        }),
      ),
    );
  return e(
    Modal,
    {
      title: translate('storage.sharedTitle'),
      note: translate('storage.sharedSummary', {
        scope: translate(data.sharedKnown ? 'storage.sharedScopeRepo' : 'storage.sharedScopeLocal'),
        count: data.sessions.length,
        removed: data.removedCount ? translate('storage.removedExtra', { count: data.removedCount }) : '',
      }),
      wide: true,
      onClose,
    },
    dialogBody(
      ...sessionGroups(data.sessions).map(group =>
        e(
          PickGroup,
          {
            key: group.key,
            title: translate('storage.groupTitle', { title: group.title, count: group.rows.length }),
            note: group.note,
            ids: group.rows.map(s => s.id),
            selected,
            disabled: blocked,
            open: expanded[group.key],
            onToggleOpen: () => setExpanded(old => ({ ...old, [group.key]: !old[group.key] })),
            onPick: (ids, on) => togglePick(setSelected, ids, on),
          },
          group.rows.map(session =>
            e(
              'div',
              { key: session.id, className: 'dss-session-row' },
              pickRow({
                key: 'pick',
                label: sessionLabel(session),
                detail:
                  (session.project ? session.project + ' · ' : '') +
                  (session.updatedAt ? new Date(session.updatedAt).toLocaleString() : '') +
                  (session.onThisComputer ? '' : translate('storage.notOnComputer')),
                checked: selected.includes(session.id),
                disabled: blocked,
                onChange: on => togglePick(setSelected, [session.id], on),
              }),
              e(SessionPreview, { id: session.id }),
            ),
          ),
        ),
      ),
    ),
    dialogActions(
      selected.length ? translate('storage.selectedCount', { count: selected.length }) : '',
      pill(translate('storage.close'), onClose),
      pill(translate('storage.removeEllipsis'), () => setConfirming(true), {
        disabled: blocked || !selected.length,
      }),
    ),
  );
}

/* —— 同步仓库占用 —— */
function usageSummary(data) {
  return (
    translate('storage.usage.current', { size: fmtBytes(data.currentBytes) }) +
    translate('storage.usage.history', { size: fmtBytes(data.historyBytes) }) +
    (data.localOtherBytes ? translate('storage.usage.localOther', { size: fmtBytes(data.localOtherBytes) }) : '')
  );
}
// What each row can do: sessions leave the sync, old files leave the repository.
const USAGE_ACTIONS = {
  archived: ['storage.removeFromSync', 'sessions'],
  hidden: ['storage.removeFromSync', 'sessions'],
  leftover: ['storage.removeShort', 'remoteFiles'],
};
function UsageDialog({ data, busy, onRefresh, onOpen }) {
  const rows = data.groups.filter(g => g.files || g.historyBytes);
  return e(
    'section',
    { className: 'dss-usage-detail', 'aria-label': translate('storage.usage.aria') },
    e('h3', null, translate('storage.usage.title')),
    e(
      'p',
      { className: 'dss-desc' },
      translate('storage.usage.detail', {
        current: fmtBytes(data.currentBytes),
        history: fmtBytes(data.historyBytes),
        meta: fmtBytes(data.structureBytes),
        total: data.localBytes != null ? translate('storage.usage.total', { size: fmtBytes(data.localBytes) }) : '',
      }),
    ),
    dialogBody(
      e(
        'div',
        { className: 'dss-usage-table' },
        e(
          'div',
          { className: 'dss-usage-row dss-usage-head' },
          e('span', null, translate('storage.usage.content')),
          e('span', null, translate('storage.usage.currentCol')),
          e('span', null, translate('storage.usage.historyCol')),
          e('span', null, ''),
        ),
        rows.map(g => {
          const action = g.files ? USAGE_ACTIONS[g.id] : null;
          return e(
            'div',
            { key: g.id, className: 'dss-usage-row', 'data-usage-row': g.id },
            e('span', null, g.title),
            e('span', null, translate('storage.usage.files', { count: g.files, size: fmtBytes(g.storedBytes) })),
            e('span', null, fmtBytes(g.historyBytes)),
            action
              ? e(
                  'button',
                  {
                    type: 'button',
                    className: 'dss-link',
                    disabled: busy,
                    onClick: () => onOpen(action[1], g.id),
                  },
                  translate(action[0]),
                )
              : e('span'),
          );
        }),
      ),
      e(
        'div',
        { className: 'dss-history-bar' },
        e(
          'div',
          { className: 'dss-group-text' },
          e(
            'span',
            null,
            translate('storage.usage.commits', {
              size: fmtBytes(data.historyBytes),
              count: data.commits,
            }),
          ),
          e('small', { className: 'dss-desc' }, translate('storage.usage.note')),
        ),
        pill(translate('storage.usage.clear'), () => onOpen('history'), {
          disabled: busy || (data.commits <= 1 && !data.shallow),
        }),
        data.repositoryUrl
          ? data.repositoryLabel === 'GitHub'
            ? helpLink(
                translate('storage.usage.github'),
                data.repositoryUrl + '/commits/' + encodeURIComponent(data.branch),
              )
            : helpLink(translate('storage.usage.repo', { label: data.repositoryLabel || 'web' }), data.repositoryUrl)
          : null,
      ),
      data.localOtherBytes
        ? e(
            'div',
            { className: 'dss-history-bar', 'data-local-history': true },
            e(
              'div',
              { className: 'dss-group-text' },
              e('span', null, translate('storage.usage.otherHistory', { size: fmtBytes(data.localOtherBytes) })),
              e('small', { className: 'dss-desc' }, translate('storage.usage.otherNote')),
            ),
            pill(translate('storage.usage.reclaim'), () => onOpen('localHistory'), { disabled: busy }),
          )
        : null,
      e(
        'p',
        { className: 'dss-desc' },
        data.branches
          ? translate('storage.usage.branches', {
              projects: data.branches.project,
              backups: data.branches.backup,
              devices: data.branches.device,
              other: data.branches.other
                ? translate('storage.usage.branchesOther', { count: data.branches.other })
                : '',
            })
          : translate('storage.usage.offline'),
      ),
    ),
    dialogActions(
      translate('storage.usage.compressed'),
      pill(translate('storage.usage.refresh'), onRefresh, { disabled: busy }),
    ),
  );
}

/* —— 清除历史版本 —— */
function HistoryDialog({ busy, onClose, onDone }) {
  const [preview, setPreview] = useState(null),
    [retired, setRetired] = useState([]),
    [deleteBranches, setDeleteBranches] = useState(false),
    [confirming, setConfirming] = useState(false),
    [pending, setPending] = useState(true),
    [error, setError] = useState('');
  const load = async () => {
    setPending(true);
    setError('');
    try {
      const d = await API.historyRebuild();
      if (!d?.ok) throw new Error(d?.error || translate('storage.failedCheck'));
      setPreview(d);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setPending(false);
    }
  };
  useEffect(() => {
    load();
  }, []);
  const blocked = busy || pending;
  const waiting = preview ? preview.blockers.filter(b => !retired.includes(b.deviceId)) : [];
  const apply = async () => {
    setPending(true);
    setError('');
    try {
      const d = await API.applyHistoryRebuild({
        previewId: preview.previewId,
        retiredDevices: retired,
        deleteBackupBranches: deleteBranches,
      });
      if (!d?.ok) throw new Error(d?.error || translate('storage.failedRetry'));
      onDone(
        (d.commit ? translate('storage.history.doneCommit') : '') +
          (d.deletedBranches?.length
            ? translate('storage.history.doneBranches', { count: d.deletedBranches.length })
            : '') +
          (d.branchError || '') +
          (d.localCleanupError || '') +
          (d.backup ? translate('storage.history.doneBackup', { branch: d.backup }) : ''),
      );
    } catch (err) {
      setError(err.message || String(err));
      setConfirming(false);
    } finally {
      setPending(false);
    }
  };
  const errorLine = error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null;
  if (confirming)
    return e(
      Modal,
      { title: translate('storage.history.title'), note: translate('storage.history.note'), onClose },
      dialogBody(
        errorLine,
        e(
          'ul',
          { className: 'dss-steps' },
          e('li', null, translate('storage.history.stepLocal')),
          e('li', null, translate('storage.history.stepBranch')),
          e('li', null, translate('storage.history.stepReclaim')),
          deleteBranches
            ? e('li', null, translate('storage.history.stepDelete', { count: preview.backupBranches.length }))
            : null,
          e('li', null, translate('storage.history.stepOthers')),
        ),
      ),
      dialogActions(
        '',
        pill(translate('storage.history.back'), () => setConfirming(false), { disabled: pending }),
        pill(pending ? translate('storage.history.clearing') : translate('storage.history.clear'), apply, {
          disabled: blocked,
          kind: 'danger',
        }),
      ),
    );
  return e(
    Modal,
    {
      title: translate('storage.history.title'),
      note: translate('storage.history.confirmNote'),
      onClose,
    },
    dialogBody(
      errorLine,
      pending && !preview
        ? e('p', { className: 'dss-desc', role: 'status' }, translate('storage.history.reading'))
        : null,
      preview
        ? e(
            'div',
            { className: 'dss-stack' },
            e(
              'p',
              { className: 'dss-desc' },
              translate('storage.history.summary', {
                count: preview.commits,
                shallow: preview.shallow ? translate('storage.history.shallow') : '',
              }),
            ),
            preview.blockers.length
              ? e(
                  'div',
                  { className: 'dss-stack' },
                  e(
                    'p',
                    { className: 'dss-err', role: 'alert' },
                    translate('storage.history.blockers', { version: preview.minVersion }),
                  ),
                  ...preview.blockers.map(b =>
                    pickRow({
                      key: b.deviceId,
                      label: translate('storage.history.deviceRetired', { name: b.deviceName }),
                      detail:
                        b.reason +
                        (b.appliedAt
                          ? ' · ' +
                            translate('storage.history.lastSync', {
                              time: new Date(b.appliedAt).toLocaleString(),
                            })
                          : ''),
                      checked: retired.includes(b.deviceId),
                      disabled: blocked,
                      onChange: on =>
                        setRetired(old => (on ? [...old, b.deviceId] : old.filter(id => id !== b.deviceId))),
                    }),
                  ),
                )
              : null,
            preview.backupBranches.length
              ? pickRow({
                  key: 'branches',
                  label: translate('storage.history.deleteBranches', {
                    count: preview.backupBranches.length,
                  }),
                  detail: translate('storage.history.deleteBranchesDetail'),
                  checked: deleteBranches,
                  disabled: blocked,
                  onChange: setDeleteBranches,
                })
              : null,
          )
        : null,
    ),
    dialogActions(
      waiting.length ? translate('storage.history.waiting', { count: waiting.length }) : '',
      pill(translate('storage.close'), onClose),
      error ? pill(translate('storage.history.recheck'), load, { disabled: blocked }) : null,
      pill(translate('storage.history.clearEllipsis'), () => setConfirming(true), {
        disabled:
          blocked || !preview || waiting.length > 0 || (preview.commits <= 1 && !preview.shallow && !deleteBranches),
      }),
    ),
  );
}

/* —— 回收本机另存的旧历史 —— */
function LocalHistoryDialog({ busy, onClose, onDone }) {
  const [preview, setPreview] = useState(null),
    [pending, setPending] = useState(true),
    [error, setError] = useState('');
  const load = async () => {
    setPending(true);
    setError('');
    try {
      const d = await API.localHistory();
      if (!d?.ok) throw new Error(d?.error || translate('storage.failedCheck'));
      setPreview(d);
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setPending(false);
    }
  };
  useEffect(() => {
    load();
  }, []);
  const removable = preview ? preview.refs.filter(r => r.removable) : [];
  const apply = async () => {
    setPending(true);
    setError('');
    try {
      const d = await API.reclaimLocalHistory({ previewId: preview.previewId });
      if (!d?.ok) throw new Error(d?.error || translate('storage.failedRetry'));
      onDone(
        translate('storage.local.done', {
          removed: d.removed.length,
          freed: fmtBytes(d.freedBytes),
          total: fmtBytes(d.totalBytes),
        }),
      );
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setPending(false);
    }
  };
  return e(
    Modal,
    {
      title: translate('storage.local.title'),
      note: translate('storage.local.note'),
      onClose,
    },
    dialogBody(
      error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null,
      pending && !preview
        ? e('p', { className: 'dss-desc', role: 'status' }, translate('storage.local.reading'))
        : null,
      preview
        ? e(
            'div',
            { className: 'dss-stack' },
            e(
              'p',
              { className: 'dss-desc' },
              translate('storage.local.total', {
                total: fmtBytes(preview.totalBytes),
                current: fmtBytes(preview.currentBytes),
              }),
            ),
            preview.refs.length
              ? e(
                  'ul',
                  { className: 'dss-steps' },
                  preview.refs.map(r =>
                    e(
                      'li',
                      { key: r.ref },
                      r.ref.replace(/^refs\/(?:heads|remotes)\//, '') +
                        translate('storage.local.ref', { size: fmtBytes(r.bytes) }) +
                        (r.removable ? translate('storage.local.removable') : ' · ' + r.reason),
                    ),
                  ),
                )
              : e('p', { className: 'dss-desc' }, translate('storage.local.noRefs')),
            preview.reflogClean ? null : e('p', { className: 'dss-err' }, translate('storage.local.reflog')),
          )
        : null,
    ),
    dialogActions(
      removable.length ? translate('storage.local.removableCount', { count: removable.length }) : '',
      pill(translate('storage.close'), onClose),
      error ? pill(translate('storage.local.recheck'), load, { disabled: busy || pending }) : null,
      pill(pending && preview ? translate('storage.local.reclaiming') : translate('storage.local.reclaim'), apply, {
        disabled: busy || pending || !preview || !preview.reflogClean || (!removable.length && !preview.otherBytes),
        kind: 'danger',
      }),
    ),
  );
}

/* —— 本机备份 —— */
function backupSummary(scan) {
  const free = scan.items.filter(i => !i.protected).reduce((sum, i) => sum + i.bytes, 0);
  if (scan.backupBytes !== undefined)
    return translate('storage.backup.summary', {
      backup: fmtBytes(scan.backupBytes),
      transport: fmtBytes(scan.transportBytes),
      legacy: fmtBytes(scan.legacyBytes),
      free: free ? translate('storage.backup.free', { size: fmtBytes(free) }) : '',
    });
  return translate('storage.backup.total', {
    size: fmtBytes(scan.totalBytes),
    free: free ? translate('storage.backup.freeOnly', { size: fmtBytes(free) }) : translate('storage.backup.nothing'),
  });
}
function BackupDialog({ scan, busy, onClose, onRescan }) {
  const [selected, setSelected] = useState([]),
    [expanded, setExpanded] = useState({}),
    [preview, setPreview] = useState(null),
    [separate, setSeparate] = useState(false),
    [result, setResult] = useState(null),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const blocked = busy || pending;
  const perform = async task => {
    setPending(true);
    setError('');
    try {
      const data = await task();
      if (!data?.ok) {
        if (data?.results) setResult(data);
        throw new Error(data?.error || translate('storage.backup.partial'));
      }
      return data;
    } catch (err) {
      setError(err.message || translate('storage.backup.failed'));
      return null;
    } finally {
      setPending(false);
    }
  };
  const errorLine = error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null;
  if (result)
    return e(
      Modal,
      {
        title: translate('storage.backup.title'),
        note: translate('storage.backup.deleted', { size: fmtBytes(result.removedBytes || 0) }),
        onClose,
      },
      dialogBody(
        errorLine,
        (result.results || []).map(row =>
          e(
            'div',
            { key: row.id, className: 'dss-confirm-row' },
            e('span', null, row.name || translate('storage.backup.selected')),
            e(
              'span',
              { className: row.ok ? 'dss-desc' : 'dss-err' },
              row.ok
                ? translate('storage.backup.deletedRow')
                : row.error +
                    (row.retainedPath ? translate('storage.backup.retained', { path: row.retainedPath }) : ''),
            ),
          ),
        ),
      ),
      dialogActions('', pill(translate('storage.backup.done'), onClose)),
    );
  if (preview)
    return e(
      Modal,
      {
        title: translate('storage.backup.deleteTitle', { count: preview.items.length }),
        note: translate('storage.backup.deleteNote', {
          size: fmtBytes(preview.bytes),
          warning: preview.warning,
        }),
        onClose,
      },
      dialogBody(
        errorLine,
        preview.items.map(item =>
          e(
            'div',
            { key: item.id, className: 'dss-confirm-row' },
            e('code', null, item.path),
            e('span', { className: 'dss-desc' }, fmtBytes(item.bytes)),
          ),
        ),
        preview.separateConfirmation
          ? pickRow({
              key: 'separate',
              label: translate('storage.backup.confirm'),
              checked: separate,
              disabled: blocked,
              onChange: setSeparate,
            })
          : null,
      ),
      dialogActions(
        '',
        pill(translate('storage.backup.back'), () => setPreview(null), { disabled: pending }),
        pill(
          pending ? translate('storage.backup.deleting') : translate('storage.backup.deleteForever'),
          async () => {
            const data = await perform(() =>
              API.localStorage('apply', { token: preview.token, confirm: true, confirmSeparate: separate }),
            );
            if (data) setResult(data);
            onRescan();
          },
          { disabled: blocked || (preview.separateConfirmation && !separate), kind: 'danger' },
        ),
      ),
    );
  const bytes = scan.items.filter(i => selected.includes(i.id)).reduce((sum, i) => sum + i.bytes, 0);
  return e(
    Modal,
    {
      title: translate('storage.backup.detailTitle'),
      wide: true,
      onClose,
    },
    dialogBody(
      errorLine,
      e(
        'label',
        { className: 'dss-pick' },
        translate('storage.backup.keepRecent'),
        e(
          'select',
          {
            value: scan.policy.retentionDays,
            disabled: blocked,
            onChange: async event => {
              const retentionDays = Number(event.target.value);
              const saved = await perform(() => API.localStorage('policy', { retentionDays }));
              if (saved) {
                setSelected([]);
                onRescan();
              }
            },
          },
          [
            [30, translate('storage.backup.days30')],
            [7, translate('storage.backup.days7')],
            [90, translate('storage.backup.days90')],
            [180, translate('storage.backup.days180')],
            [365, translate('storage.backup.year1')],
            [0, translate('storage.backup.never')],
          ].map(([value, label]) => e('option', { key: value, value }, label)),
        ),
      ),
      scan.warnings?.map((warning, i) => e('p', { key: i, className: 'dss-err' }, warning)),
      ...scan.categories
        .map(category => ({ category, items: scan.items.filter(item => item.category === category.id) }))
        .filter(({ items }) => items.length)
        .map(({ category, items }) =>
          e(
            PickGroup,
            {
              key: category.id,
              title: category.title + ' · ' + fmtBytes(category.bytes),
              note: category.purpose,
              ids: items.filter(i => !i.protected).map(i => i.id),
              selected,
              disabled: blocked,
              open: expanded[category.id],
              onToggleOpen: () => setExpanded(old => ({ ...old, [category.id]: !old[category.id] })),
              onPick: (ids, on) => togglePick(setSelected, ids, on),
            },
            items.map(item =>
              pickRow({
                key: item.id,
                label: item.name + ' · ' + fmtBytes(item.bytes),
                detail: item.protected
                  ? translate('storage.backup.retainedPrefix', { reason: item.reason })
                  : item.path,
                checked: selected.includes(item.id),
                disabled: blocked || item.protected,
                onChange: on => togglePick(setSelected, [item.id], on),
              }),
            ),
          ),
        ),
      e('p', { className: 'dss-desc' }, scan.note),
    ),
    dialogActions(
      selected.length
        ? translate('storage.backup.selectedCount', { count: selected.length, size: fmtBytes(bytes) })
        : '',
      pill(translate('storage.backup.close'), onClose),
      pill(
        translate('storage.backup.deleteEllipsis'),
        async () => {
          setSeparate(false);
          const data = await perform(() => API.localStorage('preview', { ids: selected }));
          if (data) setPreview(data);
        },
        { disabled: blocked || !selected.length },
      ),
    ),
  );
}

/* —— 远端旧文件 —— */
// Older versions uploaded machine-only files. They leave the shared copy only after
// every computer in use runs a version that keeps its own copy.
function remoteSummary(preview) {
  if (!preview.files.length) return translate('storage.remote.none');
  return translate('storage.remote.count', {
    count: preview.files.length,
    blockers: preview.blockers.length ? translate('storage.remote.blockers', { count: preview.blockers.length }) : '',
  });
}
function RemoteFilesDialog({ preview, busy, onClose, onDone }) {
  const [retired, setRetired] = useState([]),
    [confirming, setConfirming] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  const blocked = busy || pending;
  const waiting = preview.blockers.filter(b => !retired.includes(b.deviceId));
  const apply = async () => {
    setPending(true);
    setError('');
    try {
      const data = await API.applyRemoteCleanup({ previewId: preview.previewId, retiredDevices: retired });
      if (!data?.ok) throw new Error(data?.error || translate('storage.failedRetry'));
      onDone(translate('storage.remote.removedDone', { count: data.removed }));
    } catch (err) {
      setError(err.message || String(err));
    } finally {
      setPending(false);
    }
  };
  const errorLine = error ? e('div', { className: 'dss-err', role: 'alert' }, error) : null;
  if (confirming)
    return e(
      Modal,
      {
        title: translate('storage.remote.removeTitle', { count: preview.files.length }),
        note: translate('storage.remote.removeNote'),
        onClose,
      },
      dialogBody(
        errorLine,
        preview.files.map(file => e('div', { key: file, className: 'dss-confirm-row' }, e('code', null, file))),
      ),
      dialogActions(
        '',
        pill(translate('storage.remote.back'), () => setConfirming(false), { disabled: pending }),
        pill(pending ? translate('storage.remote.syncing') : translate('storage.remote.remove'), apply, {
          disabled: blocked,
          kind: 'danger',
        }),
      ),
    );
  return e(
    Modal,
    {
      title: translate('storage.remote.title'),
      note: translate('storage.remote.note'),
      onClose,
    },
    dialogBody(
      errorLine,
      preview.blockers.length
        ? e(
            'div',
            { className: 'dss-stack' },
            e(
              'p',
              { className: 'dss-err', role: 'alert' },
              translate('storage.remote.blockers', { version: preview.minVersion }),
            ),
            ...preview.blockers.map(b =>
              pickRow({
                key: b.deviceId,
                label: translate('storage.remote.deviceRetired', { name: b.deviceName }),
                detail:
                  b.reason +
                  (b.appliedAt
                    ? ' · ' + translate('storage.remote.lastSync', { time: new Date(b.appliedAt).toLocaleString() })
                    : ''),
                checked: retired.includes(b.deviceId),
                disabled: blocked,
                onChange: on => setRetired(old => (on ? [...old, b.deviceId] : old.filter(id => id !== b.deviceId))),
              }),
            ),
          )
        : null,
      e('h3', { className: 'dss-subtitle' }, translate('storage.remote.files', { count: preview.files.length })),
      preview.files.map(file => e('div', { key: file, className: 'dss-confirm-row' }, e('code', null, file))),
    ),
    dialogActions(
      waiting.length ? translate('storage.remote.waiting', { count: waiting.length }) : '',
      pill(translate('storage.remote.close'), onClose),
      pill(translate('storage.remote.removeEllipsis'), () => setConfirming(true), {
        disabled: blocked || waiting.length > 0,
      }),
    ),
  );
}

/* —— 总览 —— */
const STORAGE_ROWS = [
  {
    key: 'sessions',
    title: 'storage.row.sessions',
    remote: true,
    action: 'storage.action.detail',
    load: () => API.sessions(),
    summary: sessionsSummary,
  },
  {
    key: 'usage',
    title: 'storage.row.usage',
    remote: true,
    action: 'storage.action.detail',
    load: () => API.repoUsage(),
    summary: usageSummary,
  },
  {
    key: 'backups',
    title: 'storage.row.backups',
    remote: false,
    action: 'storage.action.detail',
    load: () => API.localStorage(),
    summary: backupSummary,
  },
  {
    key: 'remoteFiles',
    title: 'storage.row.remoteFiles',
    remote: true,
    action: 'storage.action.detail',
    load: () => API.remoteCleanup(),
    summary: remoteSummary,
    empty: data => !data.files.length,
  },
];
const storageTitle = 'storage.storageTitle';
function StoragePage() {
  const { busy, status, statusError, refresh } = useSync();
  return e(
    ManagementPage,
    { title: translate(storageTitle) },
    status
      ? e(StorageOverview, { busy, remote: Boolean(status.remote), onRecovered: refresh })
      : e(
          'p',
          { role: statusError ? 'alert' : 'status' },
          statusError || translate('storage.reading'),
          statusError ? pill(translate('storage.reload'), refresh) : null,
        ),
  );
}
function StorageOverview({ busy, remote, onRecovered }) {
  const [results, setResults] = useState({}),
    [loading, setLoading] = useState({}),
    [open, setOpen] = useState(null),
    [message, setMessage] = useState('');
  const rows = STORAGE_ROWS.filter(row => remote || !row.remote);
  const load = async keys => {
    setLoading(old => ({ ...old, ...Object.fromEntries(keys.map(k => [k, true])) }));
    await Promise.all(
      keys.map(async key => {
        let value;
        try {
          const data = await STORAGE_ROWS.find(row => row.key === key).load();
          value = data?.ok ? { data } : { error: data?.error || translate('storage.checkFailed') };
        } catch (err) {
          value = { error: err.message || String(err) };
        }
        setResults(old => ({ ...old, [key]: value }));
        setLoading(old => ({ ...old, [key]: false }));
      }),
    );
  };
  useEffect(() => {
    load(rows.map(row => row.key));
  }, [remote]);
  const close = () => setOpen(null);
  // After a change, the affected lines and the repository usage are checked again.
  const done = keys => text => {
    setOpen(null);
    setMessage(text);
    load(keys.filter(key => rows.some(row => row.key === key)));
  };
  const dialogProps = { busy, onClose: close };
  const data = open && results[open.key]?.data;
  const dialog =
    open?.key === 'recovery'
      ? e(
          Modal,
          { title: translate('storage.recoveryTitle'), wide: true, onClose: close },
          dialogBody(
            e('div', { className: 'dss-wrap' }, e(RecoveryCenter, { busy, embedded: true, onChanged: onRecovered })),
          ),
          dialogActions('', pill(translate('storage.backToStorage'), close)),
        )
      : open?.key === 'history'
        ? e(HistoryDialog, { ...dialogProps, onDone: done(['usage', 'backups']) })
        : open?.key === 'localHistory'
          ? e(LocalHistoryDialog, { ...dialogProps, onDone: done(['usage']) })
          : !data
            ? null
            : open.key === 'sessions'
              ? e(SessionsDialog, { ...dialogProps, data, focus: open.focus, onDone: done(['sessions', 'usage']) })
              : open.key === 'backups'
                ? e(BackupDialog, { ...dialogProps, scan: data, onRescan: () => load(['backups']) })
                : open.key === 'remoteFiles'
                  ? e(RemoteFilesDialog, { ...dialogProps, preview: data, onDone: done(['remoteFiles', 'usage']) })
                  : null;
  return e(
    'section',
    { className: 'dss-sec', 'data-storage-overview': true },
    message ? e('div', { className: 'dss-save-state', role: 'status' }, message) : null,
    e(
      'div',
      { className: 'dss-storage-rows' },
      rows.map(row => {
        const result = results[row.key];
        const ready = result?.data && !loading[row.key];
        return e(
          'div',
          { key: row.key, className: 'dss-storage-row', 'data-storage-row': row.key },
          e('span', { className: 'dss-storage-title' }, translate(row.title)),
          loading[row.key]
            ? e('span', { className: 'dss-desc' }, translate('storage.checking'))
            : result?.error
              ? e('span', { className: 'dss-err', role: 'alert' }, result.error)
              : e('span', { className: 'dss-desc' }, ready ? row.summary(result.data) : ''),
          result?.error && !loading[row.key]
            ? pill(translate('storage.retry'), () => load([row.key]), { disabled: busy })
            : ready && !row.empty?.(result.data)
              ? e(
                  'button',
                  {
                    type: 'button',
                    className: 'dss-link',
                    disabled: busy,
                    'aria-expanded': row.key === 'usage' ? open?.key === 'usage' : undefined,
                    onClick: () => setOpen(row.key === 'usage' && open?.key === 'usage' ? null : { key: row.key }),
                  },
                  row.key === 'usage' && open?.key === 'usage' ? translate('storage.collapse') : translate(row.action),
                )
              : e('span'),
        );
      }),
    ),
    open?.key === 'usage' && data
      ? e(UsageDialog, {
          ...dialogProps,
          data,
          onRefresh: () => load(['usage']),
          onOpen: (key, focus) => setOpen({ key, focus }),
        })
      : null,
    e(
      'div',
      { className: 'dss-actions' },
      pill(translate('storage.recoveryTitle'), () => setOpen({ key: 'recovery' })),
    ),
    dialog,
  );
}
