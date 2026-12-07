import fs from 'node:fs';
import path from 'node:path';
import {
  LOCAL_DATA,
  OS_JUNK_FILE,
  safePath,
  digest,
  currentFile,
  atomicJson,
  atomicBytes,
  replaceBytes,
  REPLACE_TEMP_SUFFIX,
} from './recovery.js';
import { isSettingsFile, settingsProjection, restoreLocalSettings } from './settings-projection.js';
export { settingsProjection, restoreLocalSettings } from './settings-projection.js';
import { requireReview, deletionChoice } from './review.js';
import { sessionIdOfLogPath, sessionIdPattern } from './session-path.js';
import { applySessionTransfer, foreignSessionCwd } from './session-transfer.js';
import {
  applyGenerationChoices,
  archivedSessionFiles,
  generationConflictStop,
  loadGenerationChoices,
  selectOrExplain,
} from './generation-conflict.js';
import { parseSessionLog, validateSessionLog, deepEqual } from './merge.js';
import { chooseSessionHistory } from './branch-history.js';
import { compareDshVersions } from './dsh-version.js';
import { clearSettingsVersionReset, readSettingsVersionReset } from './settings-version-reset.js';
import { recordGroupingTransition } from './host-grouping.js';
import { validateTransferSession } from './session-transfer.js';
import { keepSharedSessionEntries, parseWorkspaceRegistry, retainWorkspaceMembership } from './workspace-registry.js';
import { removedSessionIds, sharedRemovalIds, withoutRemovedSessions } from './session-removals.js';
import { describeGitFailure } from './git-failure.js';
import { ensureMergeBase, trimHistory } from './history-trim.js';
import { hostFileLimit, oversizedNewFiles, windowsUnsafeNewFiles } from './host-limits.js';

export const FULL_SCOPE = { sessions: true, attachments: true, settings: true };
export function normalizeScope(value) {
  if (value === null || value === undefined) return { ...FULL_SCOPE };
  if (typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !Object.hasOwn(FULL_SCOPE, k)))
    throw new Error('无效的同步内容范围');
  const result = { ...FULL_SCOPE };
  for (const key of Object.keys(FULL_SCOPE)) {
    if (value[key] !== undefined && typeof value[key] !== 'boolean') throw new Error('同步内容选项必须为布尔值');
    if (value[key] !== undefined) result[key] = value[key];
  }
  return result;
}

// Settings DSH reads, plus ChatSync's own preferences and ignore rules. Plugin
// install manifests, lock files, tool backups and anything else added to the
// data directory are machine-specific and never synced.
const SETTINGS_FILES =
  /^(?:settings\.yaml|cordis\.patch\.yml|profiles\/[^/]+\/cordis\.patch\.yml|dsh-sync\.json|\.gitignore|storages\/session_projcache\.json)$/i;

/** The sync category of a data-directory file, or null when it stays on this machine. */
export function contentKind(file) {
  if (
    /^(?:sessions\/|storages\/session_projcache\/|storages\/workspace\.json$|storages\/sync-meta\/(?:sessions\/|storages\/workspace\.json))/i.test(
      file,
    )
  )
    return 'sessions';
  if (/^attachments\//i.test(file)) return 'attachments';
  if (SETTINGS_FILES.test(file)) return 'settings';
  // A merge ledger travels with the settings file it describes.
  const ledger = /^storages\/sync-meta\/(.+)\.vmap\.json$/i.exec(file);
  if (ledger && SETTINGS_FILES.test(ledger[1])) return 'settings';
  // DSH loads ~/.dsh/AGENTS.md and ~/.dsh/skills; sharing them is opt-in per machine.
  if (/^(?:AGENTS\.md$|skills\/)/i.test(file)) return 'instructions';
  return null;
}

// Which DSH version last wrote the shared settings. Lives only in the transport
// repository (contentKind is null), so it is never imported into the data directory.
export const SETTINGS_WRITER = 'storages/sync-meta/settings-writer.json';
async function settingsWriterVersion(mirror, revision) {
  if (!revision) return null;
  const listed = await mirror.git(['ls-tree', revision, '--', SETTINGS_WRITER]);
  if (!mirror.ok(listed)) throw new Error('无法核对同步仓库的设置版本记录，已停止同步。');
  if (!listed.out.trim()) return null;
  const shown = await mirror.git(['show', `${revision}:${SETTINGS_WRITER}`]);
  if (!mirror.ok(shown)) throw new Error('无法读取同步仓库的设置版本记录，已停止同步。');
  try {
    const version = JSON.parse(shown.out).dshVersion;
    if (typeof version === 'string' && version) return version;
  } catch {
    /* Report unusable records as errors instead of treating them as missing. */
  }
  throw new Error('同步仓库的设置版本记录损坏，已停止同步。');
}
const versionPause = (own, other) =>
  !own
    ? `无法检测本机的 DSH 版本。同步仓库中的设置由 DSH ${other} 写入，本轮暂停同步设置。`
    : compareDshVersions(own, other) === -1
      ? `同步仓库中的设置由较新的 DSH ${other} 写入，本机是 ${own}，本轮暂停同步设置；把这台电脑的 DSH 更新到 ${other} 或更新版本后自动恢复。`
      : `两台电脑的 DSH 版本不同（本机 ${own}，另一台 ${other}），本轮暂停同步设置；请把两台电脑的 DSH 更新到同一版本。`;

// Files the user confirmed for removal from the shared tree (lib/remote-cleanup.js).
// They are removed in the transport repository only; no machine's own copy changes.
const CLEANUP_APPROVAL = LOCAL_DATA + '/remote-cleanup.json';
export function pendingRemoteCleanup(home) {
  let approval;
  try {
    approval = JSON.parse(fs.readFileSync(safePath(home, CLEANUP_APPROVAL), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw new Error('云端清理确认记录损坏，已停止同步；请重新检查后确认');
  }
  if (
    !Array.isArray(approval?.files) ||
    approval.files.some(file => typeof file !== 'string' || contentKind(file) !== null)
  )
    throw new Error('云端清理确认记录无效，已停止同步；请重新检查后确认');
  return new Set(approval.files);
}
export function saveRemoteCleanup(home, approval) {
  atomicJson(safePath(home, CLEANUP_APPROVAL), approval);
}
export function finishRemoteCleanup(home) {
  try {
    fs.unlinkSync(safePath(home, CLEANUP_APPROVAL));
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
}

/** Selected categories for this machine: the shared content scope plus its own instructions switch. */
export function effectiveScope(cfg) {
  return { ...normalizeScope(cfg.contentScope), instructions: cfg.syncInstructions === true };
}

export function scopeMirrorPath(home, cfg) {
  const key = digest(Buffer.from(JSON.stringify([cfg.remote, cfg.branch]))).slice(0, 24);
  return safePath(home, LOCAL_DATA + '/main-views/' + key + '/tree');
}

const excludedPart =
  /^(?:\.git|\.chatsync-local|node_modules|workspace-repos|\.pnpm-store|\.npm-cache|\.dsh-market|\.plugin-manager)$/i;
export function transportable(file) {
  return (
    !file
      .split('/')
      .some(part => excludedPart.test(part) || OS_JUNK_FILE.test(part) || part.endsWith('.chatsync-backups')) &&
    !/^(?:\.credentials\.yaml|\.dsh-sync(?:[.-]|$)|\.dshw-|\.anonymous-user-id|storages\/workspace-local-paths\.json|cache\/|logs\/|(?:electron|dsh-runtimes|llm-deepseek)(?:\/|$))/i.test(
      file,
    ) &&
    !/\.(?:log)$/i.test(file) &&
    !file.toLowerCase().endsWith(REPLACE_TEMP_SUFFIX) &&
    !/^sessions\/.*\/(?:session\.lock|.*\.(?:tmp|lock))$/i.test(file)
  );
}

function walk(root, prefix = '', result = []) {
  for (const item of fs.readdirSync(prefix ? safePath(root, prefix) : root, { withFileTypes: true })) {
    const file = prefix ? prefix + '/' + item.name : item.name;
    if (!transportable(file) || item.isSymbolicLink()) continue;
    if (item.isDirectory()) {
      // Prune before entering a directory. Filtering only after walk() still
      // traversed installed runtimes and Electron's virtual .asar archives.
      if (
        /^(?:sessions|attachments|skills)(?:\/|$)/i.test(file) ||
        /^(?:profiles(?:\/[^/]+)?|storages|storages\/session_projcache(?:\/.*)?|storages\/sync-meta(?:\/(?:sessions|storages)(?:\/.*)?|\/profiles(?:\/[^/]+)?)?)$/i.test(
          file,
        )
      )
        walk(root, file, result);
    } else if (item.isFile()) result.push(file);
  }
  return result;
}

// Evaluate the user's ignore file against the live tree, even when that tree
// has no Git repository. --no-index also protects previously tracked sessions.
export async function ignoredScopePaths(parent, folder, files) {
  if (!files.length) return new Set();
  if (!fs.existsSync(path.join(folder, '.git'))) {
    const initialized = await parent.git(['-C', folder, 'init', '--quiet', '-b', parent.loadConfig().branch]);
    if (!parent.ok(initialized)) throw new Error('无法初始化忽略规则检查，已停止传输');
  }
  const result = await parent.gitInput(
    [
      '-C',
      parent.home,
      '--git-dir=' + path.join(folder, '.git'),
      '--work-tree=' + parent.home,
      'check-ignore',
      '--no-index',
      '-z',
      '--stdin',
    ],
    files.join('\0') + '\0',
  );
  if (result.code !== 0 && result.code !== 1) throw new Error('无法读取本机忽略规则，已停止传输');
  return new Set(result.out.split('\0').filter(Boolean));
}

export async function scopedPreview(parent, cfg, Engine) {
  const scope = effectiveScope(cfg);
  const folder = scopeMirrorPath(parent.home, cfg);
  if (!fs.existsSync(path.join(folder, '.git')))
    return {
      initialized: false,
      remoteFresh: false,
      scopes: [],
      contentScope: scope,
      hint: '内容范围尚未建立传输副本，数量未知；预览未初始化仓库或连接同步仓库',
    };
  const mirror = new Engine(folder, { autoRepo: false });
  const listing = await mirror.git(['--no-optional-locks', 'ls-files', '-z']);
  if (!mirror.ok(listing)) throw new Error('无法读取传输副本');
  const tracked = new Set(listing.out.split('\0'));
  const candidates = walk(parent.home).filter(file => scope[contentKind(file)]);
  const localIgnored = await ignoredScopePaths(parent, folder, candidates);
  const names = candidates.filter(file => !localIgnored.has(file));
  const ignore = await mirror.gitInput(
    ['--no-optional-locks', 'check-ignore', '-z', '--stdin'],
    names.join('\0') + '\0',
  );
  if (ignore.code !== 0 && ignore.code !== 1) throw new Error('无法读取忽略规则');
  const ignored = new Set(ignore.out.split('\0'));
  let previous = {};
  try {
    previous = JSON.parse(fs.readFileSync(safePath(path.dirname(folder), 'scope-files.json'), 'utf8'));
  } catch {}
  const counts = { added: 0, modified: 0, deleted: 0, executable: 0, kind: 'main' };
  for (const file of names) {
    if (ignored.has(file)) continue;
    const raw = fs.readFileSync(safePath(parent.home, file));
    if (digest(raw) === previous[file]?.localHash && !isSettingsFile(file)) continue;
    const value = isSettingsFile(file) ? settingsProjection(raw, file).value : raw;
    const existing = currentFile(safePath(folder, file));
    if (existing && existing.equals(value)) continue;
    if (tracked.has(file)) counts.modified++;
    else counts.added++;
    if (/^(?:cordis\.patch\.yml$|patches\/|profiles\/)|\.(?:[cm]?js|ps1|cmd|bat|sh)$/i.test(file)) counts.executable++;
  }
  for (const file of Object.keys(previous)) if (scope[contentKind(file)] && !names.includes(file)) counts.deleted++;
  const scopes = [counts];
  if (cfg.workspaceSync !== false) {
    const workspacePreview = await parent.localPreview({ workspaceOnly: true });
    scopes.push(...workspacePreview.scopes.filter(item => item.kind !== 'main'));
  }
  return {
    initialized: true,
    remoteFresh: false,
    contentScope: scope,
    scopes,
    hint: '只读候选变化，忽略规则以传输副本为准；未连接同步仓库，云端新改动不包含在数量中',
  };
}

// The session a sessions-category file belongs to (log, title cache, sync ledger);
// null for shared files such as the project registry.
const sessionOwner = file =>
  sessionIdOfLogPath(file) ||
  String(file)
    .split('/')
    .map(part => part.replace(/.json$/i, ''))
    .find(part => sessionIdPattern.test(part)) ||
  null;

// A host append can be caught mid-write. Re-read briefly before treating the
// log as damaged: a completed append continues normally, a file that keeps
// changing is reported as busy, and a stable invalid file is still refused.
export async function readSettledSession(file, first, { attempts = 4, delayMs = 400 } = {}) {
  let current = first;
  for (let i = 0; i < attempts; i++) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    const next = fs.readFileSync(file);
    if (parseSessionLog(next)) return { bytes: next };
    if (next.equals(current)) return { bytes: next };
    current = next;
  }
  return { bytes: current, changing: true };
}

// Create, or rebuild after an interrupted clone, the isolated transport copy.
// Early exits return the sync result itself, without a folder.
async function prepareMirrorFolder(parent, cfg, reason) {
  if (!cfg.remote && cfg.autoRepo !== false) {
    const remote = await parent.bootstrapRemote(cfg, { reason });
    if (parent._bootstrapError) return { error: parent._bootstrapError };
    if (remote) cfg.remote = remote;
  }
  // Seed from remote history, never from unsent local commits containing excluded data.
  if (cfg.remote) {
    parent.step('verify', '检查同步仓库连接与权限…');
    const verified = await parent.verifyPrivateRemote(cfg.remote);
    if (!verified.ok) return { error: verified.error };
    parent._verifiedPrivateRemote = cfg.remote;
  }
  const folder = scopeMirrorPath(parent.home, cfg);
  fs.mkdirSync(folder, { recursive: true });
  let first = !fs.existsSync(path.join(folder, '.git'));
  if (!first) {
    // Git clone leaves .invalid until its branch checkout completes. A killed
    // startup must not turn that partial clone into a permanent scan failure.
    let head;
    try {
      head = fs.readFileSync(path.join(folder, '.git', 'HEAD'), 'utf8').trim();
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      head = '';
    }
    if (!head || head === 'ref: refs/heads/.invalid') {
      const archive = path.join(path.dirname(folder), `incomplete-clone-${Date.now()}-${process.pid}`);
      fs.renameSync(folder, archive);
      fs.mkdirSync(folder);
      parent._transport = null;
      first = true;
      parent.log('warn', '上次建立同步副本未完成，已保留原副本并重新取回；会话原件不变。');
    }
  }
  let rebuilt = false;
  if (!first && cfg.remote && (await remoteHistoryReplaced(parent, cfg, folder))) {
    // The copy only caches the remote; this computer's data stays in the DSH data
    // directory and is exported again below. Merging the unrelated old history would
    // push it back, so the whole copy (with its export records) is set aside.
    const keyDir = path.dirname(folder);
    fs.renameSync(keyDir, `${keyDir}-replaced-${Date.now()}`);
    fs.mkdirSync(folder, { recursive: true });
    parent._transport = null;
    first = rebuilt = true;
    parent.log(
      'warn',
      '同步仓库的历史已重建：这台电脑的旧同步副本已另存，可在「同步仓库与本机存储 → 本机备份」中删除，并按新历史重新建立。',
    );
  }
  if (first && cfg.remote) {
    parent.step('fetch', '首次获取同步数据…');
    const probe = await parent.git(['ls-remote', '--heads', cfg.remote, 'refs/heads/' + cfg.branch]);
    if (!parent.ok(probe)) throw new Error('无法读取范围迁移的云端状态，未上传');
    if (probe.out.trim()) {
      const clone = await parent.git(
        [
          'clone',
          '--progress',
          '--depth=1',
          '--no-local',
          '--no-tags',
          '--config',
          'core.autocrlf=false',
          '--config',
          'core.safecrlf=false',
          '--config',
          'core.longpaths=true',
          '--single-branch',
          '--branch',
          cfg.branch,
          '--',
          cfg.remote,
          folder,
        ],
        120000,
        chunk => parent.liveTransfer('fetch', '同步副本', chunk),
      );
      if (!parent.ok(clone)) {
        const failure = describeGitFailure(clone, 'clone');
        throw new Error('无法取回同步副本：' + failure.reason + '。' + failure.action);
      }
    }
  }
  return { folder, first, rebuilt };
}

// True only when the remote branch exists and shares no commit with this copy.
async function remoteHistoryReplaced(parent, cfg, folder) {
  const remoteRef = `refs/remotes/origin/${cfg.branch}`;
  const fetched = await parent.git(
    ['-C', folder, 'fetch', '--quiet', 'origin', `+refs/heads/${cfg.branch}:${remoteRef}`],
    180000,
  );
  if (!parent.ok(fetched)) return false; // Offline: the ordinary sync reports it.
  for (const ref of ['HEAD', remoteRef])
    if (!parent.ok(await parent.git(['-C', folder, 'rev-parse', '--verify', '-q', ref]))) return false;
  const copy = { git: (args, t) => parent.git(['-C', folder, ...args], t), ok: r => parent.ok(r) };
  // A trimmed copy that cannot fetch its early history is not proof of a rebuilt remote.
  if (!(await ensureMergeBase(copy, 'HEAD', remoteRef))) return false;
  return (await parent.git(['-C', folder, 'merge-base', 'HEAD', remoteRef])).code === 1;
}

// The transport engine shares control, review and recovery state with its parent.
function transportMirror(parent, cfg, scope, folder, Engine) {
  const mirror = parent._transport?.home === folder ? parent._transport : new Engine(folder, {}, parent.log);
  // Only the parent may create or reuse a repository; the mirror never repeats that setup.
  mirror.overrides = {
    ...cfg,
    contentScope: null,
    workspaceSync: false,
    autoRestartAfterRepair: false,
    autoRepo: false,
  };
  mirror._isolatedTransport = true;
  mirror._syncControl = parent._syncControl;
  mirror._offlineSessionApply = parent._offlineSessionApply;
  mirror.loadTransferCatalog = parent.loadTransferCatalog;
  mirror.hostPath = parent.hostPath;
  mirror.hasPendingSessionImport = () => parent.hasPendingSessionImport();
  mirror._safeUploadHeads = parent._safeUploadHeads;
  mirror.runWithRetry = (...args) => parent.runWithRetry.call(mirror, ...args);
  mirror.configPath = () => parent.configPath();
  mirror.recovery = parent.recovery;
  mirror.actorId = () => parent.actorId();
  mirror.localWorkspacePathOverride = id => parent.localWorkspacePathOverride(id);
  mirror.verifyPrivateRemote = remote => parent.verifyPrivateRemote(remote);
  mirror.skipHandoff = true;
  mirror.reviewScope = scope;
  mirror.reviewIncludes = file => transportable(file) && scope[contentKind(file)];
  mirror.onPrivacyBlocked = report => {
    parent.recordPrivacyReport({ ...report, root: report.workspaceId ? report.root : parent.home });
  };
  mirror._pendingReviews = parent._pendingReviews;
  mirror._approvedReviews = parent._approvedReviews;
  mirror._reviewApproval = parent._reviewApproval;
  mirror.requireTransferReview = parent.requireTransferReview;
  mirror.onReviewRequired = review => {
    parent._reviewRequired = review;
  };
  // The mirror survives retries. Bind the original methods, never wrap a wrapper
  // from the preceding attempt (which duplicates progress on every retry).
  mirror.step = (stage, label) => {
    Engine.prototype.step.call(mirror, stage, label);
    parent.step(stage, label);
  };
  mirror.liveTransfer = (...args) => {
    Engine.prototype.liveTransfer.call(mirror, ...args);
    parent.liveTransfer(...args);
  };
  parent._transport = mirror;
  return mirror;
}

// Copy the selected local files into the transport tree. A session caught
// mid-write returns the sync result itself, without a manifest path.
/** @returns {Promise<any>} */
async function exportToMirror(parent, mirror, cfg, scope, folder, first, hostVersion) {
  parent._generationArchived = null;
  const manifestPath = safePath(path.dirname(folder), 'scope-files.json');
  const exportPath = safePath(path.dirname(folder), 'scope-export.json');
  const policyPath = safePath(path.dirname(folder), 'scope-policy.json');
  let previousScope;
  try {
    previousScope = JSON.parse(fs.readFileSync(policyPath, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error('同步范围记录损坏');
  }
  const beforeListing = await mirror.git(['ls-files', '-z']);
  if (!mirror.ok(beforeListing) && fs.existsSync(path.join(folder, '.git')))
    throw new Error('无法读取同步副本文件清单');
  const beforeTracked = new Set(mirror.ok(beforeListing) ? beforeListing.out.split('\0').filter(Boolean) : []);
  const cleanup = pendingRemoteCleanup(parent.home);
  const excludedTracked = [...beforeTracked].filter(file => !transportable(file) || cleanup?.has(file));
  if (excludedTracked.length) {
    const removed = await mirror.git(['rm', '-f', '--ignore-unmatch', '--', ...excludedTracked]);
    if (!mirror.ok(removed)) throw new Error('无法排除旧同步副本中的本机文件，已停止传输');
  }
  let previous = {};
  try {
    previous = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error('同步范围记录损坏，已停止');
  }
  let exported = {};
  try {
    exported = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') throw new Error('传输副本导出记录损坏，已停止');
  }
  const candidates = walk(parent.home).filter(file => scope[contentKind(file)]);
  const ignored = await ignoredScopePaths(parent, folder, candidates);
  const removed = removedSessionIds(parent);
  const limit = hostFileLimit(cfg.remote);
  const oversized = oversizedNewFiles(
    parent.home,
    candidates.filter(file => !ignored.has(file)),
    beforeTracked,
    limit,
  );
  for (const { file, size } of oversized) (parent._skippedLarge ||= []).push({ file, size, limit: limit.label });
  const skipped = new Set(oversized.map(entry => entry.file));
  for (const file of windowsUnsafeNewFiles(
    candidates.filter(name => !ignored.has(name)),
    beforeTracked,
  )) {
    (parent._skippedLarge ||= []).push({
      file,
      size: currentFile(safePath(parent.home, file))?.length ?? 0,
      reason: 'Windows 不允许这个文件名',
    });
    skipped.add(file);
  }
  const generationChoices = loadGenerationChoices(parent.home);
  for (const file of archivedSessionFiles(generationChoices)) skipped.add(file);
  const names = candidates.filter(file => !ignored.has(file) && !skipped.has(file) && !removed.has(sessionOwner(file)));
  const namesSet = new Set(names);
  // Sessions in the shared copy that this computer does not have. It cannot
  // have regrouped, archived or unpinned them, so their registry entries stay.
  const localSessions = parent.localSessionIds();
  const absentSessions = new Set(
    [...beforeTracked].map(sessionIdOfLogPath).filter(id => id && !localSessions.has(id) && !removed.has(id)),
  );
  const initialHashes = {};
  const divergentExports = new Set();
  for (const file of names) {
    let original = fs.readFileSync(safePath(parent.home, file));
    if (sessionIdOfLogPath(file) && !parseSessionLog(original)) {
      const settled = await readSettledSession(safePath(parent.home, file), original);
      if (settled.changing)
        return {
          error: 'session-being-written',
          hint: '会话正在生成或写入，本轮已暂停传输，原件未改动。等这段回复结束后再同步：' + file,
        };
      original = settled.bytes;
      if (!parseSessionLog(original))
        return {
          error: validateSessionLog(original).reason || 'invalid-session-log',
          hint: '本机会话不完整或序号不连续，已停止传输；未修改原件：' + file,
        };
    }
    if (sessionIdOfLogPath(file)) await validateTransferSession(parent, file, original);
    if (file === 'storages/workspace.json') parseWorkspaceRegistry(original);
    initialHashes[file] = digest(original);
    const destination = safePath(folder, file);
    const existing = currentFile(destination);
    // The shared registry never lists a session removed from sync.
    const value = isSettingsFile(file)
      ? settingsProjection(original, file).value
      : file === 'storages/workspace.json'
        ? keepSharedSessionEntries(parent, withoutRemovedSessions(original, removed), existing, absentSessions, {
            neverSeen: !previous[file] && !exported[file],
            removed,
          })
        : original;
    // An unchanged local copy must not replace updates downloaded while its scope was off.
    if (previous[file]?.localHash === initialHashes[file] || exported[file]?.localHash === initialHashes[file]) {
      if (isSettingsFile(file) && existing) fs.writeFileSync(destination, settingsProjection(existing, file).value);
      if (file === 'storages/workspace.json' && existing)
        fs.writeFileSync(destination, withoutRemovedSessions(existing, removed));
      continue;
    }
    const selected = existing && sessionIdOfLogPath(file) ? await chooseSessionHistory(parent, value, existing) : null;
    if (
      existing &&
      !existing.equals(value) &&
      !selected?.ok &&
      (first || (previous[file] && digest(existing) !== previous[file].transportHash))
    ) {
      parent.recovery.save(
        {
          kind: 'main',
          path: file,
          status: 'merged',
          kept: 'local',
          reason: first ? 'scope-migration' : 'scope-overlap',
        },
        { local: original, remote: existing },
      );
    }
    // A deferred remote suffix must survive a retry exporting an older prefix.
    if (selected && !selected.ok) divergentExports.add(file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, selected?.ok ? selected.value : value);
    exported[file] = { localHash: initialHashes[file] };
  }
  // DSH has no delete-conversation action: session data missing here was lost, not
  // deleted. It stays in the shared copy and the import below restores it; only an
  // explicit removal receipt retires a session. Other files missing in bulk wait for
  // the user to choose between deleting them everywhere and restoring them here.
  const missing = [];
  for (const file of new Set([...Object.keys(previous), ...Object.keys(exported)])) {
    if (ignored.has(file)) continue; // Excluding a local original is never a deletion request.
    if (!transportable(file) || !scope[contentKind(file)] || namesSet.has(file)) continue;
    if (contentKind(file) === 'sessions' && !removed.has(sessionOwner(file))) continue;
    missing.push(file);
  }
  const lostFiles = missing.filter(file => contentKind(file) !== 'sessions').sort();
  const syncedFiles = Object.keys(previous).filter(
    file => scope[contentKind(file)] && contentKind(file) !== 'sessions' && !ignored.has(file),
  ).length;
  let restoreLost = false;
  mirror._localDeletionsConfirmed = false;
  if (lostFiles.length >= 10 || (lostFiles.length >= 3 && lostFiles.length * 2 >= syncedFiles)) {
    const choice = deletionChoice(
      parent,
      { kind: 'local-deletions', remote: cfg.remote, branch: cfg.branch, files: lostFiles },
      lostFiles,
    );
    if ('review' in choice) return { error: '同步已暂停，等待确认预览', needsReview: true, review: choice.review };
    restoreLost = choice.decision === 'restore';
    mirror._localDeletionsConfirmed = choice.decision === 'delete';
  }
  for (const file of missing) {
    if (restoreLost && contentKind(file) !== 'sessions') continue;
    const destination = safePath(folder, file);
    if (fs.existsSync(destination)) fs.unlinkSync(destination);
    initialHashes[file] = null;
    exported[file] = { localHash: null };
  }
  // A paused import must not export the same old source over the staged merge on retry.
  // Otherwise the next preview names a different commit and can never be accepted.
  atomicJson(exportPath, exported);
  if (scope.settings && hostVersion) {
    const writer = safePath(folder, SETTINGS_WRITER),
      record = Buffer.from(JSON.stringify({ dshVersion: hostVersion }) + '\n');
    if (!currentFile(writer)?.equals(record)) {
      fs.mkdirSync(path.dirname(writer), { recursive: true });
      fs.writeFileSync(writer, record);
    }
  }
  const generationArchived = await applyGenerationChoices(mirror, folder, generationChoices);
  if (generationArchived.length) parent._generationArchived = generationArchived;
  return {
    manifestPath,
    exportPath,
    policyPath,
    previousScope,
    beforeTracked,
    cleanup,
    previous,
    exported,
    ignored,
    removed,
    initialHashes,
    divergentExports,
  };
}

// An exit upload applies nothing; it only reports whether downloads remain.
async function finishUploadOnly(parent, mirror, folder, scope, { initialHashes, removed }, result, reason, opts) {
  const files = await mirror.git(['ls-files', '-z']);
  if (!mirror.ok(files)) throw new Error('无法核对退出上传后的待取回内容');
  const uploadCandidates = files.out
    .split('\0')
    .filter(
      file =>
        file &&
        !(file === '.gitignore' && !Object.hasOwn(initialHashes, file)) &&
        transportable(file) &&
        scope[contentKind(file)],
    );
  const uploadIgnored = await ignoredScopePaths(parent, folder, uploadCandidates);
  const uploadSessions = selectOrExplain(uploadCandidates, folder);
  const pending = uploadCandidates
    .filter(
      file =>
        !uploadIgnored.has(file) &&
        !removed.has(sessionOwner(file)) &&
        (!sessionIdOfLogPath(file) || uploadSessions.has(file)),
    )
    .some(file => {
      const own = currentFile(safePath(parent.home, file)),
        incoming = currentFile(safePath(folder, file));
      const value = isSettingsFile(file) && own ? settingsProjection(own, file).value : own;
      if (value === null || incoming === null) return true;
      // Each computer keeps its own project paths; only other differences await a download.
      if (file === 'storages/workspace.json')
        return !deepEqual(
          JSON.parse(value.toString()),
          JSON.parse(retainWorkspaceMembership(parent, value, incoming, new Set()).toString()),
        );
      return !value.equals(incoming);
    });
  const workspaces = await parent.syncAllWorkspaces(parent.loadConfig(), reason, opts);
  return {
    ...result,
    workspaces,
    contentScope: scope,
    ...(pending ? { downloadPending: true, pendingReason: 'exit-upload-only' } : {}),
  };
}

// Import only selected tracked paths. Excluded remote files stay in the mirror.
async function collectIncomingChanges(
  parent,
  mirror,
  folder,
  scope,
  result,
  { ignored, removed: removedBefore, initialHashes, beforeTracked, previous },
) {
  // A removal decided on another computer may arrive in this very round.
  const removed = new Set([...removedBefore, ...sharedRemovalIds(folder)]);
  const listing = await mirror.git(['ls-files', '-z']);
  if (!mirror.ok(listing)) throw new Error('无法读取传输结果');
  const incomingCandidates = listing.out
    .split('\0')
    .filter(file => file && transportable(file) && scope[contentKind(file)]);
  const ignoredIncoming = await ignoredScopePaths(parent, folder, incomingCandidates);
  // A session another OS created stays in the shared copy but is never imported
  // here, nor listed in this computer's project registry. It is not a removal.
  const kept = incomingCandidates.filter(file => !ignoredIncoming.has(file) && !removed.has(sessionOwner(file)));
  const local = parent.localSessionIds();
  const foreign = new Map();
  for (const file of selectOrExplain(kept, folder)) {
    const id = sessionIdOfLogPath(file);
    if (local.has(id)) continue;
    if (foreignSessionCwd(parent.sessionCwdOf(safePath(folder, file)), parent.hostPath || path)) foreign.set(id, file);
  }
  if (foreign.size) result.sessionsForeign = [...foreign].map(([id, file]) => ({ id, file }));
  const held = new Set([...removed, ...foreign.keys()]);
  const incoming = kept.filter(file => !foreign.has(sessionOwner(file)));
  const incomingSet = new Set(incoming);
  const selectedSessions = selectOrExplain(incoming, folder);
  parent.sendGuard?.require([...selectedSessions].map(sessionIdOfLogPath));
  const changes = [];
  const deferred = new Set();
  let localSessionChanged = false;
  let settledRegistry = null;
  for (const file of new Set([...incoming, ...Object.keys(initialHashes)])) {
    if (ignored.has(file) || ignoredIncoming.has(file) || held.has(sessionOwner(file))) continue;
    // Historical immutable generations remain in Git; only the host-selected
    // highest generation is eligible for import. Never materialize retired logs.
    if (sessionIdOfLogPath(file) && incomingSet.has(file) && !selectedSessions.has(file)) continue;
    const target = safePath(parent.home, file),
      before = currentFile(target);
    const expected = initialHashes[file] ?? null;
    if ((before === null ? null : digest(before)) !== expected) {
      result.scopeWarnings = [...(result.scopeWarnings || []), '同步期间本机文件发生变化，未覆盖：' + file];
      deferred.add(file);
      if (sessionIdOfLogPath(file)) localSessionChanged = true;
      continue;
    }
    let after = incomingSet.has(file) ? currentFile(safePath(folder, file)) : null;
    if (file === 'storages/workspace.json') {
      after = retainWorkspaceMembership(
        parent,
        before,
        withoutRemovedSessions(after, held),
        new Set([...parent.localSessionIds(), ...[...selectedSessions].map(sessionIdOfLogPath)]),
        held,
      );
      settledRegistry = after;
    }
    if (after === null && !beforeTracked.has(file) && !previous[file]) continue;
    if (isSettingsFile(file) && after === null && before) {
      result.scopeWarnings = [...(result.scopeWarnings || []), '云端删除的设置保留本机原件：' + file];
      deferred.add(file);
      continue;
    }
    if (isSettingsFile(file) && after) after = restoreLocalSettings(after, before, file);
    if ((after === null ? null : digest(after)) !== expected) changes.push({ file, target, before, after });
  }
  return { incomingSet, selectedSessions, changes, deferred, localSessionChanged, settledRegistry };
}

// Large, first-time, widened or executable downloads wait for confirmation.
async function downloadReview(parent, mirror, scope, previousScope, changes) {
  const counts = { added: 0, modified: 0, deleted: 0 };
  for (const change of changes) {
    if (change.after === null) counts.deleted++;
    else if (change.before === null) counts.added++;
    else counts.modified++;
  }
  const executable = changes
    .filter(c =>
      /^(?:settings\.yaml$|cordis\.patch\.yml$|patches\/|profiles\/[^/]+\/(?:cordis(?:\.patch)?\.ya?ml|package\.json)$)/i.test(
        c.file,
      ),
    )
    .map(c => c.file);
  const reasons = [];
  if (!previousScope && changes.some(c => c.file !== '.gitignore')) reasons.push('首次按内容范围写入本机');
  if (previousScope && Object.keys(scope).some(key => scope[key] && !previousScope[key]))
    reasons.push('扩大同步内容范围');
  if (counts.deleted >= 10 || (counts.deleted >= 3 && counts.deleted >= changes.length / 2)) reasons.push('删除较多');
  if (executable.length) reasons.push('设置或可执行配置变化');
  if (!reasons.length) return null;
  const review = requireReview(
    parent,
    {
      direction: 'download',
      scope,
      remote: parent.loadConfig().remote,
      to: await mirror.rev('HEAD'),
      changes: changes.map(c => ({
        file: c.file,
        before: c.before === null ? null : digest(c.before),
        after: c.after === null ? null : digest(c.after),
      })),
    },
    reasons,
    counts,
    executable,
  );
  return review;
}

// Transactional import, with originals stored outside the transported tree.
async function applyIncomingChanges(
  parent,
  folder,
  scope,
  result,
  { previous, exported, manifestPath, exportPath, policyPath },
  { changes, deferred, incomingSet, localSessionChanged, settledRegistry },
  appliedSessions,
  sessionsBefore,
) {
  const control = parent._syncControl;
  if (control) control.maskDepth = (control.maskDepth || 0) + 1;
  try {
    const saveOriginal = change =>
      parent.recovery.save(
        { kind: 'scope-backup', path: change.file, status: 'pending' },
        { local: change.before, remote: change.after },
      );
    const backups = changes.map(change => {
      if (change.before === null) return null; // No original is being overwritten.
      if (sessionIdOfLogPath(change.file) && change.after) {
        const before = parseSessionLog(change.before),
          after = parseSessionLog(change.after);
        // The original prefix remains in the append-only host log. Do not copy
        // the entire conversation twice for every successful appended suffix.
        if (before && after && before.length <= after.length && deepEqual(before, after.slice(0, before.length)))
          return null;
      }
      return saveOriginal(change);
    });
    const applied = [];
    try {
      // Ordinary file rollback must never rewrite a session that has been appended.
      for (const change of changes.filter(
        c => !c.file.startsWith('sessions/') && c.file !== 'storages/workspace.json',
      )) {
        const current = currentFile(change.target);
        if ((current === null ? null : digest(current)) !== (change.before === null ? null : digest(change.before)))
          throw new Error('导入前文件已变化，已停止并回滚');
        applied.push(change);
        if (change.after === null) {
          if (fs.existsSync(change.target)) fs.unlinkSync(change.target);
        } else replaceBytes(change.target, change.after);
      }
    } catch (e) {
      for (const change of applied.reverse()) {
        if (change.before === null) {
          if (fs.existsSync(change.target)) fs.unlinkSync(change.target);
        } else replaceBytes(change.target, change.before);
      }
      throw e;
    }
    parent.step('apply', '通过宿主应用会话；保留正在写入的本机内容…');
    for (const change of changes.filter(c => c.file.startsWith('sessions/'))) {
      const outcome = await applySessionTransfer(parent, change.file, change.after, change.before);
      if (outcome.applied) appliedSessions.add(sessionIdOfLogPath(change.file));
      if (outcome.deferred) {
        const index = changes.indexOf(change);
        if (!backups[index]) backups[index] = saveOriginal(change);
        deferred.add(change.file);
        result.sessionDeferred = [...(result.sessionDeferred || []), { file: change.file, ...outcome }];
        result.scopeWarnings = [...(result.scopeWarnings || []), outcome.hint + '：' + change.file];
      }
    }
    for (const change of changes.filter(c => c.file === 'storages/workspace.json')) {
      // Never advertise membership for session content that is not yet applied.
      if (result.sessionDeferred?.length || localSessionChanged) {
        deferred.add(change.file);
        continue;
      }
      const current = currentFile(change.target);
      if ((current === null ? null : digest(current)) !== (change.before === null ? null : digest(change.before))) {
        deferred.add(change.file);
        result.scopeWarnings = [...(result.scopeWarnings || []), '项目登记在同步期间变化，保留本机版本'];
        continue;
      }
      if (change.after !== null) {
        parseWorkspaceRegistry(change.after);
        recordGroupingTransition(parent, change.before, change.after);
        fs.mkdirSync(path.dirname(change.target), { recursive: true });
        atomicBytes(change.target, change.after);
      } else {
        deferred.add(change.file);
        result.scopeWarnings = [...(result.scopeWarnings || []), '云端删除的项目登记保留本机原件'];
      }
    }
    for (let i = 0; i < backups.length; i++)
      if (backups[i])
        parent.recovery.finish(backups[i].id, { status: deferred.has(changes[i].file) ? 'deferred' : 'applied' });
    const next = { ...previous };
    for (const file of Object.keys(next)) if (scope[contentKind(file)] && !deferred.has(file)) delete next[file];
    for (const file of walk(parent.home))
      if (scope[contentKind(file)] && incomingSet.has(file)) {
        if (deferred.has(file)) continue;
        const local = fs.readFileSync(safePath(parent.home, file));
        const projected = isSettingsFile(file) ? settingsProjection(local, file).value : local;
        const remote = currentFile(safePath(folder, file));
        // Do not mark a concurrent append, or host format migration, as uploaded.
        const sessionEqual =
          remote && sessionIdOfLogPath(file) && deepEqual(parseSessionLog(local), parseSessionLog(remote));
        // This computer's form of the shared registry is in sync, not a change to upload.
        const registrySettled = file === 'storages/workspace.json' && settledRegistry?.equals(local);
        if (!remote || (!projected.equals(remote) && !sessionEqual && !registrySettled)) {
          deferred.add(file);
          continue;
        }
        next[file] = { localHash: digest(local), transportHash: digest(remote) };
      }
    atomicJson(manifestPath, next);
    atomicJson(exportPath, {
      ...exported,
      ...Object.fromEntries(Object.entries(next).map(([file, value]) => [file, { localHash: value.localHash }])),
    });
    atomicJson(policyPath, scope);
    if (
      changes.some(change => change.file === 'storages/workspace.json' && !deferred.has(change.file)) ||
      [...parent.localSessionIds()].some(id => !sessionsBefore.has(id))
    )
      result.restartRequired = true;
  } finally {
    if (control) control.maskDepth--;
  }
}

// Main-session proof is independent of unrelated project upload failures.
// Compare the actual host bytes with the merged, fetched history. A deferred
// write, excluded session, or preserved divergent branch cannot release sends.
async function verifySentSessions(
  parent,
  folder,
  result,
  selectedSessions,
  deferred,
  divergentExports,
  appliedSessions,
) {
  const blocked = new Set([...divergentExports, ...(result.sessionWarnings || []).map(w => w.path)]);
  const verified = [];
  for (const file of selectedSessions) {
    if (!blocked.has(file) && appliedSessions.has(sessionIdOfLogPath(file))) {
      verified.push(sessionIdOfLogPath(file));
      continue;
    }
    if (deferred.has(file) || blocked.has(file)) continue;
    const local = currentFile(safePath(parent.home, file)),
      remote = currentFile(safePath(folder, file));
    if (!local || !remote) continue;
    const choice = await chooseSessionHistory(parent, local, remote);
    if (choice.ok && choice.value.equals(local)) verified.push(sessionIdOfLogPath(file));
  }
  parent.sendGuard.verify(verified);
  result.verifiedSessionIds = verified;
}

export async function scopedSync(parent, cfg, reason, opts, Engine) {
  const scope = effectiveScope(cfg);
  const sessionsBefore = new Set(parent.localSessionIds());
  const prepared = await prepareMirrorFolder(parent, cfg, reason);
  if (!prepared.folder) return prepared;
  const { folder, first } = prepared;
  parent.step('analyze', '核对本机会话、附件与设置…');
  const mirror = transportMirror(parent, cfg, scope, folder, Engine);
  // A newer DSH may write settings in a format an older one cannot read. The older
  // side neither sends nor applies settings; a newer DSH reads what an older one
  // wrote (DSH's own upgrade path), so it keeps syncing and takes over the record.
  // When a writer is recorded, an unknown local version also pauses settings.
  const hostVersion = parent.hostDshVersion();
  let settingsPausedBy = null;
  let settingsUploadBlocked;
  const reset = readSettingsVersionReset(parent.home);
  let resetApproved = false;
  /** @type {Awaited<ReturnType<typeof exportToMirror>>} */
  let exportState;
  mirror._settingsUploadGate = null;
  const exportSnapshot = async (remoteHead, fetchFailed) => {
    if (scope.settings && cfg.remote) {
      if (fetchFailed) {
        scope.settings = false;
        mirror._safeUploadHeads.delete('main');
        mirror._settingsUploadGate = () =>
          (settingsUploadBlocked = '无法取得云端设置版本，本轮保留本地快照，请联网后重新同步。');
      } else {
        const other = await settingsWriterVersion(mirror, remoteHead);
        if (reset && hostVersion) {
          resetApproved =
            reset.remote === cfg.remote &&
            reset.branch === cfg.branch &&
            reset.own === hostVersion &&
            reset.remoteCommit === remoteHead &&
            reset.acknowledged === other;
          if (!resetApproved) clearSettingsVersionReset(parent.home);
        }
        if (other && other !== hostVersion && compareDshVersions(hostVersion, other) !== 1 && !resetApproved) {
          settingsPausedBy = other;
          scope.settings = false;
          mirror._safeUploadHeads.delete('main');
          // An interrupted upload may leave settings in an unpublished commit, even if a
          // later commit restores the original tree. Combined diffs exclude changes a
          // merge merely inherited from a parent, including the fetched remote commit.
          mirror._settingsUploadGate = async head => {
            const diff = await mirror.git(['diff', '--name-only', '--no-renames', '-z', remoteHead, head, '--']);
            const changesSettings = files =>
              files.split('\0').some(file => file === SETTINGS_WRITER || contentKind(file) === 'settings');
            const blocked = hostVersion
              ? '同步副本还有待处理的设置变更，已暂停上传。请将本机 DSH 更新到提示的版本后重试。'
              : '无法检测本机的 DSH 版本，且同步副本还有待处理的设置变更，已暂停上传。';
            if (!mirror.ok(diff) || changesSettings(diff.out)) return (settingsUploadBlocked = blocked);
            const history = await mirror.git([
              'log',
              '--format=',
              '--root',
              '-c',
              '--name-only',
              '--no-renames',
              '-z',
              `${remoteHead}..${head}`,
              '--',
            ]);
            if (!mirror.ok(history) || changesSettings(history.out)) return (settingsUploadBlocked = blocked);
          };
        }
      }
    }
    exportState = await exportToMirror(parent, mirror, cfg, scope, folder, first, hostVersion);
    return exportState.manifestPath ? null : exportState;
  };
  const result = await mirror._syncOnce(reason, { ...opts, exportSnapshot });
  if (prepared.rebuilt) result.historyRebuilt = true;
  if (parent._generationArchived?.length) {
    result.generationArchived = parent._generationArchived;
    parent._generationArchived = null;
  }
  parent._verifiedPrivateRemote = mirror._verifiedPrivateRemote;
  parent.throwIfCancelled();
  if (settingsPausedBy) {
    result.settingsPause = versionPause(hostVersion, settingsPausedBy);
    if (!result.error) result.settingsPause += '会话和附件照常同步。';
    if (hostVersion) result.settingsPauseVersions = { own: hostVersion, other: settingsPausedBy };
  }
  if (settingsUploadBlocked) result.hint = settingsUploadBlocked;
  if (result.error) return result;
  if (!exportState?.manifestPath) return { error: '本轮未生成同步快照，请重新同步。' };
  const { cleanup, divergentExports } = exportState;
  // A confirmed cleanup is done once the shared tree no longer holds those files.
  if (cleanup && cfg.remote) {
    const remaining = await mirror.git(['ls-tree', '-r', '-z', '--name-only', `refs/remotes/origin/${cfg.branch}`]);
    if (mirror.ok(remaining) && !remaining.out.split('\0').some(file => cleanup.has(file))) {
      finishRemoteCleanup(parent.home);
      result.remoteCleanup = cleanup.size;
    }
  }
  if (resetApproved && result.pushed) {
    const recorded = await settingsWriterVersion(mirror, `refs/remotes/origin/${cfg.branch}`);
    if (recorded === hostVersion) {
      clearSettingsVersionReset(parent.home);
      result.settingsVersionReset = { from: reset.acknowledged, to: hostVersion, backups: reset.backups };
    }
  }
  if (opts.uploadOnly) {
    try {
      return await finishUploadOnly(parent, mirror, folder, scope, exportState, result, reason, opts);
    } catch (error) {
      const stopped = generationConflictStop(result, error);
      if (stopped) return stopped;
      throw error;
    }
  }
  let incoming;
  try {
    incoming = await collectIncomingChanges(parent, mirror, folder, scope, result, exportState);
  } catch (error) {
    const stopped = generationConflictStop(result, error);
    if (stopped) return stopped;
    throw error;
  }
  const { changes, deferred, selectedSessions, localSessionChanged } = incoming;
  const review = await downloadReview(parent, mirror, scope, exportState.previousScope, changes);
  if (review) return { ...result, error: '同步已暂停，等待确认预览', needsReview: true, review };
  parent.throwIfCancelled();
  const appliedSessions = new Set();
  await applyIncomingChanges(parent, folder, scope, result, exportState, incoming, appliedSessions, sessionsBefore);
  parent.throwIfCancelled();
  if (parent.sendGuard && cfg.remote)
    await verifySentSessions(parent, folder, result, selectedSessions, deferred, divergentExports, appliedSessions);
  const workspaces = await parent.syncAllWorkspaces(parent.loadConfig(), reason, opts);
  const lifecyclePending =
    localSessionChanged ||
    result.sessionDeferred?.some(d =>
      ['session-api-unavailable', 'host-running', 'session-writer-held'].includes(d.reason),
    );
  if (lifecyclePending) {
    result.downloadPending = true;
    result.pendingReason = 'host-running';
  }
  try {
    await trimHistory(mirror, cfg);
  } catch (error) {
    parent.log('warn', '缩短同步副本历史失败（不影响同步）：' + error.message);
  }
  return {
    ...result,
    workspaces,
    contentScope: scope,
    ...(result.scopeWarnings?.length && !lifecyclePending
      ? { error: '部分内容未应用，已保留本机原件；请查看提示后重试' }
      : {}),
  };
}
