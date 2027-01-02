import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatDividerModule } from '@angular/material/divider';
import { MatMenuModule, MenuPositionX } from '@angular/material/menu';

import { ICONS } from './icons';
import { computeUserInitials, type UserMenuItem, type UserMenuProfile } from './user-menu.model';

// Overgenomen uit Concepts (libs/shared-ui/ui/user-menu). Toegevoegd voor PictureCheck: triggerLabel, en per
// item imageUrl, footnote, children (submenu), current, lang, danger en indent, en opened. Iconen zijn SVG in plaats van een lettertype.
@Component({
  selector: 'mr-user-menu, app-user-menu',
  standalone: true,
  imports: [MatMenuModule, MatDividerModule],
  templateUrl: './user-menu.html',
  styleUrl: './user-menu.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserMenuComponent {
  protected readonly icons = ICONS;

  /** User profile configuration */
  readonly user = input<UserMenuProfile | null | undefined>();
  readonly displayName = input<string>('');
  readonly subLabel = input<string>('');
  readonly avatarUrl = input<string | null>(null);
  readonly customInitials = input<string>('');

  /** Accessible name of the trigger button */
  readonly triggerLabel = input<string>('');

  /** Menu items list */
  readonly items = input<UserMenuItem[]>([]);

  /** Trigger button badge count */
  readonly badgeCount = input<number>(0);

  /** Sign out button control */
  readonly showSignOut = input<boolean>(true);
  readonly signOutLabel = input<string>('Sign out');

  /** Small muted line at the bottom of the menu, e.g. the app version */
  readonly footnote = input<string>('');

  /** Menu alignment */
  readonly xPosition = input<MenuPositionX>('before');

  /** Disabled trigger */
  readonly disabled = input<boolean>(false);

  /** Outputs */
  readonly opened = output<void>();
  readonly signOut = output<void>();
  readonly itemClick = output<UserMenuItem>();

  protected readonly displayLabel = computed(() => {
    const userProfile = this.user();
    if (userProfile?.name) return userProfile.name;
    const name = this.displayName();
    return name || 'User';
  });

  protected readonly displaySubLabel = computed(() => {
    const userProfile = this.user();
    if (userProfile?.subLabel !== undefined) return userProfile.subLabel ?? '';
    return this.subLabel();
  });

  protected readonly initials = computed(() => {
    const custom = this.customInitials();
    if (custom) return custom;
    const userProfile = this.user();
    if (userProfile?.initials) return userProfile.initials;
    return computeUserInitials(this.displayLabel());
  });

  protected readonly visibleItems = computed(() => {
    return this.items().filter((item) => item.visible !== false);
  });

  protected onItemClick(item: UserMenuItem): void {
    if (item.action) {
      item.action();
    }
    this.itemClick.emit(item);
  }

  protected onSignOutClick(): void {
    this.signOut.emit();
  }
}
