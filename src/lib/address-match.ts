// Address identity: ZIP, house number, and street name.
//
// Two published failures made this module necessary:
//   1. parseZip took the first 5-digit token, so house number 13417 was read
//      as ZIP 13417 and the Homestead report opened with ADDRESS MATCH UNCERTAIN.
//   2. A Broward search for 1000 Coconut Creek Blvd returned 3501 SW Davie Rd
//      with no warning. A paid report cannot ship a different property.
//
// ZIP is taken only from the end of the string or from the token after the
// state. House number + street name are compared after expanding common
// suffix abbreviations so "Dr" and "Drive" still match.

const SUFFIX: Record<string, string> = {
  alley: 'aly', aly: 'aly',
  avenue: 'ave', ave: 'ave', av: 'ave',
  boulevard: 'blvd', blvd: 'blvd',
  circle: 'cir', cir: 'cir',
  court: 'ct', ct: 'ct',
  drive: 'dr', dr: 'dr',
  highway: 'hwy', hwy: 'hwy',
  lane: 'ln', ln: 'ln',
  parkway: 'pkwy', pkwy: 'pkwy',
  place: 'pl', pl: 'pl',
  road: 'rd', rd: 'rd',
  street: 'st', st: 'st',
  terrace: 'ter', ter: 'ter',
  trail: 'trl', trl: 'trl',
  way: 'way',
};

const DIRECTION: Record<string, string> = {
  north: 'n', n: 'n',
  south: 's', s: 's',
  east: 'e', e: 'e',
  west: 'w', w: 'w',
  northeast: 'ne', ne: 'ne',
  northwest: 'nw', nw: 'nw',
  southeast: 'se', se: 'se',
  southwest: 'sw', sw: 'sw',
};

/** ZIP from the end of the address, or the token immediately after FL/Florida. */
export function parseZip(s: string): string | null {
  const t = (s ?? '').trim();
  if (!t) return null;
  const atEnd = t.match(/\b(\d{5})(?:-\d{4})?\s*$/);
  if (atEnd) return atEnd[1];
  const afterState = t.match(/\b(?:FL|Florida)\b[,\s]+(\d{5})(?:-\d{4})?\b/i);
  return afterState ? afterState[1] : null;
}

export function houseNumber(s: string | null | undefined): string | null {
  const m = String(s ?? '').trim().match(/^(\d+[A-Za-z]?)\b/);
  return m ? m[1].toLowerCase() : null;
}

function tokens(street: string): string[] {
  return street
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => DIRECTION[w] ?? SUFFIX[w] ?? w);
}

/** Street line only: drop city, state, ZIP, and unit noise. */
export function streetLine(address: string | null | undefined): string {
  const raw = String(address ?? '').trim();
  if (!raw) return '';
  const first = raw.split(',')[0] ?? raw;
  return first
    .replace(/\b(?:FL|Florida)\b.*$/i, '')
    .replace(/\s+\d{5}(?:-\d{4})?\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeStreet(address: string | null | undefined): string {
  const line = streetLine(address);
  const num = houseNumber(line);
  const rest = num ? line.slice(line.toLowerCase().indexOf(num) + num.length) : line;
  return [num, ...tokens(rest)].filter(Boolean).join(' ');
}

export function streetNameKey(address: string | null | undefined): string {
  const line = streetLine(address);
  const num = houseNumber(line);
  const rest = num ? line.slice(line.toLowerCase().indexOf(num) + num.length) : line;
  // Drop the suffix token so "SW 260 Ln" and "SW 260 Lane" still share a key,
  // but keep the directional and the name itself.
  const parts = tokens(rest);
  const suffixAt = parts.findIndex((w) => Object.values(SUFFIX).includes(w));
  // Stop at the street suffix so a city typed without a comma
  // ("13417 SW 260 Ln Homestead") still matches the county street line.
  const core = (suffixAt >= 0 ? parts.slice(0, suffixAt) : parts).filter((w) => !Object.values(SUFFIX).includes(w));
  return core.join(' ');
}

/**
 * True when the resolved site is the same house number and street name as
 * the typed input. City/ZIP disagreement is handled separately; a different
 * street is a different property and must be refused.
 */
export function addressesMatch(
  input: string | null | undefined,
  resolved: string | null | undefined,
): boolean {
  const aNum = houseNumber(streetLine(input));
  const bNum = houseNumber(streetLine(resolved));
  if (!aNum || !bNum || aNum !== bNum) return false;
  const aStreet = streetNameKey(input);
  const bStreet = streetNameKey(resolved);
  if (!aStreet || !bStreet) return false;
  return aStreet === bStreet || aStreet.includes(bStreet) || bStreet.includes(aStreet);
}

/** Mailing vs site: compare normalized street lines only. */
export function mailingMatchesSiteStreet(
  mailing: string | null | undefined,
  site: string | null | undefined,
): boolean | null {
  const m = normalizeStreet(mailing);
  const s = normalizeStreet(site);
  if (!m || !s) return null;
  return m === s;
}

export function looksLikeFolio(raw: string | null | undefined): boolean {
  const t = String(raw ?? '').trim();
  if (!t) return false;
  if (/[a-z]/i.test(t) && !/^[0-9A-Za-z-]+$/.test(t)) return false;
  const compact = t.replace(/[^0-9A-Za-z]/g, '');
  return compact.length >= 6 && compact.length <= 20 && /\d/.test(compact) && !/\s/.test(t);
}
