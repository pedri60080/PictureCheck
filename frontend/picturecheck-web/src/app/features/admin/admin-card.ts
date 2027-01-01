import { Component, inject, input } from '@angular/core';

import { AdminMemory } from './admin-memory';

/** Een kaart die je dichtklapt door op de titel te tikken. */
@Component({
  selector: 'app-admin-card',
  template: `
    <details #card class="card" [open]="!memory.closed.has(key())" (toggle)="remember(card.open)">
      <summary>
        <h2>{{ title() }}</h2>
      </summary>
      <ng-content />
    </details>
  `,
})
export class AdminCard {
  readonly title = input.required<string>();
  readonly key = input.required<string>();
  protected readonly memory = inject(AdminMemory);

  protected remember(open: boolean): void {
    if (open) this.memory.closed.delete(this.key());
    else this.memory.closed.add(this.key());
  }
}
