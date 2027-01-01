import { inject, Injectable, signal } from '@angular/core';

import { Api } from './api';

/** Foto's zijn alleen voor leden, dus ze komen met het token van de speler binnen en niet via een gewoon adres. */
@Injectable({ providedIn: 'root' })
export class Photos {
  private readonly api = inject(Api);
  private readonly loaded = new Map<string, Promise<string>>();

  /** De foto die groot in beeld staat. */
  readonly enlarged = signal<{ src: string; caption: string } | null>(null);

  load(path: string): Promise<string> {
    let url = this.loaded.get(path);
    if (!url) {
      url = this.api.photo(path).then((blob) => URL.createObjectURL(blob));
      this.loaded.set(path, url);
      url.catch(() => this.loaded.delete(path));
    }
    return url;
  }

  forget(): void {
    for (const url of this.loaded.values()) void url.then(URL.revokeObjectURL, () => {});
    this.loaded.clear();
  }
}
