import { afterNextRender, Component, ElementRef, inject, signal, viewChild } from '@angular/core';

import { Device } from '../../core/device';
import { Language } from '../../core/language';
import { Push } from '../../core/push';
import { read, save } from '../../core/storage';
import { singleAction } from '../../core/toast';
import { GroupStore } from './group-store';

/** Eén keer per toestel: meldingen staan uit, wil je ze aan? Zo niet, dan hoor je waar dat later kan. */
@Component({
  selector: 'app-push-prompt',
  template: `
    <dialog #dialog (cancel)="cancel($event)">
      <h2>{{ language.t('pushAsk.title') }}</h2>
      @switch (step()) {
        @case ('ask') {
          <p>{{ language.t('pushAsk.text') }}</p>
          <button class="big" type="button" [disabled]="action.busy()" (click)="turnOn()">
            {{ language.t('device.pushOn') }}
          </button>
          <button class="big plain" type="button" (click)="step.set('later')">
            {{ language.t('pushAsk.no') }}
          </button>
        }
        @default {
          <p>
            {{
              language.t(step() === 'ios' ? 'pushAsk.ios' : 'pushAsk.later', {
                tab: language.t('tab.settings'),
                button: language.t('device.pushOn'),
              })
            }}
          </p>
          <button class="big" type="button" (click)="dialog.close()">
            {{ language.t('close') }}
          </button>
        }
      }
    </dialog>
  `,
})
export class PushPrompt {
  protected readonly language = inject(Language);
  protected readonly action = singleAction();
  private readonly device = inject(Device);
  private readonly push = inject(Push);
  private readonly store = inject(GroupStore);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly step = signal<'ask' | 'later' | 'ios'>('ask');

  constructor() {
    afterNextRender(() => {
      if (read('pc_push_asked') || this.store.data().me.push) return;
      // Op een iPhone bestaan meldingen alleen in de app op het beginscherm.
      const ios = this.device.apple && !this.device.installed;
      if (!ios && !('PushManager' in window && 'serviceWorker' in navigator)) return;
      if (ios) this.step.set('ios');
      save('pc_push_asked', '1');
      this.dialog().nativeElement.showModal();
    });
  }

  protected cancel(event: Event): void {
    if (this.step() !== 'ask') return;
    event.preventDefault();
    this.step.set('later');
  }

  protected async turnOn(): Promise<void> {
    if (await this.action.run(() => this.push.turnOn(this.store.id))) {
      this.dialog().nativeElement.close();
      await this.store.refresh().catch(() => {});
    } else {
      this.step.set('later');
    }
  }
}
