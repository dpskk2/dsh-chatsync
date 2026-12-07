function TransferReview({ review, busy, collapsed, onExpand, onConfirm, onDismiss }) {
  if (!review) return null;
  const alternatives = review.alternatives || [];
  const missingFiles = alternatives.some(choice => choice.action === 'restore');
  if (missingFiles && collapsed)
    return e(
      'div',
      { className: 'dss-storage-head' },
      e('span', { role: 'status' }, translate('review.missingPending')),
      pill(translate('review.handleMissing'), onExpand),
    );
  return e(
    'div',
    {
      className: 'dss-review',
      role: 'region',
      'aria-label': missingFiles ? translate('review.missingAria') : translate('review.previewAria'),
    },
    missingFiles ? e('h3', null, translate('review.missingTitle')) : null,
    e('p', { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } }, review.summary),
    e(
      'div',
      { className: 'dss-actions' },
      ...alternatives.map(choice =>
        e(
          'button',
          {
            key: choice.id,
            type: 'button',
            className: choice.action === 'restore' ? 'dss-pill dss-primary' : 'dss-pill',
            disabled: Boolean(busy),
            onClick: () => onConfirm(choice.id),
          },
          choice.label,
        ),
      ),
      e(
        'button',
        {
          type: 'button',
          className: missingFiles ? 'dss-pill dss-danger' : 'dss-pill dss-primary',
          disabled: Boolean(busy),
          onClick: () => onConfirm(review.id),
        },
        busy && !missingFiles ? translate('review.continuing') : review.confirmLabel || translate('review.confirm'),
      ),
      missingFiles && typeof onDismiss === 'function'
        ? e(
            'button',
            { type: 'button', className: 'dss-pill dss-review-dismiss', disabled: Boolean(busy), onClick: onDismiss },
            translate('review.notNow'),
          )
        : null,
    ),
    missingFiles && review.sampleFiles?.length
      ? e(
          'details',
          null,
          e(
            'summary',
            null,
            review.counts.deleted > review.sampleFiles.length
              ? translate('review.viewSome')
              : translate('review.viewFiles'),
          ),
          e(
            'ul',
            null,
            review.sampleFiles.map(file => e('li', { key: file }, file)),
          ),
        )
      : null,
  );
}
// Startup has a small snapshot route: do not rescan all sessions to draw a bar.
function useStartupState() {
  const [snapshot, setSnapshot] = useState(null);
  const [connectionError, setConnectionError] = useState('');
  const pending = useRef(null);
  const refresh = useCallback(() => {
    if (pending.current) return pending.current;
    pending.current = API.startupState()
      .then(d => {
        if (!d?.ok) throw new Error(d?.error || translate('error.readStatus'));
        setSnapshot(d);
        setConnectionError('');
      })
      .catch(err => setConnectionError(err.message || translate('error.statusConnection')))
      .finally(() => {
        pending.current = null;
      });
    return pending.current;
  }, []);
  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 1000);
    return () => clearInterval(timer);
  }, [refresh]);
  return { snapshot, refresh, connectionError };
}
function StartupProgress({ progress, phase }) {
  const p = progress || {};
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const waiting = p.stage === 'wait-lock';
  const transferring = ['fetch', 'pull', 'push'].includes(p.stage);
  const t = transferring ? p.transfer : null;
  const title =
    phase === 'cancelling'
      ? translate('sup.stopping')
      : phase === 'restarting'
        ? translate('sup.restarting')
        : waiting
          ? translate('sup.otherSide')
          : t?.op === 'push'
            ? translate('sup.uploading')
            : t
              ? translate('sup.downloading')
              : p.stage === 'verify'
                ? translate('sup.connecting')
                : transferring
                  ? translate('sup.fetching')
                  : translate('sup.checking');
  const quiet = now - (t?.at || p.at || p.startedAt || now) > 20000;
  return e(
    'div',
    { className: 'dss-startup-panel' },
    e('strong', { role: 'status' }, title),
    t ? e(TransferLine, { t }) : null,
    t?.pct == null
      ? e('div', {
          className: 'dss-bar-pending',
          role: 'progressbar',
          'aria-label': title,
          'aria-valuetext': translate('sup.indeterminate'),
        })
      : null,
    !t || t.pct === 100
      ? e(
          'div',
          { className: 'dss-startup-meta' },
          waiting
            ? translate('sup.waitingOther')
            : t?.pct === 100
              ? translate('sup.verifying')
              : p.label || translate('sup.checkingShort'),
        )
      : null,
    quiet ? e('div', { className: 'dss-startup-meta', role: 'status' }, translate('sup.quiet')) : null,
    p.startedAt
      ? e(
          'div',
          { className: 'dss-startup-meta' },
          e(ElapsedText, { startedAt: p.startedAt, prefix: translate('sup.elapsedPrefix') }),
        )
      : null,
  );
}
function SyncIssues({ issues, detail }) {
  const [copied, setCopied] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  if (!issues?.length) return null;
  const copy = async issue => {
    try {
      await navigator.clipboard.writeText(issue.location || issue.file);
      setCopied(issue.location || issue.file);
      setCopyFailed(false);
    } catch {
      setCopied('');
      setCopyFailed(true);
    }
  };
  return e(
    'div',
    { className: 'dss-startup-panel dss-issues', role: 'region', 'aria-label': translate('issue.aria') },
    e('strong', null, translate('issue.title', { count: issues.length })),
    ...issues.map((issue, index) =>
      e(
        'div',
        { className: 'dss-issue', key: index },
        e('b', null, (issue.scope || translate('issue.scope')) + (issue.category ? ' · ' + issue.category : '')),
        e('div', null, issue.reason),
        issue.file
          ? e(
              'code',
              null,
              issue.file +
                (issue.lines?.length
                  ? translate('issue.line', { lines: issue.lines.join(translate('detail.listSeparator')) })
                  : ''),
            )
          : null,
        e('div', { className: 'dss-startup-meta' }, issue.action),
        issue.detail?.length
          ? e(
              'details',
              null,
              e('summary', null, translate('issue.gitRaw') + (issue.code ? ' · ' + issue.code : '')),
              e(
                'code',
                { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
                issue.detail.join(String.fromCharCode(10)),
              ),
            )
          : null,
        issue.location
          ? e(
              'details',
              null,
              e('summary', null, translate('issue.location')),
              e('code', null, issue.location),
              e(
                'button',
                { type: 'button', className: 'dss-pill', onClick: () => copy(issue) },
                copied === (issue.location || issue.file) ? translate('issue.copied') : translate('issue.copy'),
              ),
            )
          : null,
      ),
    ),
    copyFailed ? e('div', { role: 'status' }, translate('issue.copyFailed')) : null,
    detail
      ? e(
          'details',
          { 'data-sync-technical': true },
          e('summary', null, translate('issue.technical')),
          e(
            'pre',
            { style: { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '12px' } },
            lastDetailText(detail),
          ),
        )
      : null,
  );
}
const sendBlockListeners = new Set();
function showSendBlock(state) {
  for (const update of sendBlockListeners) update({ ...state, ready: false });
}
function installSendProtection(conversation) {
  if (typeof conversation?.sendSession !== 'function') return () => {};
  const original = conversation.sendSession;
  async function guardedSend(session, ...args) {
    let state;
    try {
      state = await API.maySend(session.sessionId);
    } catch (error) {
      state = { allowed: false, message: error.message + translate('send.failSuffix') };
    }
    if (state.ok !== true || !state.allowed) {
      showSendBlock({
        sessionId: session.sessionId,
        message: state.message || translate('send.pending'),
      });
      return { kind: 'error', text: state.message || translate('send.retry') };
    }
    const outcome = await original.call(this, session, ...args);
    // The host repeats the check at admission, so a concurrent import cannot
    // slip between preflight and prompt. A rejection restores the same draft.
    if (outcome?.kind === 'error') {
      try {
        const latest = await API.maySend(session.sessionId);
        if (!latest.allowed) showSendBlock({ ...latest, sessionId: session.sessionId });
      } catch {}
    }
    return outcome;
  }
  conversation.sendSession = guardedSend;
  return () => {
    if (conversation.sendSession === guardedSend) conversation.sendSession = original;
  };
}
function StartupSyncOverlay() {
  const { snapshot, refresh, connectionError } = useStartupState();
  const [attempt, setAttempt] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [actionPending, setActionPending] = useState(false);
  const s = snapshot?.startup;
  useEffect(() => {
    sendBlockListeners.add(setAttempt);
    return () => sendBlockListeners.delete(setAttempt);
  }, []);
  useEffect(() => {
    if (!attempt?.sessionId) return;
    let alive = true;
    const check = () =>
      API.maySend(attempt.sessionId)
        .then(state => {
          if (alive)
            setAttempt(previous =>
              previous && previous.sessionId === attempt.sessionId
                ? { ...previous, ready: state.ok === true && state.allowed === true }
                : previous,
            );
        })
        .catch(() => {});
    check();
    const timer = setInterval(check, 1000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [attempt?.sessionId]);
  if (!attempt)
    return e(UpdateNotice, {
      startup: true,
      busy: !snapshot || Boolean(connectionError) || snapshot.progress?.running === true || s?.phase === 'running',
    });
  const retry = async () => {
    setActionPending(true);
    try {
      const result = await API.startup('retry');
      setFeedback(result.error || '');
      await refresh();
    } catch (error) {
      setFeedback(error.message);
    } finally {
      setActionPending(false);
    }
  };
  return e(
    Modal,
    {
      label: translate('send.label'),
      title: attempt.ready ? translate('send.doneTitle') : translate('send.blockedTitle'),
      onClose: () => setAttempt(null),
    },
    dialogBody(
      e('p', { role: 'status' }, attempt.ready ? translate('send.ready') : attempt.message),
      !attempt.ready && s?.phase === 'running'
        ? e(StartupProgress, { progress: snapshot.progress, phase: s.phase })
        : null,
      !attempt.ready && s?.issues?.length ? e(SyncIssues, { issues: s.issues, detail: s.detail }) : null,
      !attempt.ready && s?.phase === 'pending' ? e('p', null, translate('send.inUse')) : null,
      connectionError || feedback ? e('p', { role: 'alert' }, feedback || translate('send.reconnecting')) : null,
    ),
    dialogActions(
      '',
      e(
        'button',
        { type: 'button', className: 'dss-pill', onClick: () => setAttempt(null) },
        attempt.ready ? translate('send.back') : translate('send.backEdit'),
      ),
      !attempt.ready && s?.phase !== 'running'
        ? e(
            'button',
            { type: 'button', className: 'dss-pill dss-primary', disabled: actionPending, onClick: retry },
            actionPending ? translate('send.retrying') : translate('send.retryAction'),
          )
        : null,
    ),
  );
}

let pluginUpdateNavigation = null;
const pluginUpdateListeners = new Set();
function usePluginUpdateNavigation() {
  const [navigation, setNavigation] = useState(pluginUpdateNavigation);
  useEffect(() => {
    pluginUpdateListeners.add(setNavigation);
    setNavigation(pluginUpdateNavigation);
    return () => pluginUpdateListeners.delete(setNavigation);
  }, []);
  return navigation;
}

/* Global startup reminder; settings retain a separate, expandable update entry. */
function UpdateNotice(props) {
  const { config } = usePluginPreferences();
  const enabled = Boolean(config && config.autoCheckUpdates !== false);
  const navigation = usePluginUpdateNavigation();
  const [data, setData] = useState(null);
  const [visible, setVisible] = useState(false);
  const [pos, setPos] = useState(null);
  const [feedback, setFeedback] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  useEffect(() => {
    if (!enabled) {
      setVisible(false);
      return;
    }
    let live = true;
    loadUpdate().then(result => {
      if (!live || !result || !result.ok || !result.available) return;
      setData(result);
      const key = 'dss-update-seen-' + result.hostKind + '-' + result.latestVersion;
      let seen = updateShown.has(key);
      try {
        seen = seen || window.localStorage.getItem(key) === '1';
      } catch {
        /* in-memory fallback */
      }
      setVisible(!props.startup || !seen);
    });
    return () => {
      live = false;
    };
  }, [enabled, props.startup]);
  useEffect(() => {
    if (!enabled || !props.startup || !visible || !data || props.busy) return;
    const position = () => {
      const anchor = props.anchorRef && props.anchorRef.current;
      if (anchor?.getBoundingClientRect) {
        const r = anchor.getBoundingClientRect();
        const bottom = Math.min(window.innerHeight - 80, Math.max(12, window.innerHeight - r.top + 10));
        setPos({
          left: Math.max(12, Math.min(r.left, window.innerWidth - 376)),
          bottom,
          maxHeight: Math.max(60, window.innerHeight - bottom - 12),
        });
      } else {
        // The native sidebar no longer has the old footer button to anchor to.
        setPos({ right: 16, top: 56, maxHeight: Math.max(60, window.innerHeight - 72) });
      }
      const key = 'dss-update-seen-' + data.hostKind + '-' + data.latestVersion;
      updateShown.add(key);
      try {
        window.localStorage.setItem(key, '1');
      } catch {
        /* in-memory fallback */
      }
    };
    position();
    window.addEventListener('resize', position);
    return () => window.removeEventListener('resize', position);
  }, [enabled, visible, data, props.busy]);
  if (!enabled || !visible || !data || (props.startup && (props.busy || !pos))) return null;
  const nativeUpdate = data.nativeUpdate === true && typeof navigation?.openBundle === 'function';
  const onWindows = data.platform === undefined || data.platform === 'win32';
  const shellName = translate(onWindows ? 'update.shellPowerShell' : 'update.shellTerminal');
  const updateStep =
    data.hostKind === 'desktop'
      ? translate(onWindows ? 'update.stepDesktopTray' : 'update.stepDesktopQuit')
      : translate('update.stepWeb');
  const copy = async () => {
    try {
      await window.navigator.clipboard.writeText(data.command);
      setCopyFailed(false);
      setFeedback(translate('update.copied', { shell: shellName, step: updateStep }));
    } catch {
      setCopyFailed(true);
      setFeedback(translate('update.copyFailed', { shell: shellName, step: updateStep }));
    }
  };
  const openUpdate = () => {
    try {
      navigation.openBundle(data.packageName);
      if (props.startup) setVisible(false);
    } catch {
      setFeedback(translate('update.openPlugin'));
    }
  };
  const content = e(
    'div',
    null,
    e(
      'div',
      { className: 'dss-update-requirement' },
      data.dshRequirement
        ? translate('update.requires', { version: data.dshRequirement })
        : translate('update.undeclared'),
    ),
    e(
      'div',
      { className: 'dss-update-actions' },
      e(
        'button',
        { type: 'button', className: 'dss-btn', onClick: nativeUpdate ? openUpdate : copy },
        nativeUpdate ? translate('update.goUpdate') : translate('update.copyCode'),
      ),
    ),
    feedback
      ? e(
          'div',
          { className: 'dss-update-feedback', role: 'status' },
          feedback,
          copyFailed ? e('pre', null, data.command) : null,
        )
      : null,
  );
  return e(
    'aside',
    {
      className: 'dss-update' + (props.startup ? ' dss-update-popup' : ''),
      style: props.startup ? pos : { marginBottom: '16px' },
      'aria-label': translate('update.aria'),
      onKeyDown: event => {
        if (props.startup && event.key === 'Escape') setVisible(false);
      },
    },
    props.startup
      ? e(
          'div',
          null,
          e(
            'div',
            { className: 'dss-update-heading' },
            e('h2', null, translate('update.newVersion', { version: data.latestVersion })),
            e(
              'button',
              {
                type: 'button',
                className: 'dss-update-close',
                'aria-label': translate('update.closeAria'),
                onClick: () => setVisible(false),
              },
              e('span', { className: 'dss-close-mark', 'aria-hidden': true }),
            ),
          ),
          content,
        )
      : e(
          'details',
          null,
          e(
            'summary',
            null,
            translate('update.newVersion', { version: data.latestVersion }) + ' · ' + translate('update.viewUpdate'),
          ),
          content,
        ),
  );
}
