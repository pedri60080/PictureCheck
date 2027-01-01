// Teksten die de server maakt: foutmeldingen in de taal van het verzoek, pushberichten in die van de ontvanger.
import nl from "./lang/nl.js";
import en from "./lang/en.js";
import de from "./lang/de.js";
import fr from "./lang/fr.js";
import es from "./lang/es.js";

const TABLES = { nl, en, de, fr, es };
export const validLang = (code) => (Object.hasOwn(TABLES, code ?? "") ? code : "nl");
export const langOf = (request) => validLang(request.headers.get("x-lang"));
export const translate = (lang, key, params = {}) =>
  (TABLES[validLang(lang)][key] ?? key).replace(/\{\{(\w+)\}\}/g, (_, name) => params[name] ?? "");
