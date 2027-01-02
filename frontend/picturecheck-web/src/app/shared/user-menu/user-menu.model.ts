import { IconName } from './icons';

export interface UserMenuProfile {
  name: string;
  subLabel?: string | null;
  avatarUrl?: string | null;
  initials?: string | null;
}

export interface UserMenuItem {
  id: string;
  label: string;
  icon?: IconName;
  action?: () => void;
  badgeCount?: number;
  badgeText?: string;
  dividerAfter?: boolean;
  disabled?: boolean;
  visible?: boolean;
  /** Small picture instead of an icon, e.g. a flag */
  imageUrl?: string;
  /** Opens as a submenu */
  children?: UserMenuItem[];
  /** The chosen option in a submenu, or the place where the user is now */
  current?: boolean;
  /** Language of the label, if it differs from the page */
  lang?: string;
  danger?: boolean;
  /** Belongs to the item above it */
  indent?: boolean;
}

export function computeUserInitials(name: string | null | undefined): string {
  if (!name || !name.trim()) return '?';
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase();
}
