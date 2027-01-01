import { inject, Injectable } from '@angular/core';

import { Api } from './api';
import { Device } from './device';
import { Language } from './language';
import { Session } from './session';
import { Toast } from './toast';

@Injectable({ providedIn: 'root' })
export class Push {
  private readonly api = inject(Api);
  private readonly device = inject(Device);
  private readonly language = inject(Language);
  private readonly session = inject(Session);
  private readonly toast = inject(Toast);

  turnOff(group: string): Promise<unknown> {
    return this.api.post(`/groups/${group}/push`, { subscription: null });
  }

  async turnOn(group: string): Promise<void> {
    const config = await this.session.config();
    if (!('PushManager' in window) || !('serviceWorker' in navigator)) {
      throw new Error(this.language.t(this.device.apple ? 'push.iosAccount' : 'push.unsupported'));
    }
    if ((await Notification.requestPermission()) !== 'granted')
      throw new Error(this.language.t('push.denied'));
    const { pushManager } = await navigator.serviceWorker.ready;
    const subscription =
      (await pushManager.getSubscription()) ??
      (await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: config.vapid,
      }));
    await this.api.post(`/groups/${group}/push`, { subscription: subscription.toJSON() });
    this.toast.show(this.language.t('push.on'));
  }
}
