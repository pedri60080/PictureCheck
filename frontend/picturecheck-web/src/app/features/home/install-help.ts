import { Component, inject, input } from '@angular/core';

import { Device } from '../../core/device';
import { Language } from '../../core/language';
import { RichText } from '../../shared/rich-text';

/** Op een iPhone heeft de app op het beginscherm een eigen opslag. Wie al speelt, heeft daar zijn account nodig. Op Android niet. */
@Component({
  selector: 'app-install-help',
  imports: [RichText],
  template: `
    <h2>{{ language.t('install.title') }}</h2>
    @if (device.offersInstall()) {
      <button class="big" type="button" (click)="device.install()">
        {{ language.t('device.install') }}
      </button>
    }
    <ol class="guide">
      @if (device.android) {
        <li><app-rich-text [text]="language.t('android.chrome')" /></li>
        <li><app-rich-text [text]="language.t('android.menu')" /></li>
        <li><app-rich-text [text]="language.t('android.add')" /></li>
      } @else {
        @if (playing() && accounts() && !loggedIn()) {
          <li>{{ language.t('iphone.account') }}</li>
        }
        <li><app-rich-text [text]="language.t('iphone.safari')" /></li>
        <li><app-rich-text [text]="language.t('iphone.share')" /></li>
        <li><app-rich-text [text]="language.t('iphone.add')" /></li>
        @if (accounts() && (playing() || loggedIn())) {
          <li><app-rich-text [text]="language.t('iphone.login')" /></li>
        }
      }
    </ol>
    <p class="muted">{{ language.t('install.done') }}</p>
  `,
})
export class InstallHelp {
  readonly playing = input.required<boolean>();
  readonly loggedIn = input.required<boolean>();
  readonly accounts = input.required<boolean>();
  protected readonly device = inject(Device);
  protected readonly language = inject(Language);
}
