// HTTP layer of the plugin entry (lib/index.js): the startup sync gate.
import { pendingDataVerification } from '../data-health.js';
import { syncIssues } from '../diagnostics.js';
import { message } from '../i18n.js';
import { summarize, lastDetail } from './summary.js';

/**
 * Replace the stored Chinese startup message with the requester's language.
 * Stored fields stay untouched so a later request can choose another language.
 * @param {any} startup
 * @param {'zh' | 'en' | 'ru'} locale
 */
export function localizeStartup(startup, locale = 'zh') {
  if (!startup) return startup;
  const { messageCode, messageParams, result, ...rest } = startup;
  if (result) {
    rest.issues = syncIssues(result, locale);
    rest.detail = lastDetail(result, locale);
  }
  return { ...rest, message: message(locale, messageCode, messageParams, startup.message) };
}

export function createStartup({ engine, cfg, previousSync }) {
  // First-run setup stays accessible until a repository has been configured.
  const startupRequired =
    Boolean(cfg.remote) &&
    cfg.autoPullOnStart !== false &&
    cfg.enabled !== false &&
    !pendingDataVerification(engine).length;
  const startup = { required: startupRequired, phase: startupRequired ? 'running' : 'ready', message: '' };
  let startupPromise = null;
  let startupAttempt = 0;
  const setMessage = (code, params, fallback) => {
    startup.message = fallback;
    startup.messageCode = code;
    startup.messageParams = params;
  };
  const runStartup = approval => {
    if (startupPromise) return startupPromise;
    const attempt = ++startupAttempt;
    startup.phase = 'running';
    setMessage('startup.running', undefined, '启动同步中，请稍候…');
    delete startup.review;
    delete startup.issues;
    delete startup.detail;
    startupPromise = engine
      .syncOnce('startup', { forceCommit: true, waitForLock: true, approval })
      .then(result => {
        if (attempt !== startupAttempt) return result;
        if (result.cancelled) {
          startup.phase = 'offline';
          setMessage('startup.cancelled', undefined, '本次同步已取消，离线使用。');
          return result;
        }
        if (result.needsReview && !result.privacy && result.review) {
          startup.review = result.review;
          startup.phase = 'review';
          setMessage('startup.review', undefined, '同步等待你的确认，尚未完成。');
          return result;
        }
        if (result.error || result.workspaces?.errors?.length) {
          startup.result = result;
          startup.issues = syncIssues(result);
          startup.detail = lastDetail(result);
          throw new Error(summarize(result));
        }
        startup.phase = result.downloadPending ? 'pending' : 'ready';
        delete startup.result;
        if (result.downloadPending)
          setMessage('startup.pending', undefined, '部分旧会话等待安全写入；新会话与草稿可继续使用。');
        else setMessage(null, undefined, '');
        return result;
      })
      .catch(e => {
        if (attempt === startupAttempt) {
          startup.phase = 'error';
          setMessage(null, undefined, e.message);
          startup.issues ||= syncIssues({ error: e.message });
        }
        return { error: e.message };
      })
      .finally(() => {
        startupPromise = null;
      });
    return startupPromise;
  };
  if (
    startup.required &&
    previousSync?.source === 'startup-offline' &&
    !previousSync.result?.needsReview &&
    !/另一 DSH 进程正在同步/.test(previousSync.result?.error || '') &&
    (previousSync.result?.error ||
      previousSync.result?.downloadPending ||
      previousSync.result?.workspaces?.errors?.length)
  ) {
    startup.phase = 'error';
    startup.result = previousSync.result;
    setMessage(null, undefined, summarize(previousSync.result));
    startup.issues = syncIssues(previousSync.result);
    startup.detail = lastDetail(previousSync.result);
  }
  engine.onSyncOutcome = result => {
    // A later successful manual round supersedes an old offline/review snapshot.
    if (result.error || result.cancelled || result.deferred || result.needsReview || result.downloadPending) return;
    delete startup.review;
    delete startup.issues;
    delete startup.detail;
    delete startup.result;
    startup.phase = 'ready';
    setMessage(null, undefined, '');
  };
  // Going offline abandons the running attempt; its late result is ignored.
  const goOffline = async () => {
    ++startupAttempt; // A late result must not reopen the gate or schedule a restart.
    startup.phase = 'cancelling';
    setMessage('startup.stopping', undefined, '正在停止同步，已保存的改动会保留…');
    await engine.cancelSync();
    if (startupPromise) await startupPromise;
    startup.phase = 'offline';
    setMessage('startup.offline', undefined, '本次离线使用，尚未确认云端最新数据。');
  };
  return { startup, runStartup, goOffline };
}
