// Localize progress labels produced by the sync engine. The engine keeps its
// Chinese labels as the source of truth; exact matches use the host catalog and
// workspace labels are expanded with the project title.
import { localizeKnown, translate } from './i18n.js';

/** @type {Array<[RegExp, string, (match: RegExpExecArray) => Record<string, string>]>} */
const PATTERNS = [
  [/^同步工作区 (.+)…$/u, 'runtime.workspaceSync', match => ({ title: match[1] })],
  [/^拉取工作区 (.+)…$/u, 'runtime.workspacePull', match => ({ title: match[1] })],
  [/^合并工作区 (.+)…$/u, 'runtime.workspaceMerge', match => ({ title: match[1] })],
  [/^工作区 (.+)$/u, 'runtime.workspaceTransfer', match => ({ title: match[1] })],
  [
    /^检查待上传历史… (\d+)\/(\d+) 个内容对象$/u,
    'runtime.privacyProgress',
    match => ({ checked: match[1], total: match[2] }),
  ],
];

/**
 * Translate a progress or transfer label. Unknown text is returned unchanged
 * so an engine message that has no catalog entry yet is never hidden.
 * @param {string} locale
 * @param {string} text
 * @returns {string}
 */
export function localizeRuntimeLabel(locale, text) {
  if (locale === 'zh' || typeof text !== 'string' || !text) return text;
  const exact = localizeKnown(locale, text);
  if (exact !== text) return exact;
  for (const [pattern, key, params] of PATTERNS) {
    const match = pattern.exec(text);
    if (match) return translate(locale, key, params(match));
  }
  return text;
}
