import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { localizeKnown, requestLocale, translate } from '../lib/i18n.js';
import { localizeStartup } from '../lib/http/startup.js';
import { summarize, settingsResetText, lastDetail } from '../lib/http/summary.js';
import { localizeRuntimeLabel } from '../lib/runtime-i18n.js';
import { syncIssues } from '../lib/diagnostics.js';

const root = new URL('../', import.meta.url);
const locales = ['zh', 'en', 'ru'];
const catalogs = Object.fromEntries(
  locales.map(id => [id, JSON.parse(fs.readFileSync(new URL(`locale/messages/${id}.json`, root), 'utf8'))]),
);

test('host message catalogs keep the same non-empty keys', () => {
  const keys = Object.keys(catalogs.zh).sort();
  for (const id of locales) {
    assert.deepEqual(Object.keys(catalogs[id]).sort(), keys, `${id} must keep the zh key set`);
    for (const key of keys) assert.ok(catalogs[id][key].trim(), `${id}.${key} must not be empty`);
  }
});

test('requestLocale reads the header, then the cookie, and keeps Chinese by default', () => {
  assert.equal(requestLocale({ headers: {} }), 'zh');
  assert.equal(requestLocale({ headers: { 'x-dsh-locale': 'ru-RU' } }), 'ru');
  assert.equal(requestLocale({ headers: { 'x-dsh-locale': 'en' } }), 'en');
  assert.equal(requestLocale({ headers: { cookie: 'a=1; dsh_sync_locale=ru; b=2' } }), 'ru');
  assert.equal(requestLocale({ headers: { 'x-dsh-locale': 'ja' } }), 'en');
  assert.equal(requestLocale({ headers: { cookie: 'dsh_sync_locale=%72%75' } }), 'ru');
});

test('the sync summary follows the response language', () => {
  assert.equal(summarize({}), '已是最新,无需变更');
  assert.equal(summarize({}, 'en'), 'Already up to date; nothing to change');
  assert.equal(summarize({}, 'ru'), 'Уже актуально; изменений нет');
  assert.match(summarize({ pushed: true }, 'en'), /Pushed to the cloud/);
  assert.match(summarize({ conflicts: [1, 2] }, 'ru'), /Обработано конфликтов.*2/);
  assert.equal(
    settingsResetText({ from: '0.2.2', backups: 2 }, 'en'),
    'Cleared the DSH 0.2.2 settings version record; settings sync resumed. The previous settings were saved as 2 recovery records.',
  );
});

test('startup messages are localized per request without changing the stored fallback', () => {
  const startup = { phase: 'running', message: '启动同步中，请稍候…', messageCode: 'startup.running' };
  assert.equal(localizeStartup(startup, 'en').message, 'Starting startup sync, please wait…');
  assert.equal(localizeStartup(startup, 'ru').message, 'Запускается синхронизация при старте, подождите…');
  assert.equal(startup.message, '启动同步中，请稍候…');
  assert.equal(localizeStartup({ phase: 'error', message: 'git failed' }, 'ru').message, 'git failed');
});

test('a missing host key keeps its supplied fallback text', () => {
  assert.equal(translate('ru', 'missing.key'), 'missing.key');
});

test('exact Chinese errors from older producers are localized at the response boundary', () => {
  assert.equal(
    localizeKnown('en', '同步正在进行，请完成后再保存设置。'),
    'Sync is running; finish it before saving settings.',
  );
  assert.equal(localizeKnown('ru', '会话编号无效'), 'Неверный идентификатор беседы');
  assert.equal(localizeKnown('zh', '会话编号无效'), '会话编号无效');
  assert.equal(localizeKnown('en', 'dynamic git stderr'), 'dynamic git stderr');
});

test('runtime progress labels follow the locale, including project names', () => {
  assert.equal(localizeRuntimeLabel('en', '首次推送到云端…'), 'Pushing to the cloud for the first time…');
  assert.equal(localizeRuntimeLabel('ru', '同步工作区 Asiatic Roads…'), 'Синхронизация проекта Asiatic Roads…');
  assert.equal(
    localizeRuntimeLabel('en', '检查待上传历史… 3/10 个内容对象'),
    'Checking pending upload history… 3/10 content objects',
  );
  assert.equal(localizeRuntimeLabel('zh', '同步工作区 Asiatic Roads…'), '同步工作区 Asiatic Roads…');
  assert.equal(localizeRuntimeLabel('en', 'unknown stage'), 'unknown stage');
});

test('workspace push failures use localized titles, reasons and actions', () => {
  const result = {
    workspaces: {
      errors: [
        {
          id: 'project-a',
          title: 'Project A',
          path: 'C:/projects/a',
          error: 'push',
          failure: {
            kind: 'protected',
            title: '仓库规则拒绝',
            reason: '受保护分支或服务器检查拒绝推送',
            action: '在托管站取消分支保护',
          },
        },
      ],
    },
  };
  for (const locale of ['en', 'ru']) {
    const issue = syncIssues(result, locale)[0];
    assert.ok(!/[\u4e00-\u9fff]/u.test(`${issue.scope} ${issue.category} ${issue.reason} ${issue.action}`));
    assert.match(issue.category, locale === 'en' ? /Repository rule/ : /Правило репозитория/);
  }
  assert.match(syncIssues(result, 'zh')[0].category, /仓库规则拒绝/);
});

test('stored stages, transfers and failure text are localized in the status detail', () => {
  const detail = lastDetail(
    {
      stages: [{ stage: 'push', label: '首次推送到云端…', ms: 10 }],
      transfers: [{ op: 'push', label: '主仓库', size: 10 }],
      failure: {
        op: 'push',
        kind: 'protected',
        title: '仓库规则拒绝',
        reason: '受保护分支或服务器检查拒绝推送',
        action: '在托管站取消分支保护',
      },
    },
    'ru',
  );
  assert.equal(detail.stages[0].label, 'Первая отправка в облако…');
  assert.equal(detail.transfers[0].label, 'Основной репозиторий');
  assert.equal(detail.failure.title, 'Правило репозитория отклонило загрузку');
  assert.ok(!/[\u4e00-\u9fff]/u.test(JSON.stringify(detail)));
});
