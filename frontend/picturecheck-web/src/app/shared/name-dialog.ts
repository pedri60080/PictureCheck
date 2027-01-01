import { afterNextRender, Component, ElementRef, inject, viewChild } from '@angular/core';

import { Language } from '../core/language';
import { Session } from '../core/session';
import { singleAction, Toast } from '../core/toast';

@Component({
  selector: 'app-name-dialog',
  template: `
    <dialog #dialog (close)="session.renaming.set(false)">
      <h2>{{ language.t('name') }}</h2>
      <p class="muted">{{ language.t('myName.info') }}</p>
      <form (submit)="$event.preventDefault(); save(name.value)">
        <input
          #name
          type="text"
          maxlength="20"
          autocomplete="off"
          [value]="session.account().name ?? ''"
          [attr.aria-label]="language.t('name')"
        />
        <button class="big" [disabled]="action.busy()">{{ language.t('myName.save') }}</button>
      </form>
      <button class="big plain" type="button" (click)="dialog.close()">
        {{ language.t('close') }}
      </button>
    </dialog>
  `,
})
export class NameDialog {
  protected readonly language = inject(Language);
  protected readonly session = inject(Session);
  protected readonly action = singleAction();
  private readonly toast = inject(Toast);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  constructor() {
    afterNextRender(() => this.dialog().nativeElement.showModal());
  }

  protected async save(name: string): Promise<void> {
    if (!(await this.action.run(() => this.session.rename(name)))) return;
    this.toast.show(this.language.t('myName.saved'));
    this.dialog().nativeElement.close();
  }
}
