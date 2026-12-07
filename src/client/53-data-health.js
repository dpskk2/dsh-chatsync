function DataHealth({ busy, initialIssueKey, expanded = false, onVerified, onGrouping, grouping = false }) {
  const [scan, setScan] = useState(null),
    [preview, setPreview] = useState(null);
  const previewRef = useRef(null);
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState('');
  const [repairRemote, setRepairRemote] = useState('');
  const [repairWorkspace, setRepairWorkspace] = useState('');
  const perform = async operation => {
    if (busy || pending) return;
    setPending(true);
    setMessage('');
    try {
      const d = await operation();
      if (!d.ok) throw new Error(d.error);
      return d;
    } catch (err) {
      setMessage(err.message || String(err));
    } finally {
      setPending(false);
    }
  };
  const inspect = async () => {
    const d = await perform(API.dataHealth);
    if (d) {
      setScan(d);
      setPreview(null);
    }
  };
  const show = async body => {
    const d = await perform(() => API.dataRepair('preview', body));
    if (d) setPreview(d);
  };
  useEffect(() => {
    if (preview) {
      if (preview.relocation) setRepairWorkspace(preview.suggestedWorkspaceId || '');
      previewRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      previewRef.current?.focus?.({ preventScroll: true });
    }
  }, [preview]);
  useEffect(() => {
    if (!expanded) return;
    let alive = true;
    setPending(true);
    (async () => {
      const d = await API.dataHealth();
      if (!d.ok) throw new Error(d.error);
      if (!alive) return;
      setScan(d);
      if (d.queued) {
        setMessage(translate('health.confirmedExists'));
        return;
      }
      if (initialIssueKey && d.issues.some(issue => issue.key === initialIssueKey)) {
        const p = await API.dataRepair('preview', { key: initialIssueKey });
        if (!p.ok) throw new Error(p.error);
        if (alive) setPreview(p);
      }
    })()
      .catch(err => {
        if (alive) setMessage(err.message || String(err));
      })
      .finally(() => {
        if (alive) setPending(false);
      });
    return () => {
      alive = false;
    };
  }, [expanded, initialIssueKey]);
  const items = grouping ? scan?.ungroupedSessions || [] : scan?.issues || [];
  return e(
    'section',
    { className: 'dss-sec', 'aria-label': translate(grouping ? 'health.ariaGrouping' : 'health.ariaCheck') },
    grouping && scan && !items.length
      ? null
      : e('p', { className: 'dss-desc' }, translate(grouping ? 'health.groupingHint' : 'health.checkHint')),
    scan?.verificationPending
      ? e(
          'div',
          { className: 'dss-guide', role: 'region', 'aria-label': translate('health.verifyAria') },
          e('h2', { className: 'dss-section-title' }, translate('health.verifyTitle')),
          e(
            'ol',
            null,
            e('li', null, translate('health.verifyStep1')),
            e('li', null, translate('health.verifyStep2')),
            e('li', null, translate('health.verifyStep3')),
          ),
          e('p', { className: 'dss-desc' }, translate('health.verifyFallback')),
          e(
            'button',
            {
              type: 'button',
              className: 'dss-pill dss-primary',
              disabled: busy || pending,
              onClick: async () => {
                const d = await perform(() => API.dataRepair('verify'));
                if (d) {
                  setMessage(d.hint);
                  setScan({ ...scan, verificationPending: false });
                  onVerified?.();
                }
              },
            },
            translate('health.allowSync'),
          ),
        )
      : null,
    e(
      'button',
      { type: 'button', className: 'dss-pill', disabled: busy || pending, onClick: inspect },
      pending ? translate('health.checking') : scan ? translate('health.recheck') : translate('health.check'),
    ),
    scan
      ? e(
          'div',
          { className: 'dss-stack' },
          e(
            'p',
            { className: 'dss-desc', role: 'status' },
            grouping
              ? items.length
                ? translate('health.ungroupedCount', { count: items.length })
                : translate('health.noUngrouped')
              : scan.issues.length
                ? translate('health.issueCount', { count: scan.issues.length })
                : translate('health.noIssues'),
          ),
          grouping && (scan.ordinaryUngroupedSessions?.length || scan.archivedUngroupedSessions?.length)
            ? e(
                'div',
                { className: 'dss-stack' },
                e('p', { className: 'dss-desc' }, translate('health.normalNote')),
                [
                  [translate('health.normalUngrouped'), scan.ordinaryUngroupedSessions],
                  [translate('health.archivedUngrouped'), scan.archivedUngroupedSessions],
                ].map(([label, sessions]) =>
                  sessions?.length
                    ? e(
                        'details',
                        { key: label, className: 'dss-utility-card' },
                        e('summary', null, label + '（' + sessions.length + '）'),
                        e(
                          'ul',
                          null,
                          sessions.map(session => e('li', { key: session.sessionId }, session.title)),
                        ),
                      )
                    : null,
                ),
              )
            : null,
          !grouping && scan.ungroupedSessions?.length
            ? e(
                'button',
                {
                  type: 'button',
                  className: 'dss-pill',
                  onClick: onGrouping || (() => openRepairPage({ mode: 'grouping' })),
                },
                translate('health.processUngrouped', { count: scan.ungroupedSessions.length }),
              )
            : null,
          e(
            'div',
            { className: 'dss-issue-list' },
            items.map(issue =>
              e(
                'article',
                { key: issue.key, className: 'dss-sec' },
                e('div', { className: 'dss-h' }, issue.title || issue.message),
                grouping
                  ? e('p', { className: 'dss-desc' }, translate('health.originalCwd', { path: issue.cwd }))
                  : null,
                !grouping && issue.title ? e('p', { className: 'dss-desc' }, issue.message) : null,
                e(
                  'details',
                  null,
                  e('summary', null, translate('health.viewRecord')),
                  e('code', null, issue.file || issue.sessionId),
                ),
                issue.kind === 'relocate'
                  ? e('p', { className: 'dss-desc' }, translate('health.unavailableCwd', { path: issue.cwd }))
                  : null,
                issue.kind !== 'missing' || issue.file
                  ? e(
                      'button',
                      {
                        type: 'button',
                        className: 'dss-pill',
                        disabled: busy || pending,
                        onClick: () => show({ key: issue.key, ...(grouping ? { relocate: true } : {}) }),
                      },
                      grouping ? translate('health.viewPlan') : issue.action,
                    )
                  : e('p', null, issue.action),
                !grouping && issue.kind === 'membership' && !issue.archived
                  ? e(
                      'button',
                      {
                        type: 'button',
                        className: 'dss-pill',
                        disabled: busy || pending,
                        onClick: () => show({ key: issue.key, relocate: true }),
                      },
                      translate('health.continueOther'),
                    )
                  : null,
              ),
            ),
          ),
          !grouping && scan.repairBackups?.length
            ? e(
                'details',
                { className: 'dss-utility-card' },
                e('summary', null, translate('health.undoRepair')),
                e('p', { className: 'dss-desc' }, translate('health.undoHint')),
                scan.repairBackups.map(backup =>
                  e(
                    'div',
                    { key: backup.id, className: 'dss-backup-row' },
                    e(
                      'span',
                      { className: 'dss-desc' },
                      new Date(backup.createdAt).toLocaleString() + ' · ' + backup.file,
                    ),
                    e(
                      'button',
                      {
                        type: 'button',
                        className: 'dss-pill',
                        disabled: busy || pending,
                        onClick: () => show({ backupId: backup.id }),
                      },
                      translate('health.viewUndo'),
                    ),
                  ),
                ),
              )
            : null,
        )
      : null,
    preview
      ? e(
          'div',
          {
            className: 'dss-guide',
            ref: previewRef,
            tabIndex: -1,
            role: 'region',
            'aria-label': translate('health.previewAria'),
          },
          e('h2', { className: 'dss-section-title' }, translate('health.plan')),
          e('p', null, preview.warning),
          preview.issue?.cwd
            ? e(
                'p',
                { className: 'dss-desc' },
                preview.relocation
                  ? translate('health.originalDir', { path: preview.issue.cwd }) +
                      (preview.suggestedPath ? translate('health.matchedProject', { path: preview.suggestedPath }) : '')
                  : translate('health.currentRegistered', {
                      path: (preview.issue.currentProjects || [])
                        .map(ws => ws.title)
                        .join(translate('detail.listSeparator')),
                    }) + translate('health.suggestedPath', { path: preview.issue.cwd }),
              )
            : null,
          preview.relocation
            ? e(
                'label',
                { className: 'dss-field' },
                translate('health.chooseProject'),
                e(
                  'select',
                  {
                    className: 'dss-input',
                    value: repairWorkspace,
                    onChange: ev => setRepairWorkspace(ev.target.value),
                  },
                  e('option', { value: '' }, translate('health.chooseLocal')),
                  (preview.workspaces || []).map(ws => e('option', { key: ws.id, value: ws.id }, ws.title)),
                ),
                e(
                  'button',
                  {
                    type: 'button',
                    className: 'dss-pill dss-primary',
                    disabled: busy || pending || !repairWorkspace,
                    onClick: async () => {
                      if (!window.confirm(preview.warning)) return;
                      const d = await perform(() =>
                        API.dataRepair('import', {
                          recoveryId: preview.recoveryId,
                          expectedHash: preview.expectedHash,
                          workspaceId: repairWorkspace,
                          archiveSource: true,
                        }),
                      );
                      if (d) {
                        setMessage(d.hint);
                        setPreview(null);
                        const fresh = await API.dataHealth();
                        if (fresh.ok) setScan(fresh);
                      }
                    },
                  },
                  translate('health.continueInProject'),
                ),
              )
            : null,
          preview.issue?.kind === 'config' && !preview.planId
            ? e(
                'label',
                { className: 'dss-field' },
                translate('health.rebuildManual'),
                e('input', {
                  className: 'dss-input',
                  value: repairRemote,
                  placeholder: translate('health.privateAddress'),
                  onChange: ev => setRepairRemote(ev.target.value),
                }),
                e(
                  'button',
                  {
                    type: 'button',
                    className: 'dss-pill',
                    disabled: busy || pending,
                    onClick: () => show({ key: preview.issue.key, replacementConfig: { remote: repairRemote } }),
                  },
                  translate('health.previewManual'),
                ),
              )
            : null,
          (preview.candidates || []).map(candidate =>
            e(
              'button',
              {
                type: 'button',
                className: 'dss-pill',
                key: candidate.hash,
                disabled: busy || pending,
                onClick: () => show({ key: preview.issue.key, candidateHash: candidate.hash }),
              },
              candidate.source +
                (candidate.records != null ? translate('health.records', { count: candidate.records }) : ''),
            ),
          ),
          (preview.choices || []).map(file =>
            e(
              'button',
              {
                type: 'button',
                className: 'dss-pill',
                key: file,
                disabled: busy || pending,
                onClick: () => show({ key: preview.issue.key, selectedFile: file }),
              },
              translate('health.keepFile', { file }),
            ),
          ),
          (preview.files || []).map(file => e('p', { key: file.file }, file.file)),
          preview.planId
            ? e(
                'button',
                {
                  type: 'button',
                  className: 'dss-pill dss-primary',
                  disabled: busy || pending,
                  onClick: async () => {
                    if (!window.confirm(translate('health.arrangeConfirm', { warning: preview.warning }))) return;
                    const d = await perform(() => API.dataRepair('queue', { planId: preview.planId }));
                    if (d) {
                      setMessage(d.hint);
                      setPreview(null);
                      setScan({ ...scan, queued: (scan?.queued || 0) + 1 });
                    }
                  },
                },
                translate('health.confirmArrange'),
              )
            : !preview.relocation && !(preview.candidates?.length || preview.choices?.length)
              ? e('p', null, translate('health.noBackups'))
              : null,
        )
      : null,
    scan?.queued > 0
      ? e(
          'div',
          { className: 'dss-actions' },
          e('p', { style: { flexBasis: '100%' } }, translate('health.arranged')),
          e(
            'button',
            {
              type: 'button',
              className: 'dss-pill',
              disabled: busy || pending,
              onClick: async () => {
                const d = await perform(() => API.dataRepair('cancel'));
                if (d) {
                  setMessage(d.hint);
                  setScan({ ...scan, queued: 0 });
                }
              },
            },
            translate('health.cancelArrange'),
          ),
          // Closing and reopening the app exists only on Windows Desktop. Everywhere else
          // the queued repair runs by itself once the person quits DSH.
          scan.closeAndRepair
            ? e(
                'button',
                {
                  type: 'button',
                  className: 'dss-pill dss-primary',
                  disabled: busy || pending,
                  onClick: async () => {
                    if (!window.confirm(translate('health.closeAndRepairConfirm'))) return;
                    const d = await perform(() => API.dataRepair('restart'));
                    if (d) setMessage(d.hint);
                  },
                },
                translate('health.closeAndRepair'),
              )
            : null,
        )
      : null,
    message ? e('p', { role: 'status' }, message) : null,
  );
}

function GroupingRepairOverlay() {
  const [notice, setNotice] = useState(null),
    [error, setError] = useState('');
  const seen = useRef({ candidate: '', dismissed: '' });
  useEffect(() => {
    let alive = true,
      checking = false;
    const check = async () => {
      if (checking) return;
      checking = true;
      try {
        const d = await API.grouping();
        if (!alive || !d.ok) return;
        if (!d.count) {
          seen.current = { candidate: '', dismissed: '' };
          setNotice(null);
          return;
        }
        const stable = seen.current.candidate === d.signature;
        seen.current.candidate = d.signature;
        if (!d.enabled || d.busy || !stable || seen.current.dismissed === d.signature) return;
        // Defer while another native dialog is open, preserving its input.
        if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return;
        setNotice(d);
      } catch {
        /* Retry the local diagnosis on the next poll. */
      } finally {
        checking = false;
      }
    };
    check();
    const timer = setInterval(check, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  const dismiss = () => {
    seen.current.dismissed = notice.signature;
    setNotice(null);
  };
  if (!notice) return null;
  return e(
    'section',
    {
      className: 'dss-update dss-update-popup dss-grouping-notice',
      'aria-label': translate('health.ungroupedAria'),
    },
    e('h2', { role: 'status' }, translate('health.foundUngrouped', { count: notice.count })),
    error ? e('p', { className: 'dss-err', role: 'alert' }, error) : null,
    e(
      'div',
      { className: 'dss-diff-actions' },
      e(
        'button',
        {
          type: 'button',
          className: 'dss-pill',
          onClick: () => {
            try {
              openRepairPage({ mode: 'grouping' });
              dismiss();
            } catch (err) {
              setError(err.message);
            }
          },
        },
        translate('health.goProcess'),
      ),
      e('button', { type: 'button', className: 'dss-pill', onClick: dismiss }, translate('health.later')),
    ),
  );
}

function SessionForkNotice({ count, onSelect }) {
  const [open, setOpen] = useState(true);
  const [view, setView] = useState(null);
  const request = useRef(0);
  const previousCount = useRef(0);
  const load = async () => {
    const id = ++request.current;
    setView({ loading: true });
    try {
      const data = await API.recovery();
      if (!data.ok) throw new Error(data.error);
      const ids = new Set(data.pendingSessionForks?.map(fork => fork.id));
      const rows = data.records.filter(record => ids.has(record.id));
      if (id === request.current) setView({ rows });
    } catch (err) {
      if (id === request.current) setView({ error: err.message || String(err) });
    }
  };
  useEffect(() => {
    if (count > previousCount.current) setOpen(true);
    previousCount.current = count || 0;
  }, [count]);
  useEffect(() => {
    if (open && count) load();
    else setView(null);
    return () => {
      request.current++;
    };
  }, [count, open]);
  if (!count) return null;
  return e(
    'details',
    {
      className: 'dss-conflict-notice',
      'aria-label': translate('health.conflictAria'),
      open,
      onToggle: event => setOpen(event.currentTarget.open),
    },
    e('summary', null, e('span', { role: 'status' }, translate('health.conflictPending', { count }))),
    view?.loading ? e('p', { role: 'status' }, translate('health.reading')) : null,
    view?.error
      ? e('div', { className: 'dss-err', role: 'alert' }, view.error, pill(translate('health.reload'), load))
      : null,
    view?.rows?.length === 0 ? e('p', { role: 'status' }, translate('health.noConflicts')) : null,
    view?.rows?.length
      ? e(
          'div',
          { className: 'dss-recovery-list' },
          view.rows.map(record =>
            e(
              'div',
              { key: record.id, className: 'dss-recovery-item' },
              e('span', { className: 'dss-recovery-file' }, recoveryFileInfo(record).name),
              e(
                'button',
                {
                  type: 'button',
                  className: 'dss-pill',
                  'aria-label': translate('health.viewConflictAria', { name: recoveryFileInfo(record).name }),
                  onClick: () => onSelect({ ...record, sessionConflict: true }),
                },
                translate('health.viewConflict'),
              ),
            ),
          ),
        )
      : null,
  );
}

function RecoveryCenter({ busy, lastSyncAt, revision, onChanged, embedded = false }) {
  const [records, setRecords] = useState(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(embedded);

  const load = () =>
    API.recovery()
      .then(d => {
        if (!d.ok) throw new Error(d.error);
        setRecords(
          d.records.filter(
            record =>
              !isSyncBackup(record) &&
              (!record.sessionConflict || (record.category === 'history' && !record.conflictComplete)),
          ),
        );
        setError('');
      })
      .catch(err => setError(err.message || String(err)));
  useEffect(() => {
    load();
  }, [lastSyncAt, revision]);
  if (records?.length === 0 && !error)
    return embedded ? e('p', { role: 'status' }, translate('health.noRecovery')) : null;
  const newest = (a, b) => (b.createdAt || 0) - (a.createdAt || 0);
  const history = (records?.filter(record => record.category === 'history') || []).sort(newest);
  const attention = (records?.filter(record => record.category !== 'history') || []).sort(newest);
  const status =
    records === null
      ? translate('health.reading')
      : translate('health.recordsSummary', {
          count: records.length,
          attention: attention.length,
          history: history.length,
        });
  const list = (title, rows) =>
    rows.length
      ? [
          e('h3', { key: title, className: 'dss-subtitle' }, title + '（' + rows.length + '）'),
          e(
            'div',
            { key: title + '-list', className: 'dss-recovery-list' },
            rows.map(record =>
              e(RecoveryItem, {
                key: record.id,
                record,
                busy,
                onRestored: () => {
                  load();
                  onChanged?.();
                },
              }),
            ),
          ),
        ]
      : [];
  return e(
    'div',
    { className: 'dss-stack' },
    embedded ? null : e('h2', { className: 'dss-section-title' }, translate('health.recoveryTitle')),
    error
      ? e(
          'div',
          { className: 'dss-err', role: 'alert' },
          error,
          e('button', { type: 'button', className: 'dss-pill', onClick: load }, translate('health.reload')),
        )
      : e(
          'div',
          { className: 'dss-storage-head' },
          e('span', { className: 'dss-desc', role: 'status' }, status),
          records?.length && !embedded
            ? e(
                'button',
                { type: 'button', className: 'dss-link', 'aria-expanded': open, onClick: () => setOpen(!open) },
                open ? translate('health.collapse') : translate('health.view'),
              )
            : null,
        ),
    open
      ? e('div', null, ...list(translate('health.attention'), attention), ...list(translate('health.history'), history))
      : null,
  );
}
