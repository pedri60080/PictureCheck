import { Injectable } from '@angular/core';
import { TranslocoLoader, TranslocoTranspiler, Translation } from '@jsverse/transloco';

export const LANGUAGES = [
  { code: 'nl', name: 'Nederlands', locale: 'nl-NL', load: () => import('./nl.json') },
  { code: 'en', name: 'English', locale: 'en-GB', load: () => import('./en.json') },
  { code: 'de', name: 'Deutsch', locale: 'de-DE', load: () => import('./de.json') },
  { code: 'fr', name: 'Français', locale: 'fr-FR', load: () => import('./fr.json') },
  { code: 'es', name: 'Español', locale: 'es-ES', load: () => import('./es.json') },
  { code: 'ro', name: 'Română', locale: 'ro-RO', load: () => import('./ro.json') },
] as const;

export type TextKey = keyof typeof import('./nl.json');
export type Values = Record<string, string | number | null | undefined>;

/** De teksten zitten in de app zelf, per taal in een eigen bestand. */
@Injectable({ providedIn: 'root' })
export class TextLoader implements TranslocoLoader {
  async getTranslation(lang: string): Promise<Translation> {
    const language = LANGUAGES.find(({ code }) => code === lang) ?? LANGUAGES[0];
    return (await language.load()).default;
  }
}

/**
 * Vult in één keer in, zodat {{…}} in een naam of onderwerp nooit als plek wordt gezien. Zelfde regel als Texts.cs.
 * Roemeens zet "de" tussen een getal en het woord erna, behalve als het getal op 1 tot en met 19 eindigt: 5 Pinkies, 20 de Pinkies.
 */
export function fill(lang: string, text: string, values: Values = {}): string {
  return text.replace(/\{\{(\w+)\}\}( de )?/g, (_, name: string, de = '') => {
    const value = values[name] ?? '';
    const rest = Math.abs(Number(value)) % 100;
    const short = typeof value === 'number' && (value === 0 || (rest > 0 && rest < 20));
    return value + (lang === 'ro' && de && short ? ' ' : de);
  });
}

@Injectable()
export class TextTranspiler implements TranslocoTranspiler {
  private lang = '';

  onLangChanged(lang: string): void {
    this.lang = lang;
  }

  transpile({ value, params }: { value: unknown; params?: Values }): unknown {
    return typeof value === 'string' ? fill(this.lang, value, params) : value;
  }
}
