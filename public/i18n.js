// Talen van de app. Zelfde opzet als IJsclubklassement: Nederlands is de standaard, elke bezoeker kiest zelf.
export const LANGUAGES = [["nl", "Nederlands", "nl-NL"], ["en", "English", "en-GB"], ["de", "Deutsch", "de-DE"], ["fr", "Français", "fr-FR"], ["es", "Español", "es-ES"]];
const KEY = "pc_lang";

let current = "nl", table = {};
export const lang = () => current;
export const intl = () => LANGUAGES.find(([code]) => code === current)[2];

// In één keer invullen, zodat {{…}} in een naam of woord nooit als plek wordt gezien.
export const t = (key, params = {}) => (table[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) => params[name] ?? "");
// Enkelvoud of meervoud: kiest tussen key.one en key.other.
export const tn = (key, n, params) => t(`${key}.${n === 1 ? "one" : "other"}`, { n, ...params });

export async function setLang(code) {
  table = (await import(`./lang-${code}.js`)).default;
  current = code;
  document.documentElement.lang = code;
  document.title = t("title");
}
export async function chooseLang(code) {
  await setLang(code);
  try { localStorage.setItem(KEY, code); } catch {}
}
function stored() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
const saved = stored();
await setLang(LANGUAGES.some(([code]) => code === saved) ? saved : "nl");
