// Monroe County parcels from the free public MapServer.
//
// Source: https://mcgis4.monroecounty-fl.gov/public/rest/services/Parcels/MapServer/0
// Fields used: RECHAR (parcel id, e.g. 00380030-000000), LOCATION, NAME.
// The previous ArcGIS Online URL returned "Invalid URL", so every Monroe
// address search failed to resolve a parcel.

import { addressesMatch, houseNumber, streetLine } from '../address-match';
import { monroeJson } from '../monroe-fetch';
import type { StatewideParcel } from './statewide-cadastral';

export const MONROE_PARCEL_LAYER =
  'https://mcgis4.monroecounty-fl.gov/public/rest/services/Parcels/MapServer/0';

export interface MonroeParcelHit {
  rechar: string;
  location: string | null;
  name: string | null;
  keyName: string | null;
  yearBuilt: number | null;
  legal: string | null;
  mailingAddress: string | null;
  lat: number | null;
  lng: number | null;
  raw: Record<string, unknown>;
}

function s(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v == null ? '' : String(v).trim();
}

function posNum(v: unknown): number | null {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[, ]+/g, '')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Canonical RECHAR is 8 digits, a dash, then 6 digits. */
export function formatMonroeRechar(raw: string): string | null {
  const compact = raw.replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  if (/^\d{14}$/.test(compact)) return `${compact.slice(0, 8)}-${compact.slice(8)}`;
  if (/^\d{8}$/.test(compact)) return `${compact}-000000`;
  const dashed = raw.trim().toUpperCase();
  if (/^\d{8}-\d{6}$/.test(dashed)) return dashed;
  return null;
}

export function monroeFolioVariants(raw: string): string[] {
  const trimmed = raw.trim();
  const compact = trimmed.replace(/[^0-9A-Za-z]/g, '');
  const formatted = formatMonroeRechar(trimmed);
  const out = new Set<string>();
  if (trimmed) out.add(trimmed);
  if (compact) out.add(compact);
  if (formatted) {
    out.add(formatted);
    out.add(formatted.replace('-', ''));
    out.add(formatted.slice(0, 8));
  }
  return Array.from(out);
}

function centroidOf(geom: any): { lat: number; lng: number } | null {
  const ring: number[][] | undefined = geom?.rings?.[0];
  if (!Array.isArray(ring) || ring.length === 0) return null;
  let lat = 0;
  let lng = 0;
  for (const pt of ring) {
    lng += Number(pt[0]);
    lat += Number(pt[1]);
  }
  lat /= ring.length;
  lng /= ring.length;
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

function mapHit(attrs: any, geom?: any): MonroeParcelHit | null {
  const rechar = s(attrs?.RECHAR);
  if (!rechar) return null;
  const c = centroidOf(geom);
  const mail = [s(attrs?.ADD1), s(attrs?.CITY), s(attrs?.STATE), s(attrs?.ZIP)].filter(Boolean).join(', ');
  return {
    rechar,
    location: s(attrs?.LOCATION) || null,
    name: s(attrs?.NAME) || null,
    keyName: s(attrs?.KEYNAME) || null,
    yearBuilt: posNum(attrs?.YRBLT),
    legal: [s(attrs?.LEGAL1), s(attrs?.LEGAL2)].filter(Boolean).join(' ') || null,
    mailingAddress: mail || null,
    lat: c?.lat ?? null,
    lng: c?.lng ?? null,
    raw: attrs ?? {},
  };
}

async function query(params: Record<string, string>): Promise<MonroeParcelHit[]> {
  const q = new URLSearchParams({
    outFields: '*',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'json',
    ...params,
  });
  const data = await monroeJson(`${MONROE_PARCEL_LAYER}/query?${q.toString()}`, 'monroe-parcels');
  if (data?.error) throw new Error(`monroe parcels: ${data.error?.message ?? 'error'}`);
  const feats: any[] = Array.isArray(data?.features) ? data.features : [];
  return feats.map((f) => mapHit(f.attributes, f.geometry)).filter((h): h is MonroeParcelHit => !!h);
}

export async function monroeParcelByRechar(folio: string): Promise<MonroeParcelHit | null> {
  const variants = monroeFolioVariants(folio);
  const formatted = formatMonroeRechar(folio);
  const clauses = variants.map((v) => `RECHAR='${v.replace(/'/g, "''")}'`);
  if (formatted) clauses.push(`RECHAR='${formatted}'`);
  // Prefix form "00380030" is allowed only when it identifies one parcel.
  const compact = folio.replace(/[^0-9A-Za-z]/g, '');
  if (/^\d{8}$/.test(compact)) clauses.push(`RECHAR LIKE '${compact}%'`);
  const hits = await query({
    where: clauses.join(' OR '),
    resultRecordCount: '6',
  });
  const unique = new Map(hits.map((h) => [h.rechar, h]));
  if (unique.size === 1) return Array.from(unique.values())[0];
  if (formatted && unique.has(formatted)) return unique.get(formatted) ?? null;
  return null;
}

export async function monroeParcelByAddress(address: string): Promise<MonroeParcelHit | null> {
  const line = streetLine(address).toUpperCase();
  const num = houseNumber(line);
  if (!num || !line) return null;
  // LOCATION is stored like "161 S INDIES Dr". Search by house number + a
  // street token so "Drive" vs "Dr" still hits, then confirm the street.
  const streetBits = line
    .replace(new RegExp(`^${num}\\s+`), '')
    .replace(/\b(DRIVE|DR|STREET|ST|LANE|LN|AVENUE|AVE|ROAD|RD|BOULEVARD|BLVD)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!streetBits) return null;
  const where = `LOCATION LIKE '${num.replace(/'/g, "''")} %${streetBits.replace(/'/g, "''")}%'`;
  const hits = await query({ where, resultRecordCount: '8' });
  const matched = hits.filter((h) => h.location && addressesMatch(address, h.location));
  if (matched.length === 1) return matched[0];
  if (matched.length > 1) return matched[0];
  return hits.length === 1 && hits[0].location && addressesMatch(address, hits[0].location) ? hits[0] : null;
}

export async function monroeParcelByPoint(lat: number, lng: number): Promise<MonroeParcelHit | null> {
  const hits = await query({
    geometry: JSON.stringify({ x: lng, y: lat, spatialReference: { wkid: 4326 } }),
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    resultRecordCount: '4',
  });
  return hits[0] ?? null;
}

export function monroeHitToParcel(hit: MonroeParcelHit): StatewideParcel {
  const site = hit.location
    ? [hit.location, hit.keyName].filter(Boolean).join(', ')
    : null;
  return {
    coNo: 54,
    countyKey: 'monroe',
    parcelId: hit.rechar,
    owner: hit.name,
    siteAddress: site,
    mailingAddress: hit.mailingAddress,
    mailingMatchesSite: null,
    yearBuilt: hit.yearBuilt,
    effectiveYearBuilt: null,
    livingArea: posNum(hit.raw?.FLA),
    landSqft: posNum(hit.raw?.AREA1),
    dorUseDescription: s(hit.raw?.PC) || null,
    legal: hit.legal,
    justValue: posNum(hit.raw?.PJUST2),
    assessedValue: posNum(hit.raw?.PASSD2),
    taxableValue: posNum(hit.raw?.PTAX2),
    homesteadStatusText: 'Homestead status not evaluated from this source; confirm with the Monroe County Property Appraiser.',
    sales: [],
    assessmentYear: posNum(hit.raw?.PYEAR2),
    paRecordUrl: s(hit.raw?.MCPA_URL) || null,
  };
}
