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

// Zoveel meldingen maken een foto fake, en zoveel stemmen keuren een woord af: een derde van de andere spelers, maar minstens 2.
// Met één andere speler is 1 genoeg, anders zou dat daar nooit werken.
export const reportsNeeded = (others) => Math.max(1, Math.min(others, Math.max(2, Math.ceil(others / 3))));

export const LIMITS = {
  createPerIp: 3,
  createGlobal: 200,
  joinPerIp: 20,
  photosPerPlayer: 60,
  commentsPerPlayer: 200,
};

// Hoe langer een woord openstaat, hoe moeilijker het blijkbaar is en hoe meer het oplevert.
// Steeds grotere stappen, zodat de punten in de nacht niet te ver oplopen. [vanaf, punten]
const POINTS = [
  [0, 1], [15 * MINUTE, 2], [30 * MINUTE, 3], [45 * MINUTE, 4], [HOUR, 6], [2 * HOUR, 10], [4 * HOUR, 15],
  [6 * HOUR, 20], [9 * HOUR, 26], [12 * HOUR, 33], [16 * HOUR, 41], [20 * HOUR, 50],
];
export const pointsFor = (elapsed) => POINTS.findLast(([from]) => elapsed >= from)?.[1] ?? POINTS[0][1];
// Wanneer de punten weer stijgen en naar hoeveel, of null op het maximum.
export function nextPoints(elapsed) {
  const next = POINTS.find(([from]) => from > elapsed);
  return next ? { after: next[0], points: next[1] } : null;
}

// Strafpunten voor een fake: wat de foto waard was, binnen deze grenzen. Een score komt nooit onder 0.
export const MIN_PENALTY = 10;
export const MAX_PENALTY = 25;
export const penaltyFor = (points) => Math.min(MAX_PENALTY, Math.max(MIN_PENALTY, points));

// Wie het woord koos, deelt mee als iemand het haalt. Was het te moeilijk, dan kost het punten.
export const bonusFor = (points) => Math.round(points / 2);
export const TOO_HARD_PENALTY = 10;

// voters = aantal actieve spelers behalve de fotograaf
export function verdict(up, down, voters, age) {
  const needed = Math.max(1, Math.min(2, voters));
  if (up >= needed && up > down) return "approved";
  if (down >= needed && down > up) return "rejected";
  if (age >= AUTO_APPROVE_AFTER) return down > up ? "rejected" : "approved";
  return null;
}
