// Host-side message catalog for the browser API. The browser sends its active
// DSH language with every request; requests without that header (CLI checks,
// existing tests) stay in Chinese so stored behavior does not change.
import fs from 'node:fs';

export const SUPPORTED_LOCALES = ['zh', 'en', 'ru'];
const FALLBACK = 'en';
const catalogs = {};

for (const locale of SUPPORTED_LOCALES)
  catalogs[locale] = JSON.parse(fs.readFileSync(new URL(`../locale/messages/${locale}.json`, import.meta.url), 'utf8'));

/**
 * Pick the response language from the browser request.
 * A missing header keeps Chinese; an unsupported language (for example the
 * DSH-built-in Japanese) resolves to English, the DSH catalog fallback.
 * @param {import('node:http').IncomingMessage | undefined} req
 * @returns {'zh' | 'en' | 'ru'}
 */
export function requestLocale(req) {
  const rawHeader = req?.headers?.['x-dsh-locale'];
  const cookie = String(req?.headers?.cookie || '').match(/(?:^|;\s*)dsh_sync_locale=([^;]+)/);
  let raw = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!raw && cookie) {
    try {
      raw = decodeURIComponent(cookie[1]);
    } catch {
      raw = cookie[1];
    }
  }
  const tag = String(raw || '')
    .trim()
    .toLowerCase();
  if (!tag) return 'zh';
  const primary = tag.split('-')[0];
  return SUPPORTED_LOCALES.includes(primary) ? /** @type {'zh' | 'en' | 'ru'} */ (primary) : FALLBACK;
}

/**
 * Translate a host message. Missing keys fall through locale, English, Chinese,
 * then the key itself, mirroring the browser-side lookup.
 * @param {string} locale
 * @param {string} key
 * @param {Record<string, unknown>} [params]
 * @returns {string}
 */
export function translate(locale, key, params) {
  let template = key;
  for (const id of [locale, FALLBACK, 'zh']) {
    const value = catalogs[id]?.[key];
    if (typeof value === 'string') {
      template = value;
      break;
    }
  }
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/**
 * Translate a coded message, keeping a stored fallback text when the catalog
 * does not know the code yet. Producers can add codes without breaking old
 * persisted outcomes or tests.
 * @param {string} locale
 * @param {string | null | undefined} code
 * @param {Record<string, unknown>} [params]
 * @param {string} [fallback]
 * @returns {string}
 */
export function message(locale, code, params, fallback = '') {
  if (!code) return fallback;
  const text = translate(locale, code, params);
  return text === code ? fallback : text;
}

// Exact Chinese source strings map back to their keys, so route handlers that
// still throw plain Chinese errors get localized at the JSON boundary without
// changing every producer. Dynamic strings simply stay as they are.
const zhToKey = new Map();
for (const [key, value] of Object.entries(catalogs.zh)) if (!zhToKey.has(value)) zhToKey.set(value, key);

/**
 * Localize an already-produced message when its exact source string is known.
 * Unknown (dynamic) text is returned unchanged.
 * @param {string} locale
 * @param {string} text
 * @returns {string}
 */
export function localizeKnown(locale, text) {
  if (locale === 'zh' || typeof text !== 'string') return text;
  const key = zhToKey.get(text);
  return key ? translate(locale, key) : text;
}
