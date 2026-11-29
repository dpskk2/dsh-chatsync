/* ---------- 文案与语言 ---------- */
// The bundle is built from locale/ui/*.json by scripts/build-client.mjs. The
// dictionaries are inlined so the first paint already has text in the active
// language; without a DSH locale service the browser language picks a
// dictionary, and Chinese stays the fallback that keeps older hosts unchanged.
const CHATSYNC_LOCALE_NS = 'chatsync';
let chatsyncLocale = null;
let chatsyncTranslate = null;
let chatsyncLanguage = detectLanguage();

function detectLanguage() {
  if (typeof navigator === 'undefined') return 'zh';
  const tags =
    Array.isArray(navigator.languages) && navigator.languages.length ? navigator.languages : [navigator.language];
  let sawTag = false;
  for (const tag of tags) {
    const primary = String(tag || '')
      .toLowerCase()
      .split('-')[0];
    if (!primary) continue;
    sawTag = true;
    if (CATALOG[primary]) return primary;
  }
  // A browser naming a language we do not ship should not open in Chinese.
  return sawTag ? 'en' : 'zh';
}

function catalogText(language, key) {
  for (const id of [language, 'en', 'zh']) {
    const dictionary = CATALOG[id];
    if (dictionary && typeof dictionary[key] === 'string') return dictionary[key];
  }
  return key;
}

function translate(key, params) {
  let text = chatsyncTranslate ? chatsyncTranslate(key) : catalogText(chatsyncLanguage, key);
  if (text === key) text = catalogText(chatsyncLanguage, key);
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name) => (Object.hasOwn(params, name) ? String(params[name]) : match));
}

/** Active language for the host's response messages. */
function chatsyncLocaleId() {
  return chatsyncLocale?.getLocale?.().active || chatsyncLanguage;
}

/** GET requests carry no options, so the host also reads this cookie. */
function syncLocaleCookie() {
  if (typeof document === 'undefined') return;
  try {
    document.cookie = 'dsh_sync_locale=' + encodeURIComponent(chatsyncLocaleId()) + '; path=/; SameSite=Lax';
  } catch {
    /* A blocked cookie only loses host-message localization for GET requests. */
  }
}

// The slot registration's `locale` option makes the renderer repaint this
// entry when the active language changes; without it, registration-time text
// (such as a sidebar label) would keep the language it was mounted in.
function installLocale(ctx) {
  if (!ctx || typeof ctx.inject !== 'function') return;
  ctx.inject(['locale'], guarded => {
    const locale = guarded.locale;
    if (!locale || typeof locale.register !== 'function') return;
    chatsyncLocale = locale;
    chatsyncLanguage = locale.getLocale?.().active || chatsyncLanguage;
    syncLocaleCookie();
    guarded.effect(() => {
      let unsubscribe = null;
      try {
        unsubscribe = locale.subscribe?.(() => {
          chatsyncLanguage = locale.getLocale?.().active || chatsyncLanguage;
          syncLocaleCookie();
        });
      } catch {
        unsubscribe = null;
      }
      let dispose = null;
      try {
        dispose = locale.register(CHATSYNC_LOCALE_NS, CATALOG);
      } catch {
        // Another copy of the namespace owns these keys; translate() below
        // still falls back to the inlined dictionaries for missing keys.
        dispose = null;
      }
      try {
        chatsyncTranslate = locale.bind(CHATSYNC_LOCALE_NS);
      } catch {
        chatsyncTranslate = null;
      }
      return () => {
        if (dispose) dispose();
        if (unsubscribe) unsubscribe();
        if (chatsyncLocale === locale) {
          chatsyncLocale = null;
          chatsyncTranslate = null;
        }
      };
    });
  });
}
