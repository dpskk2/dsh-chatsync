// HTTP layer of the plugin entry (lib/index.js): sync result summaries.
import { humanSize } from '../sync.js';
import { syncIssues } from '../diagnostics.js';
import { message, translate } from '../i18n.js';
import { localizeRuntimeLabel } from '../runtime-i18n.js';

/** 把一次同步结果压成一句话 */
/** @param {{ from: string, backups: number }} reset */
export const settingsResetText = (reset, locale = 'zh') =>
  translate(locale, 'summary.settingsReset', { from: reset.from, backups: reset.backups });

/**
 * @param {any} r
 * @param {'zh' | 'en' | 'ru'} locale
 */
export function summarize(r, locale = 'zh') {
  const t = (key, params) => translate(locale, key, params);
  if (r?.repaired) return r.verificationAcknowledged ? t('summary.repaired') : t('summary.repairedAck');
  if (r?.cancelled) return r.message || t('summary.cancelled');
  if (r?.needsReview && !r.privacy) {
    if (r.review?.alternatives?.some(choice => choice.action === 'restore')) return t('summary.needRestore');
    return t('summary.needReview');
  }
  if (r?.downloadPending) return t('summary.downloadPending');
  if (r?.deferred && !r.error) return r.message || t('summary.deferred');
  const parts = [];
  if (r.historyRebuilt) parts.push(t('summary.historyRebuilt'));
  const upBytes = (r.transfers || []).filter(t => t.op === 'push').reduce((a, t) => a + (t.size || 0), 0);
  const downBytes = (r.transfers || []).filter(t => t.op === 'fetch').reduce((a, t) => a + (t.size || 0), 0);
  if (r.committed) parts.push(t('summary.committed'));
  if (r.pulled === 'ff')
    parts.push(t('summary.pulledFf') + (downBytes ? t('summary.sizeSuffix', { size: humanSize(downBytes) }) : ''));
  if (r.pulled === 'merge') parts.push(r.unrelated ? t('summary.pulledUnrelated') : t('summary.pulledMerge'));
  if (r.pulled === 'reset') parts.push(t('summary.pulledReset'));
  if (r.pushed)
    parts.push(t('summary.pushed') + (upBytes ? t('summary.sizeSuffix', { size: humanSize(upBytes) }) : ''));
  if (r.conflicts && r.conflicts.length) parts.push(t('summary.conflicts', { count: r.conflicts.length }));
  if (r.sessionWarnings?.length) parts.push(t('summary.sessionWarnings', { count: r.sessionWarnings.length }));
  if (r.sessionDeferred?.length) parts.push(t('summary.sessionDeferred', { count: r.sessionDeferred.length }));
  if (r.sessionsForeign?.length) parts.push(t('summary.sessionsForeign', { count: r.sessionsForeign.length }));
  if (r.settingsPause) parts.push(r.settingsPause);
  if (r.settingsVersionReset) parts.push(settingsResetText(r.settingsVersionReset, locale));
  if (r.backupBranch)
    parts.push(
      t('summary.backupBranch', { branch: r.backupBranch }) +
        (r.backupPushed ? t('summary.backupUploaded') : t('summary.backupLocal')),
    );
  if (r.restartRequired)
    parts.push(r.restartHost === 'desktop' ? t('summary.restartDesktop') : t('summary.restartHost'));
  if (r.skipped) parts.push(t('summary.skipped', { count: r.skipped }));
  if (r.error === 'auth') parts.push(t('summary.auth', { hint: r.hint || t('summary.authHint') }));
  else if (r.error) parts.push(t('summary.incomplete', { hint: r.hint || r.error }));
  if (r.workspaces && r.workspaces.total) {
    const w = r.workspaces;
    const wparts = [];
    if (w.synced) wparts.push(t('summary.workspaceSynced', { count: w.synced }));
    if (w.pushed) wparts.push(t('summary.workspacePushed', { count: w.pushed }));
    if (w.pulled) wparts.push(t('summary.workspacePulled', { count: w.pulled }));
    if (wparts.length) parts.push(t('summary.workspaces', { parts: wparts.join(locale === 'zh' ? ',' : ', ') }));
  }
  if (r.workspaces?.errors?.length)
    parts.push(
      t('summary.workspaceFailed', {
        errors: r.workspaces.errors
          .map(e =>
            e.error
              ? t('summary.workspaceError', {
                  title: e.title || e.id || t('summary.projectFallback'),
                  error: e.error,
                })
              : e.title || e.id || t('summary.projectFallback'),
          )
          .join(', '),
      }),
    );
  if (!parts.length) parts.push(t('summary.upToDate'));
  return parts.join(t('summary.separator'));
}

/** 从一次同步结果里抽出可供状态接口展示/排障的摘要(不含敏感信息) */
export function lastDetail(r, locale = 'zh') {
  if (!r) return null;
  const w = r.workspaces;
  const codedPause = r.settingsPauseCode ? translate(locale, r.settingsPauseCode, r.settingsPauseParams) : null;
  const settingsPause =
    codedPause && codedPause !== r.settingsPauseCode
      ? codedPause + (r.error ? '' : translate(locale, 'settings.pause.tail'))
      : typeof r.settingsPause === 'string'
        ? r.settingsPause
        : null;
  const conflictCopies = [
    ...(Array.isArray(r.conflictCopies) ? r.conflictCopies : []),
    ...(w && Array.isArray(w.conflictCopies) ? w.conflictCopies : []),
  ];
  const failureKey = r.failure?.kind ? 'issue.workspace.failure.' + r.failure.kind : '';
  const failureText = field =>
    locale === 'zh' || !failureKey
      ? r.failure?.[field]
      : message(locale, failureKey + '.' + field, undefined, r.failure[field]);
  const failure = r.failure
    ? {
        ...r.failure,
        title: failureText('title'),
        reason: failureText('reason'),
        action: failureText('action'),
      }
    : null;
  return {
    committed: Boolean(r.committed),
    pushed: Boolean(r.pushed),
    pulled: r.pulled || null,
    error: r.error || null,
    failure,
    skippedLarge: Array.isArray(r.skippedLarge) ? r.skippedLarge : [],
    dataVerificationPending: r.dataVerificationPending === true,
    dataRepairQueued: r.dataRepairQueued === true,
    cancelled: r.cancelled === true,
    deferred: r.deferred === true,
    skipped: r.skipped || null,
    conflicts: Array.isArray(r.conflicts) ? r.conflicts : [],
    sessionWarnings: Array.isArray(r.sessionWarnings) ? r.sessionWarnings : [],
    sessionDeferred: Array.isArray(r.sessionDeferred)
      ? r.sessionDeferred.map(({ file, reason, hint }) => ({ file, reason, hint }))
      : [],
    sessionsForeign: Array.isArray(r.sessionsForeign) ? r.sessionsForeign.map(({ id, file }) => ({ id, file })) : [],
    scopeWarnings: Array.isArray(r.scopeWarnings) ? r.scopeWarnings : [],
    settingsPause,
    settingsPauseVersions:
      r.settingsPauseVersions &&
      typeof r.settingsPauseVersions.own === 'string' &&
      typeof r.settingsPauseVersions.other === 'string'
        ? { own: r.settingsPauseVersions.own, other: r.settingsPauseVersions.other }
        : null,
    settingsVersionReset:
      r.settingsVersionReset && typeof r.settingsVersionReset.from === 'string'
        ? {
            from: r.settingsVersionReset.from,
            to: String(r.settingsVersionReset.to || ''),
            backups: Number(r.settingsVersionReset.backups) || 0,
          }
        : null,
    privacy: r.privacy || null,
    privacyReports: r.privacyReports || [],
    issues: syncIssues(r, locale),
    review: r.review || null,
    needsReview: r.needsReview === true,
    conflictCopies: conflictCopies.map(c => ({
      kind: c.kind,
      id: c.id || null,
      path: c.path,
      copy: c.copy,
      conflictAt: c.conflictAt,
    })),
    backupBranch: r.backupBranch || null,
    backupPushed: r.backupPushed === true,
    restartRequired: r.restartRequired === true,
    historyRebuilt: r.historyRebuilt === true,
    downloadPending: r.downloadPending === true,
    restartHost: r.restartHost || null,
    workspaces: w
      ? {
          total: w.total || 0,
          synced: w.synced || 0,
          pushed: w.pushed || 0,
          pulled: w.pulled || 0,
          skipped: w.skipped || null,
          errors: Array.isArray(w.errors)
            ? w.errors.map(e => ({
                id: e.id,
                title: e.title,
                path: e.path,
                error: e.error,
                operation: e.operation,
                gitError: e.gitError,
              }))
            : [],
          backups: Array.isArray(w.backups)
            ? w.backups.map(b => ({ id: b.id, branch: b.branch, pushed: b.pushed === true }))
            : [],
          created: Array.isArray(w.created)
            ? w.created.map(c => ({ id: c.id, title: c.title, path: c.path, recorded: c.recorded }))
            : [],
        }
      : null,
    durationMs: r.durationMs || null,
    repoSize: r.repoSize ?? null,
    stages: Array.isArray(r.stages)
      ? r.stages.map(s => ({ stage: s.stage, label: localizeRuntimeLabel(locale, s.label), ms: s.ms }))
      : [],
    transfers: Array.isArray(r.transfers)
      ? r.transfers.map(t => ({
          op: t.op,
          label: t.label ? localizeRuntimeLabel(locale, t.label) : null,
          size: t.size,
          speed: t.speed,
          totalObjects: t.totalObjects,
          reused: t.reused,
        }))
      : [],
  };
}
