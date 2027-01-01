// Teksten die de server maakt: foutmeldingen in de taal van het verzoek, pushberichten in die van de ontvanger.
import nl from "./lang/nl.js";
import en from "./lang/en.js";
import de from "./lang/de.js";
import fr from "./lang/fr.js";
import es from "./lang/es.js";
import ro from "./lang/ro.js";

const TABLES = { nl, en, de, fr, es, ro };
export const validLang = (code) => (Object.hasOwn(TABLES, code ?? "") ? code : "nl");
export const langOf = (request) => validLang(request.headers.get("x-lang"));
// Roemeens zet "de" tussen een getal en het woord erna, behalve als het getal op 1 tot en met 19 eindigt: 5 Pinkies, 20 de Pinkies.
const fill = (code, text, params) => text.replace(/\{\{(\w+)\}\}( de )?/g, (_, name, de = "") => {
  const value = params[name] ?? "", rest = Math.abs(value) % 100;
  return value + (code === "ro" && de && Number.isInteger(value) && (value === 0 || (rest > 0 && rest < 20)) ? " " : de);
});
export const translate = (lang, key, params = {}) => fill(validLang(lang), TABLES[validLang(lang)][key] ?? key, params);
