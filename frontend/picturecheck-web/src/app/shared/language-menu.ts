import { Component, ElementRef, inject } from '@angular/core';

import { Language } from '../core/language';
import { Session } from '../core/session';
import { Toast } from '../core/toast';

/** Vlag en code in de kopbalk, net als in IJsclubklassement. Wie is ingelogd, kiest de taal in het gebruikersmenu. */
@Component({
  selector: 'app-language-menu',
  host: {
    '(document:click)': 'closeOutside($event)',
    '(document:keydown.escape)': 'close()',
  },
  template: `
    <details class="menu">
      <summary [attr.aria-label]="language.t('language') + ': ' + language.name()">
        <img class="flag" [src]="'/flag-' + language.code() + '.svg'" alt="" />{{
          language.code().toUpperCase()
        }}
      </summary>
      <div>
        @for (item of language.all; track item.code) {
          <button
            type="button"
            [lang]="item.code"
            [attr.aria-current]="item.code === language.code() ? 'true' : null"
            (click)="choose(item.code)"
          >
            <img class="flag" [src]="'/flag-' + item.code + '.svg'" alt="" />{{ item.name }}
          </button>
        }
      </div>
    </details>
  `,
})
export class LanguageMenu {
  protected readonly language = inject(Language);
  private readonly session = inject(Session);
  private readonly toast = inject(Toast);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected async choose(code: string): Promise<void> {
    this.close();
    await this.toast.try(() => this.session.chooseLanguage(code));
  }

  protected closeOutside(event: Event): void {
    if (!this.host.contains(event.target as Node)) this.close();
  }

  protected close(): void {
    const menu = this.host.querySelector('details')!;
    if (!menu.open) return;
    menu.open = false;
    menu.querySelector('summary')!.focus();
  }
}
