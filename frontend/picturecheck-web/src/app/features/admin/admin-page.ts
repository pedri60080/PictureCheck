import { Component, inject, resource } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { AdminOverview } from '../../core/models';
import { Session } from '../../core/session';
import { LoadError } from '../../shared/load-error';
import { MEMBER_STATUS } from './member-status';

/** Alle gebruikers en groepen. Alleen kijken. */
@Component({
  selector: 'app-admin',
  imports: [LoadError, RouterLink],
  template: `
    @if (data.error(); as error) {
      <app-load-error [message]="error.message" />
    } @else if (data.value(); as all) {
      <h1>{{ language.t('admin.title') }}</h1>
      <section>
        <h2>{{ language.t('admin.groups') }} ({{ all.groups.length }})</h2>
        @for (group of all.groups; track group.id) {
          <div class="row">
            <div>
              <a [routerLink]="['/admin', group.id]">{{ group.name }}</a>
              <div class="muted">
                {{ language.t(group.isPublic ? 'admin.open' : 'admin.private') }} ·
                {{ language.tn('home.players', group.players) }} ·
                {{ language.t('admin.active', { date: language.date(group.active) }) }}
              </div>
            </div>
            <span class="muted now">{{ group.word ?? language.t('home.noWord') }}</span>
          </div>
        }
      </section>
      <section>
        <h2>{{ language.t('admin.users') }} ({{ all.users.length }})</h2>
        @for (user of all.users; track user.id) {
          <div class="row">
            <div>
              <strong>{{ user.name ?? '–' }}</strong>
              <div class="muted">
                {{ user.email ?? language.t('admin.noAccount') }} ·
                {{ language.date(user.created) }}
              </div>
              @for (group of user.groups; track group.id) {
                <div>
                  <a [routerLink]="['/admin', group.id]">{{ group.name }}</a>
                  @if (group.status !== 'active') {
                    <span class="muted"> ({{ language.t(status[group.status]) }})</span>
                  }
                </div>
              }
            </div>
          </div>
        }
      </section>
    } @else {
      <p class="muted center">{{ language.t('loading') }}</p>
    }
  `,
})
export class AdminPage {
  protected readonly language = inject(Language);
  protected readonly status = MEMBER_STATUS;
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  protected readonly data = resource({
    params: () => this.session.changes(),
    loader: () => this.api.get<AdminOverview>('/admin'),
  });

  constructor() {
    scrollTo(0, 0);
    this.session.loadAccount().catch(() => {});
  }
}
