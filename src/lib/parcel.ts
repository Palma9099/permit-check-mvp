// Parcel polygon fetcher.
//
// The vision model was flagging neighbor features (the most painful bug: a
// pool in the NEIGHBOR'S yard reported as the subject's pool). To fix it we
// need to show the model exactly where the subject parcel ends. We do that
// by drawing the parcel polygon in red on the satellite image — but first we
// need the polygon coordinates.
//
// Source strategy, in order of preference:
//   1. Known county-specific ArcGIS parcel services (Miami-Dade confirmed;
//      others best-effort).
//   2. FL DOR / statewide parcel layer (covers all 67 counties).
//   3. Generated fallback polygon — a small ~100ft square centered on the
//      geocoded point. Not an actual parcel, but gives the vision model a
//      usable "subject area" hint so it doesn't drift into neighbors.
//
// Any fetch failure falls through silently to the next source. Never throw —
// the main report should always render.

import { unstable_cache } from 'next/cache';
import type { ParcelRing } from './types';
import { monroeFetch } from './monroe-fetch';

export interface ParcelPolygonResult {
  polygon: ParcelRing;
  source: string;        // human-readable source label for the report
  isFallback: boolean;   // true when we had to synthesize a box
}

// ---------------------------------------------------------------------------
// Esri FeatureServer helper — returns the polygon geometry for the first
// feature whose geometry CONTAINS the given point.
// ---------------------------------------------------------------------------

interface EsriQueryOpts {
  baseUrl: string;   // e.g. https://services.arcgis.com/.../FeatureServer/0
  sourceLabel: string;
}

// The real ArcGIS query, wrapped in unstable_cache so a parcel polygon is
// pulled from the (rate-limited) county GIS AT MOST ONCE per 30 days and then
// served from cache on every repeat lookup. unstable_cache caches the RETURN
// VALUE, so it works even though the route is `force-dynamic` (which forces
// raw fetch() to no-store and would ignore a Data-Cache hint).
//
// The inner fn THROWS on any failure (HTTP error, timeout, no rings) so a
// transient error is NEVER cached — only a real polygon is stored; failures
// simply retry on the next call. This is the durable fix for the throttling
// that kept dropping us to the synthetic box (which misaims the Street View
// front heading on corner lots).
const cachedEsriQuery = unstable_cache(
  async (
    lat: number,
    lng: number,
    baseUrl: string,
    sourceLabel: string,
  ): Promise<ParcelPolygonResult> => {
    // ~5m envelope (not a strict point) so a rooftop geocode on the lot line
    // still returns the containing parcel.
    const DELTA = 0.00005;
    const envelope = {
      xmin: lng - DELTA, ymin: lat - DELTA,
      xmax: lng + DELTA, ymax: lat + DELTA,
      spatialReference: { wkid: 4326 },
    };
    const u = new URL(baseUrl + '/query');
    u.searchParams.set('geometry', JSON.stringify(envelope));
    u.searchParams.set('geometryType', 'esriGeometryEnvelope');
    u.searchParams.set('inSR', '4326');
    u.searchParams.set('outSR', '4326');
    u.searchParams.set('spatialRel', 'esriSpatialRelIntersects');
    u.searchParams.set('returnGeometry', 'true');
    u.searchParams.set('outFields', '');
    u.searchParams.set('f', 'json');
    u.searchParams.set('resultRecordCount', '1');
    // 15s timeout via race (MDC ArcGIS can take 8-12s under load).
    const href = u.toString();
    const fetchPromise = href.includes('monroecounty-fl.gov') ? monroeFetch(href) : fetch(href);
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${sourceLabel} timeout`)), 15000),
    );
    const res = await Promise.race([fetchPromise, timeoutPromise]);
    if (!res.ok) throw new Error(`${sourceLabel} HTTP ${res.status}`);
    const data: any = await res.json();
    if (data?.error) throw new Error(`${sourceLabel} arcgis-error`);
    const rings: any[] | undefined = data?.features?.[0]?.geometry?.rings;
    if (!Array.isArray(rings) || rings.length === 0) throw new Error(`${sourceLabel} no-rings`);
    const ring = rings[0];
    if (!Array.isArray(ring) || ring.length < 3) throw new Error(`${sourceLabel} bad-ring`);
    // ESRI returns rings as [[lng,lat], ...]
    const latLngRing: ParcelRing = ring.map((pt: any[]) => [Number(pt[1]), Number(pt[0])]);
    if (latLngRing.some(([la, ln]) => !Number.isFinite(la) || !Number.isFinite(ln)))
      throw new Error(`${sourceLabel} nan-ring`);
    return { polygon: latLngRing, source: sourceLabel, isFallback: false };
  },
  ['parcel-polygon-v1'],
  { revalidate: 2592000 }, // 30 days
);

async function queryEsriByPoint(
  lat: number,
  lng: number,
  opts: EsriQueryOpts,
): Promise<ParcelPolygonResult | null> {
  try {
    return await cachedEsriQuery(lat, lng, opts.baseUrl, opts.sourceLabel);
  } catch (err: any) {
    console.error(`[parcel] ${String(err?.message ?? err).slice(0, 160)}`);
    return null;
  }
}

// ---------------------------------------------------------------------------
// Per-county ArcGIS endpoints (best known). When a county isn't listed, we
// fall through to the statewide layer.
// ---------------------------------------------------------------------------

const COUNTY_ENDPOINTS: Record<string, EsriQueryOpts> = {
  'miami-dade': {
    // Verified Apr 2026: this is the live Miami-Dade hosted parcel layer.
    // The previous URL (MDC_Parcel/FeatureServer/0) returned 400 "Invalid URL".
    baseUrl: 'https://services.arcgis.com/8Pc9XBTAsYuxx9Ny/arcgis/rest/services/ParcelsView_gdb/FeatureServer/0',
    sourceLabel: 'Miami-Dade GIS parcel layer',
  },
  'broward': {
    baseUrl: 'https://services1.arcgis.com/rAZPyFQnu4iBOxQY/arcgis/rest/services/Parcels/FeatureServer/0',
    sourceLabel: 'Broward County GIS parcel layer',
  },
  'palm-beach': {
    baseUrl: 'https://services1.arcgis.com/QYfzdOpn8pmpxFjC/arcgis/rest/services/Parcels/FeatureServer/0',
    sourceLabel: 'Palm Beach County GIS parcel layer',
  },
  'monroe': {
    // Live public parcel map (verified Dec 2026). The previous ArcGIS Online
    // URL returned "Invalid URL", so Monroe outlines fell through to a box.
    baseUrl: 'https://mcgis4.monroecounty-fl.gov/public/rest/services/Parcels/MapServer/0',
    sourceLabel: 'Monroe County GIS parcel layer',
  },
  'orange': {
    baseUrl: 'https://services9.arcgis.com/ab4yjZCYn5BC1aWc/arcgis/rest/services/Parcels/FeatureServer/0',
    sourceLabel: 'Orange County GIS parcel layer',
  },
};

// Statewide fallback. The previous URL is dead (returns 400 Invalid URL); none
// of the obvious replacements (FDOR / FGDL / DEP) currently expose a public
// unauthenticated parcel REST endpoint that I could verify. Set to null until
// we identify a working statewide source — for now, addresses outside the
// per-county list fall through directly to the synthetic box.
// TODO: try the DOR FTP/zip layer mirrored to GeoPlatform, or a per-county
// ArcGIS hub for each of the 62 remaining FL counties.
const STATEWIDE_ENDPOINT: EsriQueryOpts | null = null;

// ---------------------------------------------------------------------------
// Fallback polygon — a small square around the point, in lat/lng.
// ~100ft on each side at Florida latitudes. Purely to give the vision model
// a "subject area" box when no real parcel polygon is retrievable.
// ---------------------------------------------------------------------------

function fallbackSquare(lat: number, lng: number, meters = 12): ParcelPolygonResult {
  // Rough degree-per-meter at Florida latitudes (~25–30°N).
  // 12m half-side ≈ 80ft total — fits inside a typical urban Miami residential
  // lot (50–75ft wide) without spilling into neighbors. The previous 18m
  // half-side ≈ 120ft frequently overlapped two adjacent parcels.
  const dLat = meters / 111_320;                       // ~1 deg lat ≈ 111.32 km
  const dLng = meters / (111_320 * Math.cos((lat * Math.PI) / 180));
  const polygon: ParcelRing = [
    [lat + dLat, lng - dLng],
    [lat + dLat, lng + dLng],
    [lat - dLat, lng + dLng],
    [lat - dLat, lng - dLng],
    [lat + dLat, lng - dLng],
  ];
  return {
    polygon,
    source: 'synthesized ~80ft box around geocoded point (no parcel layer available)',
    isFallback: true,
  };
}

// ---------------------------------------------------------------------------
// Public: fetchParcelPolygon
// ---------------------------------------------------------------------------

export async function fetchParcelPolygon(
  lat: number,
  lng: number,
  countyKey: string | null,
): Promise<ParcelPolygonResult> {
  // 1. Try the county-specific endpoint if we know one.
  if (countyKey) {
    const ep = COUNTY_ENDPOINTS[countyKey];
    if (ep) {
      const r = await queryEsriByPoint(lat, lng, ep);
      if (r) return r;
    }
  }

  // 2. Statewide (currently null — see comment above).
  if (STATEWIDE_ENDPOINT) {
    const s = await queryEsriByPoint(lat, lng, STATEWIDE_ENDPOINT);
    if (s) return s;
  }

  // 3. Fallback box — so the red outline still shows up on the sat image.
  return fallbackSquare(lat, lng);
}

// Centroid of a polygon ring, computed via the standard shoelace formula.
// This is the geographic center of the lot — for typical FL residential
// parcels (rectangular, house in the middle 60-70% of the lot), the centroid
// is within a few meters of the actual building. Used as the canonical
// "aim point" so Street View headings point at the house, not at a parcel-
// line geocode that lands in the front yard or on the curb.
export function polygonCentroid(ring: ParcelRing): { lat: number; lng: number } {
  if (!ring || ring.length === 0) return { lat: 0, lng: 0 };
  // Drop a duplicate closing point if present (GeoJSON style).
  const pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.slice(0, -1)
    : ring;
  const n = pts.length;
  if (n === 0) return { lat: 0, lng: 0 };
  if (n === 1) return { lat: pts[0][0], lng: pts[0][1] };

  // Shift to a local origin FIRST. The shoelace cross products use raw
  // coordinates, and a Florida parcel sits at lng -80, lat 26 while enclosing
  // about 1e-8 of coordinate area: the cross terms are ~2080 and the signal is
  // the difference between them, which float64 cannot hold. Measured on a
  // plain rectangular lot at 26.1N 80.1W, the untranslated formula returned a
  // "centroid" 31 m away and OUTSIDE the lot, while the identical shape at the
  // origin came out exact. Subtracting the first vertex keeps the magnitudes
  // near zero, where the cancellation has nothing left to destroy.
  const [lat0, lng0] = pts[0];

  let area = 0;
  let cLat = 0;
  let cLng = 0;
  for (let i = 0; i < n; i++) {
    const lat1 = pts[i][0] - lat0;
    const lng1 = pts[i][1] - lng0;
    const lat2 = pts[(i + 1) % n][0] - lat0;
    const lng2 = pts[(i + 1) % n][1] - lng0;
    const cross = lng1 * lat2 - lng2 * lat1;
    area += cross;
    cLat += (lat1 + lat2) * cross;
    cLng += (lng1 + lng2) * cross;
  }
  area /= 2;
  if (Math.abs(area) < 1e-12) {
    // Degenerate polygon (collinear points) — fall back to arithmetic mean.
    const sumLat = pts.reduce((s, p) => s + p[0], 0);
    const sumLng = pts.reduce((s, p) => s + p[1], 0);
    return { lat: sumLat / n, lng: sumLng / n };
  }
  // Back to absolute coordinates.
  return { lat: cLat / (6 * area) + lat0, lng: cLng / (6 * area) + lng0 };
}

// ---------------------------------------------------------------------------
// A point that is actually INSIDE the parcel.
//
// `polygonCentroid` above is a camera aim point and nothing more. For a
// concave lot - a U, an L, a flag lot, anything with a notch - the area
// centroid can sit outside the ring entirely, in land the owner does not own.
// That is fine for pointing a camera and wrong for deciding who governs the
// parcel, because the notch can belong to the next jurisdiction. Codex
// reproduced it against this exact function: a U-shaped ring whose centroid
// lands in the notch returns the NEIGHBOUR's city.
//
// So jurisdiction questions use `interiorPoint`, which returns a point proven
// inside the ring or null, and a caller that gets null must stay unresolved
// rather than fall back to a point it cannot vouch for.
// ---------------------------------------------------------------------------

/**
 * Even-odd ray cast. True when the point lies inside the ring.
 *
 * Points exactly on an edge are not guaranteed either way, which is why
 * `interiorPoint` aims for the middle of a span rather than near a boundary.
 */
export function pointInRing(point: { lat: number; lng: number }, ring: ParcelRing): boolean {
  if (!ring || ring.length < 3) return false;
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return false;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [latI, lngI] = ring[i];
    const [latJ, lngJ] = ring[j];
    if (latI > point.lat !== latJ > point.lat) {
      const x = ((lngJ - lngI) * (point.lat - latI)) / (latJ - latI) + lngI;
      if (point.lng < x) inside = !inside;
    }
  }
  return inside;
}

/** Every longitude where the horizontal line at `lat` crosses the ring. */
function crossingsAt(lat: number, ring: ParcelRing): number[] {
  const xs: number[] = [];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [latI, lngI] = ring[i];
    const [latJ, lngJ] = ring[j];
    if (latI > lat !== latJ > lat) {
      xs.push(((lngJ - lngI) * (lat - latI)) / (latJ - latI) + lngI);
    }
  }
  return xs.sort((a, b) => a - b);
}

/**
 * A point proven to lie inside `ring`, or null when none could be found.
 *
 * The centroid is tried first, because for the ordinary rectangular Florida
 * lot it is both inside and nicely central. When it is not inside - the
 * concave case - this walks the horizontal line through the centroid, pairs
 * the crossings (even-odd), and takes the middle of the WIDEST interior span,
 * so the result sits as far from a boundary as that line allows. A second
 * attempt at the bounding box's mid-latitude covers rings whose centroid line
 * misses the shape.
 *
 * Returns null rather than a guess for a degenerate ring (fewer than three
 * points, a non-finite coordinate, or zero enclosed width).
 */
export function interiorPoint(ring: ParcelRing): { lat: number; lng: number } | null {
  if (!ring || ring.length < 3) return null;
  if (ring.some(([la, ln]) => !Number.isFinite(la) || !Number.isFinite(ln))) return null;

  const centroid = polygonCentroid(ring);
  if (Number.isFinite(centroid.lat) && Number.isFinite(centroid.lng)
      && pointInRing(centroid, ring)) {
    return centroid;
  }

  const lats = ring.map(([la]) => la);
  const candidateLats = [centroid.lat, (Math.min(...lats) + Math.max(...lats)) / 2];

  for (const lat of candidateLats) {
    if (!Number.isFinite(lat)) continue;
    const xs = crossingsAt(lat, ring);
    let best: { lng: number; width: number } | null = null;
    // Even-odd: the span between crossing 0-1, 2-3, ... is inside the ring.
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const width = xs[k + 1] - xs[k];
      if (width > 0 && (!best || width > best.width)) {
        best = { lng: (xs[k] + xs[k + 1]) / 2, width };
      }
    }
    if (best) {
      const p = { lat, lng: best.lng };
      if (pointInRing(p, ring)) return p;
    }
  }

  return null;
}
