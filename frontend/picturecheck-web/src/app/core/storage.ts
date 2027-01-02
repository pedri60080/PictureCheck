// Bewaard op het toestel. De sleutels zijn die van de eerdere versies, zodat iedereen dezelfde speler blijft.
export type StorageKey = 'pc_token' | 'pc_lang' | 'pc_login' | 'pc_push_asked' | `pc_seen:${string}`;

export function read(key: StorageKey): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function save(key: StorageKey, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Geen opslag, bijvoorbeeld in een privévenster: dan geldt het alleen nu.
  }
}
