import { inject, Injectable, signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { firstValueFrom } from 'rxjs';

import { LANGUAGES, TextKey, Values } from '../i18n/texts';
import { read, save } from './storage';

type Plural<K> = K extends `${infer Base}.one` ? Base : never;
export type PluralKey = Plural<TextKey>;

/** Teksten en tijden in de taal van de speler. Nederlands is de standaard, elke bezoeker kiest zelf. */
@Injectable({ providedIn: 'root' })
export class Language {
  private readonly transloco = inject(TranslocoService);
  private readonly current = signal<(typeof LANGUAGES)[number]>(LANGUAGES[0]);

  readonly all = LANGUAGES;
  readonly code = () => this.current().code;
  readonly name = () => this.current().name;

  start(): Promise<void> {
    return this.use(read('pc_lang') ?? 'nl');
  }

  async choose(code: string): Promise<void> {
    await this.use(code);
    save('pc_lang', this.code());
  }

  t(key: TextKey, values?: Values): string {
    return this.transloco.translate(key, values, this.code());
  }

  /** Enkelvoud of meervoud: kiest tussen key.one en key.other. */
  tn(key: PluralKey, n: number, values?: Values): string {
    return this.t(`${key}.${n === 1 ? 'one' : 'other'}` as TextKey, { n, ...values });
  }

  duration(ms: number): string {
    const m = Math.max(0, Math.ceil(ms / 60_000));
    return m >= 60
      ? this.t('time.hm', { h: Math.floor(m / 60), m: m % 60 })
      : this.t('time.m', { m });
  }

  /** 6:48 minuten, of vanaf een uur 1:06:48 uur. */
  countdown(ms: number): string {
    const s = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(s / 60);
    const pad = (n: number) => String(n).padStart(2, '0');
    return minutes >= 60
      ? this.t('time.hours', {
          time: `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(s % 60)}`,
        })
      : this.t('time.minutes', { time: `${minutes}:${pad(s % 60)}` });
  }

  /** Dag en tijd: "vr 22:15". */
  when(ms: number): string {
    return this.format(ms, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  }

  /** Datum en tijd: "vr 1 jan, 22:15". */
  date(ms: number): string {
    return this.format(ms, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private format(ms: number, options: Intl.DateTimeFormatOptions): string {
    return new Date(ms).toLocaleString(this.current().locale, options);
  }

  private async use(code: string): Promise<void> {
    const language = LANGUAGES.find((known) => known.code === code) ?? LANGUAGES[0];
    await firstValueFrom(this.transloco.load(language.code));
    this.transloco.setActiveLang(language.code);
    this.current.set(language);
    document.documentElement.lang = language.code;
    document.title = this.t('title');
  }
}
