import {
  afterNextRender,
  Component,
  ElementRef,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';

import { Language } from '../core/language';
import { Share, ShareRequest } from '../core/share';

/** Zonder het deelmenu van de telefoon: link tonen en meteen kopiëren. */
@Component({
  selector: 'app-share-dialog',
  template: `
    <dialog #dialog (close)="share.request.set(null)">
      <h2>{{ request().title }}</h2>
      <input
        #link
        type="text"
        readonly
        [value]="request().url"
        [attr.aria-label]="language.t('share.link')"
        (click)="link.select()"
      />
      <p class="muted" role="status">{{ status() }}</p>
      <button class="big" type="button" (click)="copy()">{{ language.t('share.copy') }}</button>
      @if (request().whatsapp) {
        <a class="button" [href]="whatsapp()" target="_blank" rel="noopener">{{
          language.t('share.whatsapp')
        }}</a>
      }
      <button class="big plain" type="button" (click)="dialog.close()">
        {{ language.t('close') }}
      </button>
    </dialog>
  `,
})
export class ShareDialog {
  readonly request = input.required<ShareRequest>();
  protected readonly language = inject(Language);
  protected readonly share = inject(Share);
  protected readonly status = signal('');
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly link = viewChild.required<ElementRef<HTMLInputElement>>('link');

  constructor() {
    afterNextRender(() => {
      this.dialog().nativeElement.showModal();
      this.copy();
    });
  }

  protected whatsapp(): string {
    return `https://wa.me/?text=${encodeURIComponent(`${this.request().title}: ${this.request().url}`)}`;
  }

  protected copy(): void {
    const link = this.link().nativeElement;
    link.focus();
    link.setSelectionRange(0, link.value.length);
    // execCommand is verouderd, maar werkt als enige ook via http.
    this.status.set(
      this.language.t(document.execCommand('copy') ? 'share.copied' : 'share.holdToCopy'),
    );
  }
}
