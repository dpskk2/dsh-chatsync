import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const languageFiles = ['zh', 'en', 'ru'];
const read = (file, encoding) => fs.readFileSync(new URL(file, root), encoding);
const catalogs = Object.fromEntries(languageFiles.map(id => [id, JSON.parse(read(`locale/ui/${id}.json`, 'utf8'))]));
const metadata = Object.fromEntries(languageFiles.map(id => [id, JSON.parse(read(`locale/${id}.json`, 'utf8'))]));

test('every browser UI language has the same non-empty keys', () => {
  const keys = Object.keys(catalogs.zh).sort();
  for (const id of languageFiles) {
    assert.deepEqual(Object.keys(catalogs[id]).sort(), keys, `${id} must keep the zh key set`);
    for (const key of keys) assert.ok(catalogs[id][key].trim(), `${id}.${key} must not be empty`);
  }
});

test('every locale carries plugin title and description', () => {
  for (const id of languageFiles) {
    assert.ok(metadata[id].meta.title);
    assert.ok(metadata[id].meta.description);
  }
});

test('every translate() key used by the client exists in the catalogs', () => {
  const used = new Set();
  for (const file of fs.readdirSync(new URL('../src/client/', import.meta.url))) {
    if (!file.endsWith('.js')) continue;
    const source = read(`src/client/${file}`, 'utf8');
    for (const match of source.matchAll(/\btranslate\('([^']+)'/g)) used.add(match[1]);
  }
  assert.ok(used.size > 0);
  for (const key of used) assert.ok(key in catalogs.zh, `${key} must be defined in locale/ui/zh.json`);
});

test('the Russian browser text reaches slot labels and translate()', () => {
  const { bundle, registrations } = load({ locale: localeService('ru') });
  assert.equal(bundle.translate('section.run'), 'Синхронизировать');
  assert.equal(bundle.translate('transfer.fetch'), 'Получение');
  const labels = registrations.map(entry => entry.meta.label).filter(Boolean);
  assert.ok(labels.includes('Синхронизация'), 'sidebar and settings label use the active language');
  for (const entry of registrations) assert.equal(entry.meta.locale, 'chatsync', entry.meta.id);
});

test('switching the DSH locale changes the bound text immediately', () => {
  const locale = localeService('ru');
  const { bundle } = load({ locale });
  assert.equal(bundle.translate('section.run'), 'Синхронизировать');
  locale.active = 'en';
  assert.equal(bundle.translate('section.run'), 'Sync now');
  locale.active = 'zh';
  assert.equal(bundle.translate('section.run'), '立即同步');
  locale.active = 'ja';
  assert.equal(bundle.translate('section.run'), 'Sync now', 'an unshipped language falls back to English');
});

test('without a locale service the browser language chooses the dictionary', () => {
  const ru = load({ languages: ['ru-RU', 'en-US'] });
  assert.equal(ru.bundle.translate('section.run'), 'Синхронизировать');
  const en = load({ languages: ['fr-FR'] });
  assert.equal(en.bundle.translate('section.run'), 'Sync now', 'an unshipped browser language opens in English');
  const zh = load();
  assert.equal(zh.bundle.translate('section.run'), '立即同步', 'tests and older hosts keep Chinese');
});

function localeService(active) {
  const dictionaries = {};
  const listeners = new Set();
  const service = {
    active,
    getLocale: () => ({ active: service.active }),
    register(namespace, dicts) {
      dictionaries[namespace] = dicts;
      return () => {};
    },
    bind(namespace) {
      return (key, params) => {
        for (const id of [service.active, 'en', 'zh']) {
          const text = dictionaries[namespace]?.[id]?.[key];
          if (typeof text !== 'string') continue;
          return params
            ? text.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(params, name) ? String(params[name]) : match))
            : text;
        }
        return key;
      };
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
  return service;
}

function load({ locale, languages } = {}) {
  const source = read('lib/client.js', 'utf8').replace('module.exports = {', 'module.exports = { translate,');
  const registrations = [];
  let bundle;
  const react = {
    createElement: () => null,
    useState: value => [value, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useRef: value => ({ current: value }),
    useMemo: fn => fn(),
    useCallback: fn => fn(),
  };
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(definition) {
          bundle = definition.factory(name => {
            assert.equal(name, 'react');
            return react;
          });
        },
      },
    },
  };
  if (languages) sandbox.navigator = { languages, language: languages[0] };
  vm.runInNewContext(source, sandbox);
  const ctx = {
    inject(names, callback) {
      if (!names.includes('locale') || !locale) return;
      callback({
        locale,
        effect(fn) {
          fn();
        },
      });
    },
    slots: {
      inject(_name, callback) {
        callback();
      },
      register(meta, component) {
        registrations.push({ meta, component });
        return () => {};
      },
    },
  };
  bundle.apply(ctx);
  return { bundle, registrations };
}
