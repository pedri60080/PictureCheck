import { Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Language } from '../core/language';

@Component({
  selector: 'app-load-error',
  imports: [RouterLink],
  template: `
    <section>
      <p>{{ message() }}</p>
      <a routerLink="/">{{ language.t('toStart') }}</a>
    </section>
  `,
})
export class LoadError {
  readonly message = input.required<string>();
  protected readonly language = inject(Language);
}
