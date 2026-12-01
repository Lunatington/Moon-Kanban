export const POINTS = [1, 2, 3, 5, 8, 13, 21, 34, 55];

/** 95 → "1h 35m", 30 → "30m", 120 → "2h" */
export function fmtDuration(min) {
  min = Math.round(min || 0);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/**
 * Estimate label: hours up to one working day, then working days.
 * 90 → "1h 30m", 480 → "8h", 960 → "2d", 1200 → "2.5d" (with an 8h day)
 */
export function fmtEstimate(min, dayHours = 8) {
  const dayMin = dayHours * 60;
  if (!dayMin || min <= dayMin) return fmtDuration(min);
  return `${Math.round((min / dayMin) * 10) / 10}d`;
}

/** "about 2 working days" for estimates longer than a day, else null */
export function fmtWorkdays(min, dayHours = 8) {
  const dayMin = dayHours * 60;
  if (!dayMin || min <= dayMin) return null;
  const d = Math.round((min / dayMin) * 10) / 10;
  return `about ${d} working day${d === 1 ? '' : 's'}`;
}

/** Long form for the task editor: "about 1 hour 30 minutes" */
export function fmtDurationLong(min) {
  min = Math.round(min || 0);
  const h = Math.floor(min / 60);
  const m = min % 60;
  const parts = [];
  if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
  if (m || !h) parts.push(`${m} minute${m === 1 ? '' : 's'}`);
  return parts.join(' ');
}

export const minutesFor = (points, settings) => (points ? Number(settings.pointsMap[points]) || 0 : 0);

/** "09:30" → 570 */
export function parseHm(hm) {
  const [h, m] = String(hm).split(':').map(Number);
  return h * 60 + m;
}

/** 570 → "09:30"; wraps past midnight */
export function fmtHm(totalMin) {
  const m = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export const minutesNow = (d = new Date()) => d.getHours() * 60 + d.getMinutes();

export function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

export function fmtRelative(ts) {
  const diff = ts - Date.now();
  const abs = Math.abs(diff);
  if (abs < 60_000) return 'just now';
  if (abs < 3600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86400_000) return rtf.format(Math.round(diff / 3600_000), 'hour');
  if (abs < 30 * 86400_000) return rtf.format(Math.round(diff / 86400_000), 'day');
  return new Date(ts).toLocaleDateString();
}

/** Time remaining as a compact label: "23h", "45m" */
export function fmtRemaining(ms) {
  if (ms <= 60_000) return 'any minute';
  const min = Math.ceil(ms / 60_000);
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  return h >= 48 ? `${Math.round(h / 24)}d` : `${h}h`;
}

export const fmtDate = (ts, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(ts).toLocaleDateString(undefined, opts);

export const fmtTime = (ts) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** Moon phase for a date — purely decorative, because why not. */
export function moonPhase(date = new Date()) {
  const synodic = 29.530588853;
  const knownNewMoon = Date.UTC(2000, 0, 6, 18, 14);
  const days = (date.getTime() - knownNewMoon) / 86400_000;
  const age = ((days % synodic) + synodic) % synodic;
  const idx = Math.floor((age / synodic) * 8 + 0.5) % 8;
  const names = ['New Moon', 'Waxing Crescent', 'First Quarter', 'Waxing Gibbous', 'Full Moon', 'Waning Gibbous', 'Last Quarter', 'Waning Crescent'];
  const emoji = ['🌑', '🌒', '🌓', '🌔', '🌕', '🌖', '🌗', '🌘'];
  const illumination = (1 - Math.cos((2 * Math.PI * age) / synodic)) / 2;
  return { age, name: names[idx], emoji: emoji[idx], illumination };
}
