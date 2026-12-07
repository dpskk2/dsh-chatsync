/* ---------- 设置分节:同步状态卡(只读状态 + 立即同步) ---------- */
/* 字节数 → 可读文本(与宿主端 humanSize 同规则) */
function fmtBytes(b) {
  if (!b && b !== 0) return '';
  const abs = Math.abs(b);
  if (abs >= 1024 ** 3) return (b / 1024 ** 3).toFixed(2) + ' GiB';
  if (abs >= 1024 ** 2) return (b / 1024 ** 2).toFixed(2) + ' MiB';
  if (abs >= 1024) return (b / 1024).toFixed(1) + ' KiB';
  return b + ' B';
}
/* 把上次结果(含错误明细)渲染成一段可排障的文本 */
function lastDetailText(lastDetail) {
  if (!lastDetail) return '';
  const t = (key, params) => translate(key, params);
  const lines = [];
  for (const report of lastDetail.privacyReports?.length
    ? lastDetail.privacyReports
    : lastDetail.privacy
      ? [lastDetail.privacy]
      : [])
    for (const finding of report.findings || [])
      lines.push(
        t('detail.privacy', {
          file: finding.file,
          reasons: (finding.reasons || []).join(t('detail.listSeparator')),
        }),
      );
  for (const item of lastDetail.skippedLarge || [])
    lines.push(
      t('detail.skippedLarge', {
        reason: item.reason || t('detail.overLimit', { limit: item.limit }),
        file: item.file,
        size: fmtBytes(item.size),
      }),
    );
  if (lastDetail.durationMs != null)
    lines.push(t('detail.duration', { seconds: (lastDetail.durationMs / 1000).toFixed(1) }));
  const transfers = lastDetail.transfers || [];
  for (const [op, label] of [
    ['push', t('transfer.push')],
    ['fetch', t('transfer.fetch')],
  ]) {
    const bytes = transfers
      .filter(t => (op === 'push' ? t.op === 'push' : t.op !== 'push'))
      .reduce((sum, t) => sum + (t.size || 0), 0);
    if (bytes) lines.push(label + ': ' + fmtBytes(bytes));
  }
  if (lastDetail.repoSize != null) lines.push(t('detail.repoSize', { size: fmtBytes(lastDetail.repoSize) }));
  if (lastDetail.skipped) lines.push(t('detail.skipped', { text: lastDetail.skipped }));
  for (const w of lastDetail.sessionWarnings || [])
    lines.push(
      t('detail.sessionUnmerged', {
        path: w.path,
        side: translate(w.kept === 'remote' ? 'detail.sessionSideRemote' : 'detail.sessionSideLocal'),
        local: w.localHead,
        remote: w.remoteHead,
      }),
    );
  for (const w of lastDetail.sessionDeferred || [])
    lines.push(t('detail.sessionDeferred', { hint: w.hint, file: w.file }));
  for (const warning of lastDetail.scopeWarnings || []) lines.push(warning);
  if (lastDetail.settingsPause) lines.push(lastDetail.settingsPause);
  if (lastDetail.settingsVersionReset)
    lines.push(
      t('detail.settingsReset', {
        from: lastDetail.settingsVersionReset.from,
        backups: lastDetail.settingsVersionReset.backups,
      }),
    );
  if (lastDetail.backupBranch)
    lines.push(
      t('detail.backupBranch', { branch: lastDetail.backupBranch }) +
        (lastDetail.backupPushed === true ? t('detail.backupUploaded') : t('detail.backupUploadFailed')),
    );
  if (lastDetail.failure) {
    lines.push(t('detail.failure', { title: lastDetail.failure.title, reason: lastDetail.failure.reason }));
    for (const line of lastDetail.failure.detail || []) lines.push(t('detail.gitLine', { line }));
  } else if (lastDetail.error)
    lines.push(
      t(lastDetail.dataVerificationPending || lastDetail.dataRepairQueued ? 'detail.pending' : 'detail.failed', {
        error: lastDetail.error,
      }),
    );
  if (lastDetail.workspaces) {
    const w = lastDetail.workspaces;
    for (const project of w.created || [])
      lines.push(t('detail.createdProject', { title: project.title || project.id, path: project.path }));
    for (const b of w.backups || [])
      lines.push(
        t('detail.workspaceBackup', {
          id: b.id,
          branch: b.branch,
          status: b.pushed ? t('detail.backupUploaded') : t('detail.backupUploadFailed'),
        }),
      );
    if (w.total)
      lines.push(
        t('detail.workspaceTotals', {
          total: w.total,
          synced: w.synced || 0,
          pushed: w.pushed || 0,
          pulled: w.pulled || 0,
          skipped: w.skipped ? t('detail.workspaceSkipped', { count: w.skipped }) : '',
        }),
      );
    if (w.errors && w.errors.length) {
      lines.push(t('detail.workspaceFailed', { count: w.errors.length }));
      for (const err of w.errors)
        lines.push(
          t('detail.workspaceError', {
            title: err.title || err.id || '?',
            error: err.error || t('detail.unknownError'),
          }),
        );
    }
  }
  if (lastDetail.conflictCopies && lastDetail.conflictCopies.length) {
    lines.push(t('detail.conflictCopies', { count: lastDetail.conflictCopies.length }));
    for (const c of lastDetail.conflictCopies) {
      lines.push(
        '  - ' +
          (c.kind === 'ws' ? t('detail.conflictWorkspace', { id: c.id || '?' }) : '') +
          c.path +
          (c.copy ? '\n      ' + t('detail.conflictCloudVersion', { copy: c.copy }) : ''),
      );
    }
  }
  return lines.join('\n');
}

/* 常用偏好复用已有配置 API；保存后由宿主重建自动调度，无需重启。 */
const DOCS = 'https://github.com/dpskk2/dsh-chatsync/blob/main/docs/';
function helpLink(label, href) {
  return e('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label);
}
function stepHeading(number, title) {
  return e(
    'div',
    { className: 'dss-step-heading' },
    e('span', { className: 'dss-step-number', 'aria-hidden': true }, number),
    e('h2', { className: 'dss-section-title', id: 'dss-setup-heading-' + number, tabIndex: -1 }, title),
  );
}
// The host's modal scroll lock can cancel native-dialog wheel defaults. Handle
// scrolling inside our dialog, including text descendants and nested lists.
function scrollDialogWheel(event, root) {
  if (event.ctrlKey) return; // Keep browser zoom available.
  const unit = event.deltaMode === 1 ? 24 : event.deltaMode === 2 ? root.clientHeight : 1;
  const dx = event.deltaX * unit,
    dy = event.deltaY * unit;
  for (
    let node = event.target?.nodeType === 3 ? event.target.parentElement : event.target;
    node;
    node = node.parentElement
  ) {
    const style = getComputedStyle(node);
    const x = /(auto|scroll)/.test(style.overflowX) && node.scrollWidth > node.clientWidth;
    const y = /(auto|scroll)/.test(style.overflowY) && node.scrollHeight > node.clientHeight;
    const canX = x && dx && (dx < 0 ? node.scrollLeft > 0 : node.scrollLeft < node.scrollWidth - node.clientWidth);
    const canY = y && dy && (dy < 0 ? node.scrollTop > 0 : node.scrollTop < node.scrollHeight - node.clientHeight);
    if (canX || canY) {
      if (canX) node.scrollLeft += dx;
      if (canY) node.scrollTop += dy;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (node === root) break;
  }
}
function useDialogWheel(ref) {
  useEffect(() => {
    const root = ref.current;
    const wheel = event => scrollDialogWheel(event, root);
    root?.addEventListener?.('wheel', wheel, { passive: false });
    return () => root?.removeEventListener?.('wheel', wheel);
  }, []);
}
