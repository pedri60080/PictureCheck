import { Injectable, signal } from '@angular/core';

export interface ShareRequest {
  url: string;
  title: string;
  whatsapp: boolean;
}

@Injectable({ providedIn: 'root' })
export class Share {
  readonly request = signal<ShareRequest | null>(null);

  /** Het deelmenu van de telefoon bestaat alleen via https. Anders komt er een venster met de link. */
  async open(url: string, title: string, whatsapp = false): Promise<void> {
    if (navigator.share) await navigator.share({ title, url }).catch(() => {});
    else this.request.set({ url, title, whatsapp });
  }
}
