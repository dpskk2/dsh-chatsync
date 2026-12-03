// Where the sync page was when a sub-page opened, so returning lands in the same place.
// The section is found again by its heading; the page re-renders from scratch.
const RETURN_ANCHORS = '.dss-sec, .dss-setting-card';
let returnPosition = null;
function anchorKey(node) {
  return node.querySelector('h2, .dss-card-title, .dss-h')?.textContent || '';
}
function rememberPosition() {
  if (typeof document === 'undefined') return;
  const from = document.activeElement?.closest?.(RETURN_ANCHORS);
  if (from) returnPosition = { key: anchorKey(from), top: from.getBoundingClientRect().top };
}
function scrollParent(node) {
  for (let el = node.parentElement; el; el = el.parentElement) {
    if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
  }
  return document.scrollingElement;
}
function restorePosition(tries = 30) {
  if (!returnPosition || typeof document === 'undefined') return;
  const target = [...document.querySelectorAll(RETURN_ANCHORS)].find(node => anchorKey(node) === returnPosition.key);
  if (!target) {
    if (tries > 0) requestAnimationFrame(() => restorePosition(tries - 1));
    else returnPosition = null;
    return;
  }
  const container = scrollParent(target);
  if (container) container.scrollTop += target.getBoundingClientRect().top - returnPosition.top;
  returnPosition = null;
}
function Section(props) {
  const { busy, status, statusError, runError, progress, run, refresh, review } = useSync();
  // The settings.section owner passes its close action for flows leaving the modal.
  const openRepair = request => {
    rememberPosition();
    openRepairPage(request);
    props?.close?.();
  };
  const openManagement = panel => {
    rememberPosition();
    repairNavigation?.selectPanel('dsh-sync-' + panel);
    props?.close?.();
  };
  const setupFocus = useRef(false);
  const setupStarting = useRef(false);
  const [setupStep, setSetupStep] = useState(null);
  const [setupConnection, setSetupConnection] = useState(null);
  const [setupRunError, setSetupRunError] = useState('');
  const [firstSyncScope, setFirstSyncScope] = useState(null);
  const [setupScope, setSetupScope] = useState(EMPTY_SETUP_SCOPE);
  const [dismissedReview, setDismissedReview] = useState(null);
  const [repairDialog, setRepairDialog] = useState(null);
  const [page, setPage] = useState(null);
  const [settingsPending, setSettingsPending] = useState(false);
  const goToStep = number => {
    setupFocus.current = true;
    setSetupStep(number);
    setPage('setup');
    setSetupRunError('');
  };
  const configured = Boolean(status?.remote);
  const currentPage = page || (!status ? 'loading' : configured ? 'sync' : 'setup');
  const nextStep = setupStep || 1;
  const showRun = currentPage === 'sync' || (currentPage === 'setup' && nextStep === 3);
  useEffect(() => {
    if (currentPage !== 'setup' || !setupFocus.current || typeof document === 'undefined') return;
    setupFocus.current = false;
    document.getElementById('dss-setup-heading-' + nextStep)?.focus();
  }, [currentPage, nextStep]);
  useEffect(() => {
    if (currentPage === 'sync' && typeof requestAnimationFrame === 'function')
      requestAnimationFrame(() => restorePosition());
  }, [currentPage]);
  const onRun = async () => {
    if (busy || settingsPending || setupStarting.current) return;
    setDismissedReview(null);
    if (currentPage === 'sync') return run();
    if (nextStep !== 3 || !firstSyncScope || !setupConnection) return;
    setupStarting.current = true;
    setSettingsPending(true);
    setSetupRunError('');
    try {
      const read = await API.config();
      if (!read?.ok || !read.config) throw new Error(read?.error || translate('error.readScope'));
      const selected = syncScopeChoices(read.config).filter(choice => choice.checked);
      if (
        selected.length !== firstSyncScope.length ||
        selected.some((choice, i) => choice.key !== firstSyncScope[i].key)
      ) {
        goToStep(2);
        setSetupRunError(translate('error.scopeChanged'));
        return;
      }
      const { remote, expectedRemote, expectedBranch, expectedAutoRepo } = setupConnection;
      const saved = await API.saveConnection({ remote, expectedRemote, expectedBranch, expectedAutoRepo });
      if (!saved?.ok || !saved.config) throw new Error(saved?.error || translate('error.saveRepo'));
      const config = saved.config;
      setSetupConnection({
        ...setupConnection,
        expectedRemote: config.remote,
        expectedBranch: config.branch,
        expectedAutoRepo: config.autoRepo,
        config,
      });
      const outcome = await run(undefined, {
        remote: config.remote,
        branch: config.branch,
        autoRepo: config.autoRepo,
        defaultOwner: setupConnection.defaultOwner,
        scope: Object.fromEntries(syncScopeChoices(read.config).map(choice => [choice.key, choice.checked])),
      });
      if (!outcome?.ok && !outcome?.detail?.needsReview && !outcome?.detail?.downloadPending) {
        if (setupConnection.defaultOwner) {
          const readback = await API.config().catch(() => null);
          const actual = readback?.ok && readback.config;
          const linkedRemote = `https://github.com/${setupConnection.defaultOwner}/dsh-sync.git`;
          if (actual?.remote === linkedRemote && actual.branch === config.branch) {
            setSetupConnection({
              remote: actual.remote,
              expectedRemote: actual.remote,
              expectedBranch: actual.branch,
              expectedAutoRepo: actual.autoRepo,
              config: actual,
              hint: setupConnection.hint,
            });
          }
        }
        throw new Error(outcome?.detail?.error || outcome?.error || outcome?.summary || translate('error.firstSync'));
      }
      setPage('sync');
    } catch (err) {
      setSetupRunError(err.message || String(err));
    } finally {
      setupStarting.current = false;
      setSettingsPending(false);
    }
  };
  const savedDetail = useMemo(() => lastDetailText(status?.lastDetail), [status?.lastDetail]);
  const [versionReset, setVersionReset] = useState({ pending: false, error: '' });
  // Give up a version record left by a DSH that is no longer used: back up, then sync.
  const resetSettingsVersion = async other => {
    if (busy || settingsPending || versionReset.pending) return;
    if (!window.confirm(translate('section.resetConfirm', { version: other }))) return;
    setVersionReset({ pending: true, error: '' });
    try {
      const d = await API.resetSettingsVersion(other);
      if (!d || !d.ok) throw new Error((d && d.error) || translate('error.clearFailed'));
      setVersionReset({ pending: false, error: '' });
      await onRun();
    } catch (err) {
      setVersionReset({ pending: false, error: err.message || String(err) });
    }
  };
  const pauseVersions = status?.lastDetail?.settingsPauseVersions || null;
  const currentNotice = status && syncMessagePresentation(status.lastMessage, status.lastOk, status.lastDetail).current;
  const verificationPending = status?.dataVerificationPending ?? status?.lastDetail?.dataVerificationPending;
  const repairQueued = status?.queuedRepairs > 0;
  const last = status?.lastDetail;
  const failed = Boolean(
    runError ||
    (status?.lastOk === false &&
      !verificationPending &&
      !repairQueued &&
      !last?.cancelled &&
      !last?.needsReview &&
      ((!last?.downloadPending && !last?.deferred) || last?.error || last?.workspaces?.errors?.length)),
  );
  const detail = runError?.message || savedDetail || (failed ? status?.lastMessage || translate('section.failed') : '');

  const syncState = (() => {
    if (busy) return [progress?.label || translate('section.preparing'), 'blue'];
    if (runError) return [translate('section.failed'), 'error'];
    if (status?.gitMissing) return [translate('section.gitMissing'), 'error'];
    if (!status?.remote) return [translate('section.noRemote'), 'idle'];
    if (verificationPending) return [translate('section.verifyDone'), 'warning'];
    if (repairQueued) return [translate('section.repairQueued'), 'warning'];
    if (last?.cancelled) return [translate('section.cancelled'), 'idle'];
    if (last?.needsReview)
      return [
        last.review?.alternatives?.some(choice => choice.action === 'restore')
          ? translate('section.missingFiles')
          : translate('section.review'),
        'warning',
      ];
    if (last?.downloadPending) return [translate('section.downloadPending'), 'warning'];
    if (failed) {
      const op = last?.failure?.op || last?.error;
      if (op === 'push') return [translate('section.uploadFailed'), 'error'];
      if (op === 'fetch' || op === 'clone') return [translate('section.downloadFailed'), 'error'];
      return [
        last?.workspaces?.errors?.length && !last.error
          ? translate('section.projectFailed')
          : translate('section.failed'),
        'error',
      ];
    }
    if (last?.settingsPause) return [translate('section.settingsPaused'), 'warning'];
    if (last?.deferred) return [translate('section.deferred'), 'warning'];
    if (currentNotice) return [status.lastMessage, 'blue'];
    return status.lastOk === true ? [translate('section.done'), 'blue'] : [translate('section.never'), 'idle'];
  })();
  const shortStage =
    busy &&
    {
      ws: translate('section.stage.ws'),
      privacy: translate('section.stage.privacy'),
      apply: translate('section.stage.apply'),
      cancelling: translate('section.stage.cancelling'),
    }[progress?.stage];
  const stageLabel = e(
    'span',
    { className: 'dss-sync-stage', title: syncState[0] },
    shortStage
      ? [
          e('span', { className: 'dss-sync-stage-full', key: 'full' }, syncState[0]),
          e('span', { className: 'dss-sync-stage-short', key: 'short' }, shortStage),
        ]
      : syncState[0],
  );

  return e(
    'div',
    { className: 'dss-wrap dss-sync-page' },
    e('style', null, STYLE),
    e(UpdateNotice, null),
    currentPage === 'loading'
      ? e('div', { className: 'dss-desc', role: 'status' }, translate('section.loading'))
      : null,
    statusError
      ? e(
          'div',
          { className: 'dss-err', role: 'alert' },
          statusError,
          e(
            'button',
            { type: 'button', className: 'dss-pill', onClick: refresh, style: { marginLeft: '8px' } },
            translate('section.reload'),
          ),
        )
      : null,
    currentPage === 'setup'
      ? e(
          'div',
          { className: 'dss-onboarding' },
          e(
            'div',
            { className: 'dss-setup-heading' },
            e('div', { className: 'dss-onboarding-title' }, translate('section.setup.title')),
          ),
          e(
            'nav',
            { className: 'dss-steps', 'aria-label': translate('section.setup.stepsAria') },
            [
              translate('section.setup.repo'),
              translate('section.setup.content'),
              translate('section.setup.firstSync'),
            ].map((label, i) =>
              e(
                'button',
                {
                  key: i,
                  type: 'button',
                  disabled: settingsPending || busy || i + 1 >= nextStep,
                  className: 'dss-step-link',
                  'aria-current': nextStep === i + 1 ? 'step' : undefined,
                  onClick: () => {
                    if (!setupStarting.current && !settingsPending && !busy && i + 1 < nextStep) goToStep(i + 1);
                  },
                },
                i + 1 + '. ' + label,
              ),
            ),
          ),
          e('p', { className: 'dss-desc' }, translate('section.setup.afterConnect')),
        )
      : null,
    currentPage === 'setup' && nextStep === 2 && setupRunError
      ? e('p', { className: 'dss-err dss-form-error', role: 'alert' }, setupRunError)
      : null,
    currentPage === 'setup' && nextStep === 2
      ? e(SyncPreferences, {
          setup: true,
          busy,
          setupScope,
          onScopeChange: setSetupScope,
          onSavingChange: setSettingsPending,
          onChanged: refresh,
          onSaved: config => {
            setFirstSyncScope(syncScopeChoices(config).filter(choice => choice.checked));
            goToStep(3);
          },
        })
      : null,
    currentPage === 'setup' && nextStep === 1
      ? e(ConnectionSettings, {
          setup: true,
          remote: status?.remote,
          branch: status?.branch,
          candidate: setupConnection,
          busy,
          onSavingChange: setSettingsPending,
          onSaved: candidate => {
            setSetupConnection(candidate);
            goToStep(2);
          },
        })
      : null,
    /* —— 同步组:状态 + 立即同步 —— */
    showRun
      ? e(
          'div',
          { className: 'dss-sec', id: 'dss-run', tabIndex: -1 },
          e(
            'div',
            { className: 'dss-rowline' },
            e(
              'div',
              { className: 'dss-rowtext' },
              currentPage === 'setup'
                ? e(
                    'div',
                    { className: 'dss-sync-title' },
                    stepHeading(3, translate('section.setup.firstSync')),
                    busy
                      ? e(
                          'span',
                          { className: 'dss-status-light', 'data-tone': 'blue', role: 'status' },
                          stageLabel,
                          progress?.startedAt ? e(ElapsedText, { startedAt: progress.startedAt, prefix: '· ' }) : null,
                        )
                      : null,
                  )
                : e(
                    'div',
                    { className: 'dss-title-status dss-sync-title' },
                    e('h2', { className: 'dss-section-title' }, translate('section.title')),
                    e(
                      'span',
                      {
                        className:
                          'dss-status-light' +
                          (!busy && currentNotice && syncState[0] === status.lastMessage ? ' dss-current-status' : ''),
                        'data-tone': syncState[1],
                        role: 'status',
                        style:
                          !busy && currentNotice && syncState[0] === status.lastMessage
                            ? { color: '#4d6bfe' }
                            : undefined,
                      },
                      stageLabel,
                      busy && progress?.startedAt
                        ? e(ElapsedText, { startedAt: progress.startedAt, prefix: '· ' })
                        : null,
                    ),
                  ),
            ),
            e(
              'button',
              {
                type: 'button',
                className: 'dss-pill dss-primary dss-run-button',
                disabled:
                  busy ||
                  settingsPending ||
                  Boolean(status?.gitMissing) ||
                  (currentPage === 'setup' && (!firstSyncScope || !setupConnection)),
                title: currentPage === 'sync' ? translate('section.runTitle') : undefined,
                onClick: onRun,
              },
              e(SyncIcon, { spin: busy }),
              busy
                ? translate('section.running')
                : currentPage === 'setup' && settingsPending
                  ? translate('section.setup.confirming')
                  : translate('section.run'),
            ),
            busy && progress?.transfer
              ? e(
                  'details',
                  { className: 'dss-live-progress' },
                  e(
                    'summary',
                    { 'aria-label': translate('section.progressAria') },
                    progress.transfer.pct != null
                      ? progress.transfer.pct + '%'
                      : progress.transfer.op === 'push'
                        ? translate('transfer.push')
                        : translate('transfer.fetch'),
                  ),
                  e(
                    'div',
                    { className: 'dss-live-progress-body' },
                    e('p', null, syncState[0]),
                    e(TransferLine, { t: progress.transfer }),
                  ),
                )
              : null,
          ),
          currentPage === 'setup' && setupRunError
            ? e('div', { className: 'dss-err dss-form-error', role: 'alert' }, setupRunError)
            : null,
          currentPage === 'sync'
            ? e(SessionForkNotice, {
                count: status?.pendingSessionForks,
                onSelect: record => {
                  rememberPosition();
                  openSessionConflict(record);
                  props?.close?.();
                },
              })
            : null,
          currentPage === 'sync'
            ? e(TransferReview, {
                review,
                collapsed: dismissedReview === review?.id,
                onExpand: () => setDismissedReview(null),
                busy: busy || settingsPending,
                onConfirm: id => run(id),
                onDismiss: () => setDismissedReview(review?.id),
              })
            : null,
          verificationPending || repairQueued
            ? e(
                'div',
                { className: 'dss-guide', role: 'status' },
                e(
                  'div',
                  { className: 'dss-h' },
                  verificationPending ? translate('section.pause.verifyTitle') : translate('section.pause.repairTitle'),
                ),
                e(
                  'p',
                  { className: 'dss-desc' },
                  verificationPending ? translate('section.pause.verifyBody') : translate('section.pause.repairBody'),
                ),
                e(
                  'button',
                  {
                    type: 'button',
                    className: 'dss-pill',
                    disabled: busy || settingsPending,
                    'aria-controls': 'dss-repair-page',
                    onClick: () => openRepair({ mode: 'all' }),
                  },
                  verificationPending
                    ? translate('section.pause.verifyAction')
                    : translate('section.pause.repairAction'),
                ),
              )
            : null,
          status?.lastDetail?.settingsPause
            ? e(
                'div',
                { className: 'dss-guide dss-version-pause' },
                e('p', { className: 'dss-desc' }, status.lastDetail.settingsPause),
                pauseVersions
                  ? e(
                      react.Fragment,
                      null,
                      e('p', { className: 'dss-desc' }, translate('section.versionPause.body')),
                      e(
                        'button',
                        {
                          type: 'button',
                          className: 'dss-pill',
                          disabled: busy || settingsPending || versionReset.pending,
                          onClick: () => resetSettingsVersion(pauseVersions.other),
                        },
                        versionReset.pending
                          ? translate('section.versionPause.clearing')
                          : translate('section.versionPause.clear'),
                      ),
                    )
                  : null,
                versionReset.error ? e('div', { className: 'dss-err', role: 'alert' }, versionReset.error) : null,
              )
            : null,
          status?.lastOk === false
            ? e(SyncIssues, { issues: status.lastDetail?.issues, detail: status.lastDetail })
            : null,
          e(NetworkStatus, {
            busy,
            remote: status?.remote,
            candidate: currentPage === 'setup' ? setupConnection : null,
          }),
          /* 上次结果明细:错误保留很久便于排障 */
          detail
            ? e(
                'details',
                { key: runError?.startedAt ?? status?.lastSyncAt ?? 0, open: failed || undefined },
                e(
                  'summary',
                  null,
                  translate('section.details') +
                    (runError || status?.lastSyncAt
                      ? ' · ' + new Date(runError?.startedAt ?? status.lastSyncAt).toLocaleString()
                      : ''),
                ),
                e('div', { className: 'dss-sync-detail-content ' + (failed ? 'dss-err' : 'dss-desc') }, detail),
              )
            : null,
        )
      : null,
    currentPage === 'sync'
      ? e(
          'div',
          { className: 'dss-sec dss-settings-group', 'data-sync-settings': true },
          e(
            'div',
            { className: 'dss-settings-body' },
            e(SyncPreferences, {
              busy,
              lastSyncAt: status?.lastSyncAt,
              onSavingChange: setSettingsPending,
              onChanged: refresh,
            }),
            e(ConnectionSettings, {
              remote: status?.remote,
              branch: status?.branch,
              busy: busy || settingsPending,
              onSaved: refresh,
              onManage: () => openManagement('connection'),
            }),
          ),
        )
      : null,
    currentPage === 'sync'
      ? e(
          'section',
          { className: 'dss-sec', 'data-sync-recovery': true },
          e(
            'div',
            { className: 'dss-storage-head' },
            e('h2', { className: 'dss-section-title' }, translate('section.backups.title')),
            pill(translate('section.manageBackups'), () => openManagement('conflict-backups')),
          ),
        )
      : null,
    currentPage === 'sync'
      ? e(
          'section',
          { className: 'dss-sec', 'data-storage-entry': true },
          e(
            'div',
            { className: 'dss-storage-head' },
            e('h2', { className: 'dss-section-title' }, translate('section.storage.title')),
            pill(translate('section.manageStorage'), () => openManagement('storage'), {
              disabled: busy || settingsPending,
            }),
          ),
        )
      : null,
    currentPage === 'sync'
      ? e(
          'section',
          { className: 'dss-sec' },
          e(
            'div',
            { className: 'dss-storage-head' },
            e('h2', { className: 'dss-section-title' }, translate('section.repair.title')),
            pill(
              translate('section.repair.check'),
              () => {
                if (verificationPending || repairQueued) openRepair({ mode: 'all' });
                else setRepairDialog('all');
              },
              { disabled: busy || settingsPending },
            ),
          ),
        )
      : null,
    repairDialog
      ? e(
          Modal,
          {
            title:
              repairDialog === 'grouping' ? translate('section.dialog.grouping') : translate('section.dialog.check'),
            wide: true,
            onClose: () => setRepairDialog(null),
          },
          dialogBody(
            e(DataHealth, {
              key: repairDialog,
              expanded: true,
              busy: busy || settingsPending,
              grouping: repairDialog === 'grouping',
              onGrouping: () => setRepairDialog('grouping'),
              onVerified: refresh,
            }),
          ),
          dialogActions(
            '',
            repairDialog === 'grouping' ? pill(translate('section.dialog.back'), () => setRepairDialog('all')) : null,
            pill(translate('section.dialog.close'), () => setRepairDialog(null)),
          ),
        )
      : null,
  );
}
