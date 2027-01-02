import { Component, computed, inject, resource } from '@angular/core';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { AdminOverview } from '../../core/models';
import { Session } from '../../core/session';
import { LoadError } from '../../shared/load-error';
import { AdminCard } from './admin-card';
import { AdminTable, Column } from './admin-table';
import { MEMBER_STATUS } from './member-status';

type Group = AdminOverview['groups'][number];
type User = AdminOverview['users'][number];
type CodeRequest = AdminOverview['codeRequests'][number];

/** Alle gebruikers en groepen. */
@Component({
  selector: 'app-admin',
  imports: [AdminCard, AdminTable, LoadError],
  template: `
    @if (data.error(); as error) {
      <app-load-error [message]="error.message" />
    } @else if (data.value(); as all) {
      <h1>{{ language.t('admin.title') }}</h1>
      <app-admin-card
        key="groups"
        [title]="language.t('admin.groups') + ' (' + all.groups.length + ')'"
      >
        <app-admin-table name="groups" [columns]="groupColumns()" [rows]="all.groups" />
      </app-admin-card>
      @for (part of users(); track part.title) {
        <app-admin-card
          [key]="part.title"
          [title]="language.t(part.title) + ' (' + part.users.length + ')'"
        >
          <app-admin-table [name]="part.title" [columns]="part.columns" [rows]="part.users" />
        </app-admin-card>
      }
      <app-admin-card
        key="codes"
        [title]="language.t('admin.codes') + ' (' + all.codeRequests.length + ')'"
      >
        <app-admin-table name="codes" [columns]="codeColumns()" [rows]="all.codeRequests" />
      </app-admin-card>
    } @else {
      <p class="muted center">{{ language.t('loading') }}</p>
    }
  `,
})
export class AdminPage {
  protected readonly language = inject(Language);
  private readonly api = inject(Api);
  private readonly session = inject(Session);

  protected readonly data = resource({
    params: () => this.session.changes(),
    loader: () => this.api.get<AdminOverview>('/admin'),
  });

  protected readonly groupColumns = computed<Column<Group>[]>(() => {
    const t = this.language;
    return [
      {
        label: t.t('admin.col.group'),
        value: (group) => group.name,
        links: (group) => [{ text: group.name, route: ['/admin', group.id] }],
      },
      { label: t.t('admin.col.topic'), value: (group) => group.word ?? '–' },
      { label: t.t('admin.players'), value: (group) => group.players },
      {
        label: t.t('admin.col.active'),
        value: (group) => group.active,
        text: (group) => t.date(group.active),
      },
      {
        label: t.t('admin.col.type'),
        value: (group) => t.t(group.isPublic ? 'admin.open' : 'admin.private'),
      },
    ];
  });

  protected readonly codeColumns = computed<Column<CodeRequest>[]>(() => {
    const t = this.language;
    return [
      {
        label: t.t('admin.col.time'),
        value: (request) => request.at,
        text: (request) => t.date(request.at),
      },
      { label: t.t('admin.col.email'), value: (request) => request.email },
      { label: t.t('admin.col.version'), value: (request) => request.version ?? '–' },
      { label: t.t('admin.col.result'), value: (request) => t.t(`admin.code.${request.result}`) },
    ];
  });

  protected readonly users = computed(() => {
    const t = this.language;
    const all = this.data.hasValue() ? this.data.value().users : [];
    const name: Column<User> = {
      label: t.t('admin.col.name'),
      value: (user) => user.name ?? '–',
    };
    const email: Column<User> = {
      label: t.t('admin.col.email'),
      value: (user) => user.email ?? '',
    };
    const rest: Column<User>[] = [
      {
        label: t.t('admin.groups'),
        value: (user) => user.groups.map((group) => group.name).join(', '),
        links: (user) =>
          user.groups.map((group) => ({
            text: group.name,
            route: ['/admin', group.id],
            note: group.status === 'active' ? undefined : t.t(MEMBER_STATUS[group.status]),
          })),
      },
      {
        label: t.t('admin.col.since'),
        value: (user) => user.created,
        text: (user) => t.date(user.created),
      },
    ];
    return [
      {
        title: 'admin.withAccount' as const,
        users: all.filter((user) => user.email),
        columns: [name, email, ...rest],
      },
      {
        title: 'admin.withoutAccount' as const,
        users: all.filter((user) => !user.email),
        columns: [name, ...rest],
      },
    ];
  });

  constructor() {
    scrollTo(0, 0);
    this.session.loadAccount().catch(() => {});
  }
}
