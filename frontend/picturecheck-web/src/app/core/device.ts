import { Injectable, signal } from '@angular/core';

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

const agent = navigator.userAgent;

@Injectable({ providedIn: 'root' })
export class Device {
  readonly android = /android/i.test(agent);
  // Een iPad doet zich voor als Mac, maar een Mac heeft geen aanraakscherm.
  readonly apple =
    /iphone|ipad/i.test(agent) || (/macintosh/i.test(agent) && navigator.maxTouchPoints > 1);
  readonly installed =
    !!(navigator as { standalone?: boolean }).standalone ||
    matchMedia('(display-mode: standalone)').matches;
  /** Op een computer is er geen uitleg om de app te installeren. */
  readonly canInstall = (this.android || this.apple) && !this.installed;

  private readonly prompt = signal<InstallPrompt | null>(null);
  /** De browser van een Android-telefoon kan de app zelf installeren. */
  readonly offersInstall = () => this.android && this.prompt() !== null;

  constructor() {
    addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.prompt.set(event as InstallPrompt);
    });
  }

  /** De browser geeft per aanbod één kans om te installeren; daarna blijft de uitleg over. */
  install(): void {
    void this.prompt()?.prompt();
    this.prompt.set(null);
  }
}
