// Talen van de app. Zelfde opzet als IJsclubklassement: Nederlands is de standaard, elke bezoeker kiest zelf.
export const LANGUAGES = [["nl", "Nederlands", "nl-NL"], ["en", "English", "en-GB"], ["de", "Deutsch", "de-DE"], ["fr", "Français", "fr-FR"], ["es", "Español", "es-ES"], ["ro", "Română", "ro-RO"]];
const KEY = "pc_lang";

let current = "nl", table = {};
export const lang = () => current;
export const intl = () => LANGUAGES.find(([code]) => code === current)[2];

// In één keer invullen, zodat {{…}} in een naam of woord nooit als plek wordt gezien. Zelfde regel als in src/i18n.js.
// Roemeens zet "de" tussen een getal en het woord erna, behalve als het getal op 1 tot en met 19 eindigt: 5 Pinkies, 20 de Pinkies.
const fill = (code, text, params) => text.replace(/\{\{(\w+)\}\}( de )?/g, (_, name, de = "") => {
  const value = params[name] ?? "", rest = Math.abs(value) % 100;
  return value + (code === "ro" && de && Number.isInteger(value) && (value === 0 || (rest > 0 && rest < 20)) ? " " : de);
});
export const t = (key, params = {}) => fill(current, table[key] ?? key, params);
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
