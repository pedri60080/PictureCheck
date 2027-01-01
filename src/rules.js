// Alle spelregels op één plek: pas hier de getallen aan.
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const WORD_LIFETIME = DAY;
export const AUTO_APPROVE_AFTER = 2 * HOUR;
export const PICK_TIMEOUT = 8 * HOUR; // daarna mag ook de spelleider het woord kiezen
export const EMPTY_GROUP_TTL = 2 * DAY;
export const IDLE_GROUP_TTL = 90 * DAY;
export const PHOTO_TTL = 30 * DAY;

export const MAX_PLAYERS = 30;
export const MAX_REQUESTS = 20;
export const MAX_PHOTO_BYTES = 800_000;
export const MAX_COMMENT = 300; // tekens

export const FAKE_PENALTY = 50; // minpunten voor een foto die als fake is gemeld

// Zoveel meldingen maken een foto fake: een derde van de andere spelers, maar minstens 2.
// Met één andere speler is 1 genoeg, anders zou melden daar nooit werken.
export const reportsNeeded = (others) => Math.max(1, Math.min(others, Math.max(2, Math.ceil(others / 3))));

export const LIMITS = {
  createPerIp: 3,
  createGlobal: 200,
  joinPerIp: 20,
  photosPerPlayer: 60,
  commentsPerPlayer: 200,
};

// Hoe langer een woord openstaat, hoe moeilijker het blijkbaar is en hoe meer het oplevert.
// Het eerste uur telt per kwartier: 1, 2, 3, 4. Het tweede uur is 6, daarna komt er elk uur 4 bij.
// Het 19e uur is 75 en vanaf daar komt er elk uur 5 bij, tot 100 in het 24e uur.
export function pointsFor(elapsed) {
  if (elapsed < HOUR) return 1 + Math.floor(elapsed / (15 * MINUTE));
  const hours = Math.floor(Math.min(elapsed, WORD_LIFETIME - 1) / HOUR); // hele uren die voorbij zijn
  return hours < 18 ? 2 + 4 * hours : 75 + 5 * (hours - 18);
}
// Wanneer de punten weer stijgen en naar hoeveel, of null in het laatste uur.
export function nextPoints(elapsed) {
  const step = elapsed < HOUR ? 15 * MINUTE : HOUR;
  const after = (Math.floor(elapsed / step) + 1) * step;
  return after < WORD_LIFETIME ? { after, points: pointsFor(after) } : null;
}

// voters = aantal actieve spelers behalve de fotograaf
export function verdict(up, down, voters, age) {
  const needed = Math.max(1, Math.min(2, voters));
  if (up >= needed && up > down) return "approved";
  if (down >= needed && down > up) return "rejected";
  if (age >= AUTO_APPROVE_AFTER) return down > up ? "rejected" : "approved";
  return null;
}
