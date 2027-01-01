// De speelklok: tussen 23:00 en 7:00 (tijd van de spelleider) staat alles stil.
import { DAY_END, DAY_START, HOUR } from "./rules.js";

export const DEFAULT_ZONE = "Europe/Amsterdam";
const formats = new Map();
function format(zone) {
  if (!formats.has(zone))
    formats.set(zone, new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }));
  return formats.get(zone);
}
// Een tijdzone uit de browser, of null als hij niet bestaat.
export function validZone(zone) {
  if (!zone || zone.length > 64) return null;
  try { format(zone); return zone; } catch { return null; }
}

// Milliseconden sinds middernacht, lokale tijd.
function timeOfDay(at, zone) {
  const part = Object.fromEntries(format(zone).formatToParts(at).map(({ type, value }) => [type, Number(value)]));
  return ((part.hour * 60 + part.minute) * 60 + part.second) * 1000 + (at % 1000);
}
// Is het nacht, en tot wanneer duurt deze nacht of speeldag?
function phase(at, zone) {
  const time = timeOfDay(at, zone);
  const [from, to] = [DAY_START * HOUR, DAY_END * HOUR];
  if (time >= from && time < to) return { night: false, until: at + to - time };
  const morning = at + (time < from ? from - time : 24 * HOUR - time + from);
  return { night: true, until: morning + from - timeOfDay(morning, zone) }; // de klok kan die nacht een uur zijn verzet
}
export const nightUntil = (at, zone) => {
  const now = phase(at, zone);
  return now.night ? now.until : null;
};
// Alle nachten tussen twee momenten, als [begin, einde].
export function nightsBetween(from, to, zone) {
  const nights = [];
  while (from < to) {
    const { night, until } = phase(from, zone);
    if (night) nights.push([from, until]);
    from = until;
  }
  return nights;
}
// Hoeveel speeltijd er tussen twee momenten zit. Meer dan `enough` hoeft niet geteld te worden.
export function playTime(from, to, zone, enough = Infinity) {
  let sum = 0;
  while (from < to && sum < enough) {
    const { night, until } = phase(from, zone);
    if (!night) sum += Math.min(until, to) - from;
    from = until;
  }
  return sum;
}
// Het moment waarop er zoveel speeltijd voorbij is.
export function afterPlay(from, time, zone) {
  for (;;) {
    const { night, until } = phase(from, zone);
    if (!night) {
      if (from + time <= until) return from + time;
      time -= until - from;
    }
    from = until;
  }
}
