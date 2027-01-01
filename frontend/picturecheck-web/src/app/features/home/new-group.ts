import { afterNextRender, Component, ElementRef, inject, input, viewChild } from '@angular/core';
import { Router } from '@angular/router';

import { Api } from '../../core/api';
import { Language } from '../../core/language';
import { Session } from '../../core/session';
import { singleAction, Toast } from '../../core/toast';
import { MyName } from '../../shared/my-name';

interface Turnstile {
  render(
    place: HTMLElement,
    options: { sitekey: string; callback: (token: string) => void },
  ): string;
  reset(widget: string): void;
}

const SCRIPT = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
let loading: Promise<Turnstile> | undefined;

function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT;
    script.onload = () => resolve((window as unknown as { turnstile: Turnstile }).turnstile);
    script.onerror = () => {
      loading = undefined;
      reject(new Error('turnstile'));
    };
    document.head.append(script);
  });
  return loading;
}

@Component({
  selector: 'app-new-group',
  imports: [MyName],
  template: `
    <h2>{{ language.t('newGroup.title') }}</h2>
    <form (submit)="$event.preventDefault(); create(name.value, open.checked)">
      @if (session.account().name) {
        <app-my-name />
      } @else {
        <input
          #playerInput
          type="text"
          maxlength="20"
          autocomplete="off"
          [placeholder]="language.t('name')"
        />
      }
      <input
        #name
        type="text"
        maxlength="40"
        autocomplete="off"
        [placeholder]="language.t('newGroup.name')"
      />
      <label class="check"
        ><input #open type="checkbox" />{{ language.t('newGroup.public') }}</label
      >
      <div #check></div>
      <button class="big" [disabled]="action.busy()">{{ language.t('newGroup.create') }}</button>
    </form>
    <p class="muted">{{ language.t('admin.notice') }}</p>
  `,
})
export class NewGroup {
  /** Met een sleutel vraagt Cloudflare Turnstile of je een mens bent. */
  readonly siteKey = input.required<string | null>();
  protected readonly language = inject(Language);
  protected readonly action = singleAction();
  protected readonly session = inject(Session);
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly toast = inject(Toast);
  private readonly check = viewChild.required<ElementRef<HTMLElement>>('check');

  private readonly player = viewChild<ElementRef<HTMLInputElement>>('playerInput');

  private token = '';
  private resetCheck?: () => void;

  constructor() {
    afterNextRender(() => void this.showCheck());
  }

  protected create(name: string, isPublic: boolean): void {
    const player = this.player()?.nativeElement.value;
    void this.action.run(async () => {
      try {
        const body = { name, player, isPublic, turnstile: this.token };
        const { id } = await this.api.post<{ id: string }>('/groups', body);
        await this.router.navigate(['/g', id]);
      } catch (error) {
        this.resetCheck?.();
        throw error;
      }
    });
  }

  private async showCheck(): Promise<void> {
    const sitekey = this.siteKey();
    if (!sitekey) return;
    const turnstile = await loadTurnstile().catch(() => null);
    if (!turnstile) return this.toast.show(this.language.t('newGroup.botFailed'));
    const place = this.check().nativeElement;
    if (!place.isConnected) return;
    const widget = turnstile.render(place, { sitekey, callback: (token) => (this.token = token) });
    this.resetCheck = () => turnstile.reset(widget);
  }
}
