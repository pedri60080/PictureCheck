import { Component, computed, inject, resource, signal } from '@angular/core';
import { Router } from '@angular/router';

import { Api } from '../core/api';
import { Language } from '../core/language';
import { MyGroup } from '../core/models';
import { Session } from '../core/session';
import { Toast } from '../core/toast';
import { UserMenuComponent } from './user-menu/user-menu';
import { UserMenuItem } from './user-menu/user-menu.model';

@Component({
  selector: 'app-account-menu',
  imports: [UserMenuComponent],
  template: `
    <app-user-menu
      [displayName]="name()"
      [subLabel]="session.account().email ?? ''"
      [triggerLabel]="language.t('account.title') + ': ' + name()"
      [items]="items()"
      [signOutLabel]="language.t('account.logout')"
      (opened)="refresh()"
      (signOut)="logout()"
      [footnote]="version.hasValue() ? version.value().version : ''"
    />
  `,
})
export class AccountMenu {
  protected readonly language = inject(Language);
  protected readonly session = inject(Session);
  private readonly router = inject(Router);
  private readonly toast = inject(Toast);
  private readonly api = inject(Api);
  protected readonly version = resource({
    loader: () => this.api.get<{ version: string }>('/deploy-version'),
  });

  /** De groepen van deze speler, om snel te wisselen. */
  private readonly groups = resource({
    params: () => this.session.changes(),
    loader: () => this.api.get<MyGroup[]>('/mine'),
  });
  private readonly here = signal('');

  protected readonly name = computed(() => {
    const { name, email } = this.session.account();
    return name || (email ?? '').split('@')[0];
  });

  private readonly mine = computed<UserMenuItem[]>(() =>
    (this.groups.hasValue() ? this.groups.value() : []).map(({ id, name }, index, { length }) => {
      const current = this.here() === `/g/${id}`;
      return {
        id,
        label: name,
        icon: current ? 'check' : undefined,
        indent: true,
        current,
        dividerAfter: index === length - 1,
        action: () => void this.router.navigate(['/g', id]),
      };
    }),
  );

  protected readonly items = computed<UserMenuItem[]>(() => [
    {
      id: 'groups',
      icon: 'group',
      label: this.language.t('home.mine'),
      action: () => void this.router.navigateByUrl('/'),
      dividerAfter: this.mine().length === 0,
    },
    ...this.mine(),
    ...(this.session.account().admin
      ? [
          {
            id: 'admin',
            icon: 'admin' as const,
            label: this.language.t('admin.title'),
            action: () => void this.router.navigateByUrl('/admin'),
          },
        ]
      : []),
    {
      id: 'name',
      icon: 'badge',
      label: this.language.t('myName.change'),
      action: () => this.session.renaming.set(true),
    },
    {
      id: 'language',
      imageUrl: `/flag-${this.language.code()}.svg`,
      label: this.language.name(),
      children: this.language.all.map(({ code, name }) => ({
        id: code,
        imageUrl: `/flag-${code}.svg`,
        label: name,
        lang: code,
        current: code === this.language.code(),
        action: () => void this.toast.try(() => this.session.chooseLanguage(code)),
      })),
    },
    {
      id: 'delete',
      icon: 'delete',
      label: this.language.t('account.delete'),
      danger: true,
      action: () => void this.delete(),
    },
  ]);

  /** Bij het openen: waar je nu bent, en groepen waar je intussen bij kwam of uit ging. */
  protected refresh(): void {
    this.here.set(this.router.url.split('?')[0]);
    this.groups.reload();
  }

  protected logout(): void {
    void this.toast.try(() => this.session.logout());
  }

  private async delete(): Promise<void> {
    if (!confirm(this.language.t('account.deleteConfirm'))) return;
    if (await this.toast.try(() => this.session.deleteAccount()))
      this.toast.show(this.language.t('account.deleted'));
  }
}
