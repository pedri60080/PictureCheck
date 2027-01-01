import { Component, inject } from '@angular/core';
import { RouterLink, RouterOutlet } from '@angular/router';

import { Camera, CameraRequests } from './shared/camera';
import { LanguageMenu } from './shared/language-menu';
import { NameDialog } from './shared/name-dialog';
import { Photos } from './core/photos';
import { PhotoViewer } from './shared/photo-viewer';
import { Session } from './core/session';
import { Share } from './core/share';
import { ShareDialog } from './shared/share-dialog';
import { Toast } from './core/toast';
import { AccountMenu } from './shared/account-menu';

@Component({
  selector: 'app-root',
  imports: [
    AccountMenu,
    Camera,
    LanguageMenu,
    NameDialog,
    PhotoViewer,
    RouterLink,
    RouterOutlet,
    ShareDialog,
  ],
  template: `
    <header>
      <a routerLink="/">
        <img src="/icon.svg" alt="" width="36" height="36" /><span>PictureCheck</span>
      </a>
      @if (session.account().email) {
        @defer (on immediate) {
          <app-account-menu />
        }
      } @else {
        <app-language-menu />
      }
    </header>
    <main><router-outlet /></main>
    @if (photos.enlarged(); as photo) {
      <app-photo-viewer [src]="photo.src" [caption]="photo.caption" />
    }
    @if (camera.request(); as request) {
      <app-camera [request]="request" />
    }
    @if (share.request(); as request) {
      <app-share-dialog [request]="request" />
    }
    @if (session.renaming()) {
      <app-name-dialog />
    }
    <div id="toast" role="status" [hidden]="toast.message() === null">{{ toast.message() }}</div>
  `,
})
export class App {
  protected readonly session = inject(Session);
  protected readonly photos = inject(Photos);
  protected readonly camera = inject(CameraRequests);
  protected readonly share = inject(Share);
  protected readonly toast = inject(Toast);

  constructor() {
    navigator.serviceWorker?.register('/sw.js').catch(() => {});
  }
}
