import { Component, computed, inject, resource } from '@angular/core';
import { Router } from '@angular/router';

import { Api } from '../../core/api';
import { Device } from '../../core/device';
import { Language } from '../../core/language';
import { Player } from '../../core/models';
import { Push } from '../../core/push';
import { Session } from '../../core/session';
import { save } from '../../core/storage';
import { singleAction, Toast } from '../../core/toast';
import { Login } from '../../shared/login';
import { GroupStore } from './group-store';

@Component({
  selector: 'app-settings-tab',
  imports: [Login],
  templateUrl: './settings-tab.html',
})
export class SettingsTab {
  protected readonly device = inject(Device);
  protected readonly language = inject(Language);
  protected readonly store = inject(GroupStore);
  protected readonly action = singleAction();
  private readonly api = inject(Api);
  private readonly push = inject(Push);
  private readonly router = inject(Router);
  private readonly session = inject(Session);
  private readonly toast = inject(Toast);

  protected readonly config = resource({ loader: () => this.session.config() });
  protected readonly myName = computed(() => this.store.nameOf(this.store.data().me.id));
  protected readonly others = computed(() => {
    const { players, me } = this.store.data();
    return players.filter((player) => player.id !== me.id);
  });

  protected rename(player: string): void {
    void this.action.run(async () => {
      await this.api.post(`/groups/${this.store.id}/name`, { player });
      save('pc_name', player.trim());
      await this.store.refresh();
      this.session.loadAccount().catch(() => {}); // de naam staat ook in het menu
      this.toast.show(this.language.t('myName.saved'));
    });
  }

  protected togglePush(): void {
    const { id } = this.store;
    void this.store.act(() =>
      this.store.data().me.push ? this.push.turnOff(id) : this.push.turnOn(id),
    );
  }

  protected makeHost(player: Player): void {
    if (confirm(this.language.t('manage.hostConfirm', { name: player.name })))
      void this.store.post(`/players/${player.id}`, { action: 'host' });
  }

  protected remove(player: Player): void {
    if (confirm(this.language.t('manage.removeConfirm', { name: player.name })))
      void this.store.post(`/players/${player.id}`, { action: 'remove' });
  }

  protected restart(): void {
    if (confirm(this.language.t('manage.restartConfirm'))) void this.store.post('/restart');
  }

  protected leave(): void {
    const { group, me } = this.store.data();
    const names = { group: group.name };
    let question = this.language.t(
      this.others().length ? 'leave.confirm' : 'leave.confirmLast',
      names,
    );
    if (this.others().length && me.isHost) question += ` ${this.language.t('leave.confirmHost')}`;
    if (confirm(question)) this.goHomeAfter(() => this.api.post(`/groups/${this.store.id}/leave`));
  }

  protected deleteGroup(): void {
    if (confirm(this.language.t('manage.deleteConfirm')))
      this.goHomeAfter(() => this.api.delete(`/groups/${this.store.id}`));
  }

  private goHomeAfter(action: () => Promise<unknown>): void {
    void this.toast.try(async () => {
      await action();
      await this.router.navigateByUrl('/');
    });
  }
}
