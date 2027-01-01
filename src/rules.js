// Alle spelregels op één plek: pas hier de getallen aan.
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

// De speeldag, in hele uren. Daarbuiten is het nachtrust: de klok staat stil en er gaan geen meldingen uit.
export const DAY_START = 7;
export const DAY_END = 23;

// Deze tijden zijn speeltijd: de nacht telt niet mee. Een woord duurt zo precies een etmaal.
export const WORD_LIFETIME = 16 * HOUR;
export const AUTO_APPROVE_AFTER = 2 * HOUR;
export const PICK_TIMEOUT = HOUR; // daarna mag iedereen het woord kiezen
export const REFUSE_WINDOW = 8 * HOUR; // zo lang kun je een woord afkeuren
export const REFUSE_WAIT = 2 * HOUR; // zo lang kan wie afkeurt geen foto insturen

export const GOAL = 100; // wie dit als eerste heeft, wint het spel
export const MAX_ATTEMPTS = 3; // afgekeurde foto's per speler per woord
export const EMPTY_GROUP_TTL = 2 * DAY;
export const IDLE_GROUP_TTL = 90 * DAY;
export const PHOTO_TTL = 30 * DAY;

// Inloggen met een code per e-mail.
export const CODE_LIFETIME = 10 * MINUTE;
export const CODE_TRIES = 5;
export const CODE_WAIT = MINUTE; // zo lang tussen twee codes

export const MAX_PLAYERS = 30;
export const MAX_REQUESTS = 20;
export const MAX_PHOTO_BYTES = 800_000;
export const MAX_COMMENT = 300; // tekens

// Zoveel meldingen maken een foto fake: een derde van de andere spelers, maar minstens 2.
// Met één andere speler is 1 genoeg, anders zou dat daar nooit werken.
export const reportsNeeded = (others) => Math.max(1, Math.min(others, Math.max(2, Math.ceil(others / 3))));

// Zoveel stemmen keuren een woord af: de helft van alle spelers, maar minstens 2. others = iedereen behalve de kiezer.
export const refusalsNeeded = (others) => Math.max(1, Math.min(others, Math.max(2, Math.floor((others + 1) / 2))));
// Zoveel duimen beslissen over een foto: een kwart van alle spelers. voters = iedereen behalve de fotograaf.
export const votesNeeded = (voters) => Math.ceil((voters + 1) / 4);

export const LIMITS = {
  createPerIp: 3,
  createGlobal: 200,
  joinPerIp: 20,
  photosPerPlayer: 60,
  commentsPerPlayer: 200,
  mailPerIp: 20,
  mailPerAddress: 10,
  mailGlobal: 400, // Gmail stopt bij ongeveer 500 per dag
};

// Hoe langer een woord openstaat, hoe moeilijker het blijkbaar is en hoe meer het oplevert.
// [vanaf hoeveel speeltijd, Pinkies]
const POINTS = [
  [0, 1], [15 * MINUTE, 2], [30 * MINUTE, 3], [45 * MINUTE, 4], [HOUR, 6], [2 * HOUR, 10], [3 * HOUR, 15],
  [4 * HOUR, 20], [6 * HOUR, 26], [8 * HOUR, 33], [11 * HOUR, 41], [13 * HOUR, 50],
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
export const REFUSED_PENALTY = 3; // voor de kiezer van een afgekeurd woord
export const REJECTED_PENALTY = 3; // voor de maker van een afgekeurde foto

export function verdict(up, down, voters, age) {
  const needed = votesNeeded(voters);
  if (up >= needed && up > down) return "approved";
  if (down >= needed && down > up) return "rejected";
  if (age >= AUTO_APPROVE_AFTER) return down > up ? "rejected" : "approved";
  return null;
}
