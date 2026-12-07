import path from 'node:path';
import { message, translate } from './i18n.js';

const TOO_LARGE_REASON = '内容超过单文件扫描上限';

export function syncIssues(result, locale = 'zh') {
  const t = (key, params) => translate(locale, key, params);
  if (!result) return [];
  const reports = result.privacyReports?.length ? result.privacyReports : result.privacy ? [result.privacy] : [];
  const issues = [];
  for (const report of reports)
    for (const finding of report.findings || []) {
      const reasons = finding.reasons || [];
      const tooLarge = reasons.includes(TOO_LARGE_REASON);
      const incomplete =
        finding.file?.startsWith('(') ||
        reasons.some(reason => /检查未完成|无法|上限|不完整|不正确|额外数据|进程异常/.test(reason));
      const code = tooLarge ? 'SCAN_FILE_TOO_LARGE' : incomplete ? 'SCAN_INCOMPLETE' : 'SENSITIVE_CONTENT';
      issues.push({
        code,
        scope: report.label || t('issue.scope.default'),
        file: finding.file,
        lines: [...new Set((finding.matches || []).map(m => m.line))],
        reason: tooLarge
          ? Number.isFinite(finding.size)
            ? t('issue.tooLarge.reason', {
                size: (finding.size / 1048576).toFixed(1),
                limit: ((finding.limit || 8388608) / 1048576).toFixed(0),
              })
            : t('issue.tooLarge.reasonSimple')
          : reasons.join(t('issue.listSeparator')),
        action: tooLarge
          ? report.stage === 'before-commit'
            ? t('issue.tooLarge.actionBefore')
            : t('issue.tooLarge.actionAfter')
          : incomplete
            ? t('issue.incomplete.action')
            : t('issue.sensitive.action'),
        object: finding.object || null,
        location:
          report.root && finding.file && !finding.file.startsWith('(')
            ? path.join(report.root, finding.file)
            : finding.file,
      });
    }
  for (const workspace of result.workspaces?.errors || []) {
    if (reports.some(r => r.workspaceId === workspace.id || r.label === '工作区 ' + workspace.title)) continue;
    const labels = {
      push: t('issue.workspace.pushFailed'),
      fetch: t('issue.workspace.fetchFailed'),
      auth: t('issue.workspace.authFailed'),
      reset: t('issue.workspace.resetFailed'),
    };
    const identity =
      /Author identity unknown|Committer identity unknown|unable to auto-detect email|empty ident|user\.(?:name|email)/i.test(
        workspace.gitError || '',
      );
    const failure = workspace.failure;
    const failureKey = failure?.kind ? 'issue.workspace.failure.' + failure.kind : '';
    const failureText = field =>
      locale === 'zh' || !failureKey
        ? failure?.[field]
        : message(locale, failureKey + '.' + field, undefined, failure[field]);
    const failureReason = failureText('reason') || '';
    issues.push({
      code:
        'WORKSPACE_' +
        (failure
          ? 'PUSH_' + failure.kind.toUpperCase().replace(/-/g, '_')
          : workspace.operation
            ? workspace.operation.toUpperCase() + '_FAILED'
            : String(workspace.error || 'ERROR').toUpperCase()),
      scope: t('issue.scope.workspace', { title: workspace.title || workspace.id }),
      reason: failure
        ? labels[workspace.error] + t('issue.reasonSeparator') + failureReason
        : labels[workspace.error] || String(workspace.error || t('issue.workspace.failed')),
      location: workspace.path,
      ...(failure && { category: failureText('title') }),
      ...(failure?.detail?.length && { detail: failure.detail }),
      action: failure
        ? failureText('action')
        : identity
          ? t('issue.workspace.identityAction')
          : workspace.operation
            ? t('issue.workspace.operationAction')
            : workspace.error === 'auth'
              ? t('issue.workspace.authAction')
              : t('issue.workspace.genericAction'),
    });
  }
  if (!issues.length && result.failure) {
    const failureText = field =>
      locale === 'zh'
        ? result.failure[field]
        : message(
            locale,
            'issue.workspace.failure.' + result.failure.kind + '.' + field,
            undefined,
            result.failure[field],
          );
    issues.push({
      code: 'SYNC_' + result.failure.op.toUpperCase() + '_' + result.failure.kind.toUpperCase().replace(/-/g, '_'),
      scope: t('issue.scope.default'),
      category: failureText('title'),
      reason: failureText('reason'),
      action: failureText('action'),
      ...(result.failure.detail?.length && { detail: result.failure.detail }),
    });
  } else if (!issues.length && result.error)
    issues.push({
      code: 'SYNC_ERROR',
      scope: t('issue.scope.default'),
      reason: String(result.hint || result.error),
      action: t('issue.retryAction'),
    });
  return issues;
}
