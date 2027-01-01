import { inject, Injectable, signal } from '@angular/core';

@Injectable({ providedIn: 'root' })
export class Toast {
  readonly message = signal<string | null>(null);
  private timer?: ReturnType<typeof setTimeout>;

  show(message: string): void {
    this.message.set(message);
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.message.set(null), 4000);
  }

  /** Voert iets uit en toont wat er misgaat. Geeft terug of het lukte. */
  async try(action: () => Promise<unknown>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      this.show(error instanceof Error ? error.message : String(error));
      return false;
    }
  }
}

/** Een knop die niet twee keer te gebruiken is zolang de eerste keer loopt. */
export function singleAction() {
  const toast = inject(Toast);
  const busy = signal(false);
  return {
    busy: busy.asReadonly(),
    async run(action: () => Promise<unknown>): Promise<boolean> {
      if (busy()) return false;
      busy.set(true);
      try {
        return await toast.try(action);
      } finally {
        busy.set(false);
      }
    },
  };
}
