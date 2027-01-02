import { Component, ElementRef, inject, input, resource, viewChild } from '@angular/core';

import { Language } from '../../core/language';
import { Invite } from '../../core/models';
import { Session } from '../../core/session';
import { MyName } from '../../shared/my-name';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-join',
  imports: [MyName],
  template: `
    <h1>{{ invite().name }}</h1>
    <section>
      @switch (invite().status) {
        @case ('pending') {
          <h2>{{ language.t('join.wait') }}</h2>
          <p>{{ language.t('join.waitText') }}</p>
        }
        @case ('removed') {
          <p>{{ language.t('join.removed') }}</p>
        }
        @default {
          @if (invite().expired) {
            <p>{{ language.t('join.expired') }}</p>
          } @else {
          <h2>{{ language.t('join.title') }}</h2>
          <form (submit)="$event.preventDefault(); join()">
            @if (session.account().name) {
              <app-my-name />
            } @else if (!account.isLoading()) {
              <input
                #playerInput
                type="text"
                maxlength="20"
                autocomplete="off"
                [placeholder]="language.t('name')"
              />
            }
            <button class="big" [disabled]="account.isLoading()">
              {{ language.t(invite().needsApproval ? 'join.ask' : 'join.title') }}
            </button>
          </form>
          <p class="muted">{{ language.t('admin.notice') }}</p>
          }
        }
      }
    </section>
  `,
})
export class Join {
  readonly invite = input.required<Invite>();
  protected readonly language = inject(Language);
  protected readonly session = inject(Session);
  /** Wie al een naam heeft, hoeft hem niet in te vullen. */
  protected readonly account = resource({ loader: () => this.session.loadAccount() });
  private readonly store = inject(GroupStore);
  private readonly player = viewChild<ElementRef<HTMLInputElement>>('playerInput');

  protected join(): void {
    void this.store.post('/join', {
      player: this.player()?.nativeElement.value,
      code: this.store.code,
    });
  }
}
