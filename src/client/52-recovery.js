function RecoveryComparison({
  preview,
  record,
  headings = [translate('rec.localVersion'), translate('rec.remoteVersion')],
}) {
  const single =
    record?.reason === 'local-project-unavailable' &&
    preview.local.sha256 &&
    preview.local.sha256 === preview.remote.sha256;
  const panes = useRef([]),
    [active, setActive] = useState(-1),
    [ignoreWhitespace, setIgnoreWhitespace] = useState(true);
  const original = value => (value.missing ? '' : value.text || '');
  const textual = !preview.local.binary && !preview.remote.binary;
  const comparison = useMemo(
    () =>
      textual
        ? recoveryRows(original(preview.local), original(preview.remote), ignoreWhitespace)
        : { rows: [], limited: false },
    [preview, ignoreWhitespace],
  );
  const changes = comparison.rows.flatMap((row, i) => (row[4] ? [i] : []));
  const jump = direction => {
    if (!changes.length) return;
    const next =
      active < 0 ? (direction < 0 ? changes.length - 1 : 0) : (active + direction + changes.length) % changes.length;
    setActive(next);
    panes.current.forEach(pane => {
      if (pane) pane.scrollTop = changes[next] * 24;
    });
  };
  const scroll = side => event => {
    const other = panes.current[1 - side],
      own = event.currentTarget;
    if (!other) return;
    // Equal row heights and aligned blank rows make a line scroll exact.
    // Equality checks stop reciprocal scroll events without a timing lock.
    if (other.scrollTop !== own.scrollTop) other.scrollTop = own.scrollTop;
    if (other.scrollLeft !== own.scrollLeft) other.scrollLeft = own.scrollLeft;
  };
  const partial = preview.local.truncated || preview.remote.truncated || comparison.clipped;
  const longest = comparison.rows.reduce((max, row) => Math.max(max, row[0]?.length || 0, row[1]?.length || 0), 0);
  return e(
    'div',
    { className: 'dss-comparison' },
    e(
      'div',
      { className: 'dss-diff-tools' },
      e(
        'span',
        { role: 'status' },
        !textual
          ? translate('rec.noTextDiff')
          : comparison.limited
            ? translate('rec.largeByLine')
            : changes.length
              ? translate('rec.diffCount', { count: changes.length })
              : !!preview.local.missing !== !!preview.remote.missing
                ? translate('rec.oneSideMissing')
                : partial
                  ? translate('rec.loadedSame')
                  : original(preview.local) !== original(preview.remote)
                    ? translate('rec.whitespaceOnly')
                    : single
                      ? translate('rec.savedOriginals')
                      : translate('rec.same'),
      ),
      textual
        ? e(
            'label',
            { className: 'dss-check' },
            e('input', {
              type: 'checkbox',
              checked: ignoreWhitespace,
              onChange: ev => {
                setIgnoreWhitespace(ev.target.checked);
                setActive(-1);
              },
            }),
            translate('rec.ignoreWhitespace'),
          )
        : null,
      changes.length
        ? e(
            'div',
            { className: 'dss-diff-actions' },
            e('button', { type: 'button', className: 'dss-pill', onClick: () => jump(-1) }, translate('rec.prevDiff')),
            e('button', { type: 'button', className: 'dss-pill', onClick: () => jump(1) }, translate('rec.nextDiff')),
          )
        : null,
    ),
    comparison.limited ? e('div', { className: 'dss-tip', role: 'status' }, translate('rec.largeLineOnly')) : null,
    partial ? e('div', { className: 'dss-tip', role: 'status' }, translate('rec.previewTruncated')) : null,
    e(
      'div',
      {
        className: 'dss-diff-grid',
        'aria-label': single ? translate('rec.migratedOriginal') : translate('rec.scrollBoth'),
        style: single ? { gridTemplateColumns: 'minmax(0,1fr)' } : undefined,
      },
      (single ? [0] : [0, 1]).map(side => {
        const value = side ? preview.remote : preview.local;
        return e(
          'section',
          { key: side, className: 'dss-diff-side' },
          e(
            'div',
            { className: 'dss-diff-title' },
            single ? translate('rec.migratedConversation') : headings[side],
            value.missing ? translate('rec.versionNoFile') : '',
          ),
          e(
            'div',
            {
              className: 'dss-diff-pane',
              tabIndex: 0,
              'aria-label': side ? translate('rec.remoteOriginal') : translate('rec.localOriginal'),
              ref: node => {
                panes.current[side] = node;
              },
              onScroll: scroll(side),
            },
            !textual
              ? e(
                  'div',
                  { className: 'dss-guide' },
                  value.missing
                    ? translate('rec.versionMissing')
                    : value.binary
                      ? value.hint || translate('rec.noTextPreview')
                      : translate('rec.otherNoTextPreview'),
                )
              : e(
                  'div',
                  { className: 'dss-diff-lines', style: { minWidth: 'max(100%, ' + (longest + 14) + 'ch)' } },
                  comparison.rows.map((row, index) => {
                    const changed = row[4] && row[side] !== undefined;
                    return e(
                      'div',
                      {
                        key: index,
                        className:
                          'dss-diff-line' +
                          (changed ? (side ? ' dss-diff-add' : ' dss-diff-remove') : '') +
                          (changes[active] === index ? ' dss-diff-active' : ''),
                      },
                      e('span', { className: 'dss-diff-number', 'aria-hidden': true }, row[side + 2] ?? ''),
                      e(
                        'span',
                        { className: 'dss-diff-sign', 'aria-hidden': true },
                        changed ? (side ? '+' : '−') : ' ',
                      ),
                      row[side] ?? '',
                    );
                  }),
                ),
          ),
        );
      }),
    ),
  );
}

function RecoveryDialog({ record, preview, onClose, onMore, loading, headings, locked, page, children }) {
  const [raw, setRaw] = useState(false);
  const { name, location } = recoveryFileInfo(record);
  const project = preview.sessionImport?.sourceProject;
  const note = record.sessionConflict
    ? project
      ? translate('rec.project', { title: project.title })
      : null
    : location;
  const tools = e(
    'div',
    { className: 'dss-diff-actions' },
    pill(
      raw
        ? preview.local.presentation?.kind === 'conversation'
          ? translate('rec.conversationPreview')
          : translate('rec.backPreview')
        : translate('rec.rawRecord'),
      () => setRaw(value => !value),
    ),
    pill(page ? translate('rec.backSync') : translate('rec.close'), onClose, { disabled: locked }),
  );
  const comparison = raw
    ? e(RecoveryComparison, { preview, record, headings })
    : e(RecoveryReadableComparison, { preview, record, onMore, loading, headings });
  const footer = e('footer', { className: 'dss-diff-footer' }, children);
  if (page)
    return e(
      'section',
      { className: 'dss-recovery-dialog dss-conflict-comparison', 'aria-label': name },
      e(
        'header',
        { className: 'dss-page-heading dss-conflict-heading' },
        e('div', null, e('h1', null, name), note ? e('p', { className: 'dss-desc' }, note) : null),
        tools,
      ),
      comparison,
      footer,
    );
  return e(Modal, { title: name, note, onClose, comparison: true, tools }, comparison, footer);
}

function RecoveryItem({
  readOnly = false,
  page = false,
  record,
  busy,
  onRestored,
  initiallyOpen = false,
  onPreviewClosed,
  onPreviewFailed,
}) {
  const opener = useRef(null);
  const [preview, setPreview] = useState(null);
  const [workspaceId, setWorkspaceId] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const writing = useRef(false);
  const changed = useRef(false);
  const [saved, setSaved] = useState({});
  const [archived, setArchived] = useState(null);
  const [completed, setCompleted] = useState(false);
  const more = async side => {
    if (!preview || loading) return;
    const sides = side ? [side] : ['local', 'remote'].filter(key => preview[key].presentation?.hasMore);
    if (!sides.length) return;
    setLoading(true);
    try {
      const result = await API.recoveryPreview(
        record.id,
        Object.fromEntries(sides.map(key => [key, preview[key].presentation.nextOffset])),
      );
      if (!result.ok) throw new Error(result.error);
      const expanded = { ...preview };
      for (const key of sides) {
        if (result[key].sha256 !== preview[key].sha256) throw new Error(translate('rec.changedReopen'));
        const next = result[key].presentation;
        if (next?.kind !== 'conversation') throw new Error(translate('rec.cannotContinue'));
        expanded[key] = {
          ...result[key],
          presentation: { ...next, messages: [...preview[key].presentation.messages, ...next.messages] },
        };
      }
      setPreview(expanded);
    } catch (err) {
      setMessage(err.message || String(err));
    } finally {
      setLoading(false);
    }
  };
  const show = async () => {
    if (preview) {
      setPreview(null);
      return;
    }
    setLoading(true);
    setMessage('');
    try {
      const d = await API.recoveryPreview(record.id);
      if (!d.ok) throw new Error(d.error);
      const projects = d.sessionImport?.workspaces || [];
      const pending = Object.values(d.record?.imports || {}).find(attempt => attempt.status !== 'verified');
      const original = projects.find(project => project.id === d.sessionImport?.sourceProject?.id);
      setWorkspaceId(pending?.workspaceId || original?.id || (projects.length === 1 ? projects[0].id : ''));
      setArchived(null);
      setSaved({});
      setCompleted(Boolean(record.conflictComplete));
      changed.current = false;
      setPreview(d);
    } catch (err) {
      setMessage(err.message || String(err));
      onPreviewFailed?.(err.message || String(err));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    if (initiallyOpen) show();
  }, [initiallyOpen]);
  const restore = async side => {
    if (!preview || loading || busy) return;
    if (
      !window.confirm(
        translate('rec.restoreFile', {
          title: record.path,
          side: translate(side === 'remote' ? 'rec.sideCloud' : 'rec.sideLocalThen'),
        }),
      )
    )
      return;
    setLoading(true);
    try {
      const d = await API.recoveryRestore(record.id, side, preview.currentHash);
      if (!d.ok) throw new Error(d.error);
      setMessage(translate('rec.restored'));
      setPreview(null);
      onRestored();
    } catch (err) {
      setMessage(err.message || String(err));
      setPreview(null);
    } finally {
      setLoading(false);
    }
  };
  const currentVersions = preview?.branches?.currentVersions;
  const sourceProject = preview?.sessionImport?.sourceProject;
  const originalAvailable = preview?.sessionImport?.workspaces.some(ws => ws.id === sourceProject?.id);
  const hasCurrentVersion = Boolean(currentVersions?.local || currentVersions?.remote);
  const history = archived ?? record.category === 'history';
  const actionsFinished = completed || (record.sessionConflict && archived === true);
  const headings = record.conflictResolution
    ? ['local', 'remote'].map(side =>
        record.conflictResolution.kept === side ? translate('rec.keptVersion') : translate('rec.discardedVersion'),
      )
    : [translate('rec.localVersion'), translate('rec.remoteVersion')];
  const currentSide =
    currentVersions?.local === true && currentVersions.remote !== true
      ? 'local'
      : currentVersions?.remote === true && currentVersions.local !== true
        ? 'remote'
        : null;
  const keepCurrent = async () => {
    if (!currentSide || writing.current || completed) return;
    writing.current = true;
    setLoading(true);
    setMessage('');
    try {
      const data = await API.recoveryKeepCurrent(record, currentSide);
      if (!data.ok) throw new Error(data.error);
      setCompleted(true);
      setMessage(
        translate('rec.keptSide', {
          side: translate(currentSide === 'local' ? 'rec.localVersion' : 'rec.remoteVersion'),
        }),
      );
      changed.current = true;
      if (onPreviewClosed) onRestored?.();
    } catch (error) {
      setMessage(error.message || String(error));
    } finally {
      writing.current = false;
      setLoading(false);
    }
  };
  const sideView = (side, title) => {
    const value = preview[side];
    if (value.missing) return null;
    if (preview.canRestore)
      return pill(translate('rec.restoreTitle', { title }), () => restore(side), {
        disabled: busy || loading,
        kind: 'primary',
      });
    const attempt = preview.record?.imports?.[side] || record.imports?.[side];
    if (!preview.sessionImport?.available) return null;
    if (
      record.sessionConflict &&
      (!originalAvailable ||
        (attempt ? attempt.workspaceId !== sourceProject.id : !hasCurrentVersion || currentVersions[side]))
    )
      return null;
    const imported = saved[side] || attempt?.status === 'verified';
    if (record.conflictComplete || (imported && !completed)) return null;
    return pill(
      record.sessionConflict
        ? translate('rec.keepBoth')
        : translate('rec.saveAs', {
            title:
              title === translate('rec.migratedConversation')
                ? title
                : translate(side === 'remote' ? 'rec.cloudConversation' : 'rec.localConversation'),
          }),
      async () => {
        if (writing.current || imported || completed) return;
        writing.current = true;
        setLoading(true);
        setMessage('');
        try {
          const project = record.sessionConflict
            ? sourceProject
            : preview.sessionImport.workspaces.find(ws => ws.id === workspaceId);
          const d = await API.recoveryImport(
            record.id,
            side,
            record.versions[side].sha256,
            project.id,
            record.sessionConflict,
          );
          if (!d.ok) throw new Error(d.error);
          setSaved(previous => ({ ...previous, [side]: true }));
          setCompleted(Boolean(d.conflictComplete));
          const version = record.sessionConflict
            ? translate('rec.otherVersion')
            : title === translate('rec.migratedConversation')
              ? translate('rec.migratedVersion')
              : title;
          setMessage(
            record.sessionConflict
              ? translate('rec.keptInProject', {
                  project: d.projectTitle || project.title,
                  title: recoveryFileInfo(record).name,
                  restart: d.restartRequired ? translate('rec.restartHint') : '',
                })
              : translate('rec.savedToProject', {
                  title: recoveryFileInfo(record).name,
                  version,
                  project: d.projectTitle || project.title,
                  restart: d.restartRequired ? translate('rec.restartHint') : '',
                }),
          );
          changed.current = true;
          if (onPreviewClosed) onRestored?.();
        } catch (err) {
          setMessage(err.message || String(err));
        } finally {
          writing.current = false;
          setLoading(false);
        }
      },
      {
        disabled:
          busy ||
          loading ||
          imported ||
          completed ||
          (!record.sessionConflict &&
            (Boolean(attempt && attempt.workspaceId !== workspaceId) ||
              !preview.sessionImport.workspaces.some(ws => ws.id === workspaceId))),
        kind: record.sessionConflict ? undefined : 'primary',
      },
    );
  };
  const content = [
    e(
      'div',
      { className: 'dss-recovery-file' },
      e('div', { className: 'dss-h' }, recoveryFileInfo(record).name),
      recoveryFileInfo(record).location
        ? e('div', { className: 'dss-desc dss-recovery-path' }, recoveryFileInfo(record).location)
        : null,
      e(
        'div',
        { className: 'dss-desc' },
        new Date(record.createdAt).toLocaleString() +
          ' · ' +
          (record.reason === 'local-project-unavailable'
            ? record.relocation?.archivedSource &&
              Object.values(record.imports || {}).every(attempt => attempt.status === 'verified')
              ? translate('rec.migratedOriginals')
              : translate('rec.preMigrationOriginals')
            : record.kind === 'restore-backup'
              ? translate('rec.preRestoreBackup')
              : record.kind === 'settings-version-reset'
                ? translate('rec.preVersionReset', { version: record.otherVersion })
                : record.sessionConflict
                  ? translate('rec.conflictTitle')
                  : record.kind === 'scope-backup'
                    ? translate('rec.preSyncBackup')
                    : record.kind === 'data-repair'
                      ? record.status === 'repaired'
                        ? translate('rec.repairedBackup')
                        : translate('rec.repairPreview')
                      : record.status !== 'merged'
                        ? translate('rec.mergeIncomplete')
                        : record.kept === 'local'
                          ? translate('rec.keptLocal')
                          : record.kept === 'remote'
                            ? translate('rec.adoptedRemote')
                            : translate('rec.merged')),
      ),
    ),
    e(
      'button',
      {
        ref: opener,
        type: 'button',
        className: 'dss-pill',
        'aria-expanded': !!preview,
        disabled: loading || (!preview && busy),
        onClick: show,
      },
      loading ? translate('rec.reading') : preview ? translate('rec.closeContent') : translate('rec.viewContent'),
    ),
  ];
  const localAction =
    preview &&
    sideView(
      'local',
      record.reason === 'local-project-unavailable'
        ? translate('rec.migratedConversation')
        : translate('rec.localVersion'),
    );
  const remoteAction =
    preview && !(preview.local.sha256 && preview.local.sha256 === preview.remote.sha256)
      ? sideView('remote', translate('rec.remoteVersion'))
      : null;
  const keepAction =
    record.sessionConflict &&
    currentSide &&
    !actionsFinished &&
    !record.conflictComplete &&
    !Object.keys(preview?.record?.imports || record.imports || {}).length
      ? pill(
          translate(currentSide === 'local' ? 'rec.keepLocalOnly' : 'rec.keepRemoteOnly', {
            side: translate(currentSide === 'local' ? 'rec.localVersion' : 'rec.remoteVersion'),
          }),
          keepCurrent,
          { disabled: busy || loading },
        )
      : null;
  const sideActions =
    page && record.sessionConflict
      ? [localAction, remoteAction].map((action, index) => {
          const side = index === 0 ? 'local' : 'remote';
          return e(
            'div',
            { key: side, className: 'dss-conflict-action-side', 'data-side': side },
            currentSide === side && keepAction ? keepAction : action,
          );
        })
      : [localAction, remoteAction, keepAction];
  const archiveAvailable =
    !record.conflictComplete &&
    !record.sessionConflict &&
    (record.canArchive || ['merged', 'applied', 'repaired', 'restored'].includes(record.status)) &&
    !Object.entries(preview?.record?.imports || record.imports || {}).some(
      ([side, attempt]) => attempt.status !== 'verified' && !saved[side],
    );
  const importHint = !preview?.sessionImport?.available
    ? preview?.sessionImport?.hint
    : !originalAvailable
      ? translate('rec.localUnavailable')
      : !hasCurrentVersion
        ? translate('rec.ambiguous')
        : '';
  const comparison = preview
    ? e(
        RecoveryDialog,
        {
          record,
          preview,
          page,
          onMore: more,
          loading,
          headings,
          locked: writing.current,
          onClose: () => {
            if (writing.current) return;
            setPreview(null);
            if (changed.current && !onPreviewClosed) onRestored?.();
            onPreviewClosed?.();
            opener.current?.focus();
          },
        },
        e(
          'div',
          {
            className: 'dss-recovery-actions' + (record.sessionConflict ? ' dss-conflict-actions' : ''),
            hidden: readOnly || record.conflictComplete,
            inert: actionsFinished || undefined,
            'aria-hidden': actionsFinished || undefined,
          },
          !preview.canRestore
            ? null
            : e(
                'div',
                { className: 'dss-tip' },
                translate('rec.currentFile', {
                  status:
                    preview.currentHash === null
                      ? translate('rec.currentMissing')
                      : preview.currentHash === preview.local?.sha256
                        ? translate('rec.sameAsLocal')
                        : preview.currentHash === preview.remote?.sha256
                          ? translate('rec.sameAsRemote')
                          : translate('rec.changedLater'),
                }),
              ),
          !record.sessionConflict && !preview.canRestore && (localAction || remoteAction)
            ? e(
                'label',
                { className: 'dss-recovery-project' },
                translate('rec.saveToProject'),
                e(
                  'select',
                  {
                    className: 'dss-select',
                    value: workspaceId,
                    disabled: busy || loading,
                    onChange: ev => setWorkspaceId(ev.target.value),
                  },
                  e('option', { value: '' }, translate('rec.chooseProject')),
                  preview.sessionImport.workspaces.map(ws =>
                    e('option', { key: ws.id, value: ws.id }, translate('rec.projectOption', { title: ws.title })),
                  ),
                ),
              )
            : null,
          ...sideActions,
          archiveAvailable
            ? e(
                'button',
                {
                  type: 'button',
                  className: 'dss-pill dss-recovery-archive',
                  disabled: busy || loading,
                  onClick: async () => {
                    if (writing.current || completed) return;
                    writing.current = true;
                    setLoading(true);
                    setMessage('');
                    try {
                      const d = await API.recoveryArchive(record, !history);
                      if (!d.ok) throw new Error(d.error);
                      setArchived(!history);
                      setMessage(d.hint);
                      changed.current = true;
                      if (onPreviewClosed) onRestored?.();
                    } catch (err) {
                      setMessage(err.message || String(err));
                    } finally {
                      writing.current = false;
                      setLoading(false);
                    }
                  },
                },
                history ? translate('rec.viewLater') : translate('rec.archive'),
              )
            : null,
        ),
        message
          ? e(
              'div',
              {
                className: 'dss-recovery-feedback' + (actionsFinished ? ' dss-recovery-complete' : ''),
                role: 'status',
              },
              message,
            )
          : null,
        !readOnly &&
          importHint &&
          record.sessionConflict &&
          !record.conflictComplete &&
          !actionsFinished &&
          !message &&
          !localAction &&
          !remoteAction
          ? e('div', { className: 'dss-recovery-feedback', role: 'status' }, importHint)
          : null,
      )
    : null;
  if (page && !comparison)
    return e(
      'section',
      null,
      e(
        'header',
        { className: 'dss-page-heading dss-conflict-heading' },
        e('h1', null, recoveryFileInfo(record).name),
        pill(translate('rec.backSync'), onPreviewClosed),
      ),
      message
        ? e('p', { role: 'alert', className: 'dss-err' }, message, ' ', pill(translate('rec.reload'), show))
        : e('p', { role: 'status' }, translate('rec.reading')),
    );
  if (onPreviewClosed) return comparison || (loading ? e('p', { role: 'status' }, translate('rec.reading')) : null);
  return e(
    'article',
    { className: 'dss-recovery-item' },
    ...content,
    comparison,
    message ? e('div', { className: 'dss-desc', role: 'status' }, message) : null,
  );
}
