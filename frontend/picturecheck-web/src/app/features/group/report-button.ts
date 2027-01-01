import { Component, inject, input, signal } from '@angular/core';

import { Language } from '../../core/language';
import { Reportable } from '../../core/models';
import { GroupStore } from './group-store';

/** Meld een foto als fake. Wie al meldde, of de maker is, ziet na een tik wie dat deden. */
@Component({
  selector: 'app-report-button',
  template: `
    <button
      [class]="'small ' + (report().myReport ? 'on' : 'plain')"
      type="button"
      [attr.aria-pressed]="report().myReport"
      (click)="press()"
    >
      {{ language.t('fake.button', { n: report().reports, needed: store.data().reportsNeeded }) }}
    </button>
    @if (report().reporters; as reporters) {
      @if (shown()) {
        <div class="ballot">
          @if (reporters.length) {
            <p>{{ language.t('votes.reportedBy') }} {{ store.names(reporters) }}</p>
          }
          @if (report().myReport) {
            <button class="small plain" type="button" (click)="withdraw()">
              {{ language.t('votes.withdraw') }}
            </button>
          }
        </div>
      }
    }
  `,
})
export class ReportButton {
  readonly photo = input.required<string>();
  readonly maker = input.required<string>();
  readonly report = input.required<Reportable>();
  readonly won = input(false);
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  protected readonly shown = signal(false);

  protected press(): void {
    const { reporters, penalty } = this.report();
    if (reporters) return this.shown.update((shown) => !shown);
    const question = this.language.tn('fake.confirm', this.store.data().reportsNeeded, {
      name: this.maker(),
      penalty,
    });
    if (!confirm(this.won() ? `${question} ${this.language.t('fake.confirmWon')}` : question))
      return;
    this.shown.set(true);
    this.send(true);
  }

  protected withdraw(): void {
    this.shown.set(false);
    this.send(false);
  }

  private send(fake: boolean): void {
    void this.store.post(`/photos/${this.photo()}/report`, { fake });
  }
}
