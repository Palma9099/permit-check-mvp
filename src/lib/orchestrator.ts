// Statewide orchestrator - replaces the old Miami-Dade-only runDiagnostic.
//
// Pipeline:
//   1. Geocode the address → lat/lng + county key.
//   2. Dispatch to the right county adapter (Tier A scraping or Tier B links-only).
//   3. Fetch parcel polygon (county-specific → statewide → synthetic fallback).
//   4. Build Google Static Maps satellite URLs with the parcel drawn in red.
//   5. Build Google Street View static URLs at multiple headings.
//   6. Run vision comparison (polygon-aware prompt).
//   7. Assemble the DiagnosticReport the UI expects.

import { browserMapsKey } from './images/keys';
import { computeReadiness } from './readiness';
import { createRecordToken } from './record-token';
import { mapillarySidesForReport } from './images/mapillary';
import { fetchMiamiDadeExtras } from './counties/miami-dade-extras';
import { openLiens } from './lien-search';
import type { LienLine } from './lien-types';
import type {
  DiagnosticReport,
  Flag,
  ExtraFeature,
  Permit,
  CodeCase,
  ThenVsNow,
  ChecklistItem,
  UserUploadedThen,
} from './types';
import { geocode, reverseCounty, type GeocodeResult } from './geocode';
import { addressesMatch } from './address-match';
import { municipalityFinding } from './lien-providers/municipality';
import { parcelByFolio } from './counties/statewide-cadastral';
import { monroeParcelByRechar } from './counties/monroe-parcels';
import { compactFolio, folioAtPoint, lotCenterByFolio, paByFolio } from './miami-dade-raw';
import { getCountyAdapter, toCountyInfo } from './counties';
import { bestPropertyAppraiserLink } from './counties/pa-links';
import { fetchMunicipalPermits } from './counties/municipal-permits';
import { FL_COUNTY_DIRECTORY } from './counties/portals';
import { fetchParcelPolygon, polygonCentroid, interiorPoint } from './parcel';
import {
  buildSubjectSatelliteUrl,
  buildContextSatelliteUrl,
} from './images/google-satellite';
import { buildStreetViewEngine } from './images/streetview';
import { fetchHistoricalAerials } from './images/historical-aerial';
import { fetchCountyAerials, spreadFrames } from './images/county-aerials';
import { compareCountyAerials } from './aerial-series';
import { compareImagery } from './vision-compare';
import { assessInsurance } from './risk/insurance';
import { assessRecert } from './risk/milestone';
import { assessFlood } from './flood';
import { buildNegotiationPack } from './resolution';
import { recordToLedger } from './ledger';
import { aiCacheKey, getSavedAnswer, saveAnswer } from './ai-cache';
import type { VisualComparison } from './types';

// ---------------------------------------------------------------------------
// Flag / confidence / next-steps / checklist builders - shared across
// counties (the logic doesn't depend on which county the data came from).
// ---------------------------------------------------------------------------

function yearBuckets(features: ExtraFeature[]): Record<number, ExtraFeature[]> {
  const map: Record<number, ExtraFeature[]> = {};
  for (const f of features) {
    const y = f.actualYearBuilt ?? 0;
    if (!map[y]) map[y] = [];
    map[y].push(f);
  }
  return map;
}

// Exported for tests: the null-count behaviour below is a published claim.
export function buildFlags(
  permits: Permit[],
  neighborTotal: number | null,
  buckets: Record<number, ExtraFeature[]>,
  codeEnf: { open: CodeCase[]; closedPast5: CodeCase[] },
  homesteadStatusText: string,
  yearBuilt: number | null,
  countyName: string,
): { strong: Flag[]; medium: Flag[]; weak: Flag[] } {
  const strong: Flag[] = [];
  const medium: Flag[] = [];
  const weak: Flag[] = [];
  // Miami-Dade's public permit data is complete only from 2020 (plus the GIS
  // list of open and expired permits). Before that, a missing permit is
  // unknown, not evidence, so older years are worded and weighted as such.
  const md = /miami-dade/i.test(countyName);
  const knownFrom = md ? 2020 : null;

  if (yearBuilt) {
    const postBuildYears = Object.keys(buckets)
      .map(Number)
      .filter((y) => y > (yearBuilt as number))
      .sort((a, b) => a - b);
    for (const y of postBuildYears) {
      const items = buckets[y];
      const itemList = items
        .map((f) => `${f.description}${f.units ? ` (${f.units} units)` : ''}`)
        .join('; ');
      const matching = permits.filter((p) => {
        if (!p.issueDate) return false;
        const py = Number(p.issueDate.slice(0, 4));
        return Math.abs(py - y) <= 2;
      });
      // A later permit for the same kind of work (a 2026 fence permit after a
      // 2013 fence extra-feature) is a match, not a gap.
      const laterSameWork = items.every((f) => {
        const kind = /fence/i.test(f.description) ? /fence/i
          : /pool/i.test(f.description) ? /pool/i
          : /roof/i.test(f.description) ? /roof/i
          : null;
        if (!kind) return false;
        return permits.some((p) => kind.test(`${p.appType ?? ''} ${p.scope ?? ''}`));
      });
      // Before the online records start, a missing permit proves nothing.
      if (matching.length === 0 && knownFrom && y + 2 < knownFrom) continue;
      if (matching.length === 0 && laterSameWork) continue;
      if (matching.length === 0) {
        // Reduce false positives: a single dated feature with no permit is only
        // MEDIUM confidence - it can reflect a paper/microfilm permit that was
        // never digitized, a permit filed under another folio, or an item that
        // didn't require a permit at all. Reserve STRONG for years where TWO or
        // more improvements are dated together with no permit (harder to explain
        // away). Always attach the caveat so the reader doesn't over-read it.
        const sev: Flag['severity'] = items.length >= 2 ? 'strong' : 'medium';
        const flag: Flag = {
          severity: sev,
          title: `${y} addition${items.length >= 2 ? 's' : ''} with no matching permit on file`,
          detail: `The Property Appraiser's extra-features record dates the following to ${y}, ${y - yearBuilt} year(s) after the original ${yearBuilt} construction: ${itemList}. No permits issued in ${y - 2}-${y + 2} appear in the ${countyName} public permit database for this parcel. This is not proof of a violation: the permit may exist on paper/microfilm and never have been digitized, may be filed under a different folio, or the item may not have required a permit. Confirm with a certified records pull before treating it as unpermitted.`,
        };
        (sev === 'strong' ? strong : medium).push(flag);
      }
    }
  }

  // The `!== null` is intent, not protection: `null >= 5` is already false. It
  // is here so that changing this comparison later cannot quietly start reading
  // an unavailable count as a low one.
  if (permits.length === 0 && neighborTotal !== null && neighborTotal >= 5) {
    strong.push({
      severity: 'strong',
      title: md ? 'No permits since 2020, neighbors have many' : 'Zero permits on file - neighbors have many',
      detail: md
        ? `The county's online permit records (complete from 2020) and its list of open and expired permits show nothing for this parcel, while parcels on the same block show ${neighborTotal} permits in the same records. Possible reasons: work done without permits, permits filed under another folio, or all work done before 2020. Order the certified permit history to see older permits.`
        : `This parcel has no records in the county's digital permit archive. Adjacent parcels on the same block show ${neighborTotal} permits combined. Most likely explanations: work was unpermitted, records never migrated from paper/microfilm into the current portal, or records filed under a different folio. Certified records pull required.`,
    });
  }

  // In Miami-Dade the online records only reach back to 2020, so this cannot
  // say whether older replacements were permitted.
  if (!md && permits.length === 0 && yearBuilt && new Date().getFullYear() - yearBuilt >= 15) {
    medium.push({
      severity: 'medium',
      title: 'Long-cycle systems never permitted despite age',
      detail: `House is ${new Date().getFullYear() - yearBuilt} years old with no re-roof, A/C swap, water-heater swap, or window-replacement permit on file. A/C and water heaters typically reach end-of-life well before this; if they were replaced, they were replaced without permits.`,
    });
  }

  if (/\$0 for:/.test(homesteadStatusText)) {
    medium.push({
      severity: 'medium',
      title: 'Non-homestead profile correlates with unpermitted repairs',
      detail: `${homesteadStatusText} Absentee-owner properties tend to show a higher rate of unpermitted repairs in county code-enforcement statistics. This increases the prior probability that the flags above reflect real gaps.`,
    });
  }

  for (const c of codeEnf.closedPast5) {
    weak.push({
      severity: 'weak',
      title: `Closed code case ${c.caseNumber} - ${c.problemDescription || 'detail unspecified'}`,
      detail: `Opened ${c.caseDate ?? 'unknown date'}; status ${c.status || 'Closed'}; last action ${c.lastAction || 'not noted'}; lien ${c.lien || 'none'}. Not a construction case if the problem description is cosmetic; useful as evidence that an inspector has been to the address without writing up anything else.`,
    });
  }
  for (const c of codeEnf.open) {
    medium.push({
      severity: 'medium',
      title: `OPEN code case ${c.caseNumber}`,
      detail: `Opened ${c.caseDate ?? 'unknown'}. Problem: ${c.problemDescription || 'not specified'}. Status: ${c.status || 'open'}. Last action: ${c.lastAction || 'none'}. This is an active county case - resolve before closing.`,
    });
  }

  const ownerPulled = permits.filter((p) => /^owner$/i.test((p.contractor ?? '').trim()));
  if (ownerPulled.length > 0) {
    weak.push({
      severity: 'weak',
      title: 'Owner-builder / self-permitted work',
      detail: `${ownerPulled.length} permit(s) list the contractor as OWNER (${ownerPulled.map((p) => p.permitNumber).filter(Boolean).join(', ')}). That is an owner-pulled permit, not a licensed contractor job. Ask for the inspection record and who did the work.`,
    });
  }

  for (const p of permits) {
    if (!/legaliz/i.test(`${p.appType ?? ''} ${p.scope ?? ''}`)) continue;
    const open = codeEnf.open[0];
    weak.push({
      severity: 'weak',
      title: `Legalization permit ${p.permitNumber ?? ''}`.trim(),
      detail: open
        ? `Permit ${p.permitNumber} is a legalization permit and may address open case ${open.caseNumber}. Confirm with the county that the case is closed by this permit.`
        : `Permit ${p.permitNumber} is a legalization permit. Confirm the work it covers was inspected and closed.`,
    });
  }

  return { strong, medium, weak };
}

// Exported for tests: the null-count behaviour below is a published claim.
export function buildConfidence(
  permitCount: number,
  codeEnfCount: number,
  adapterFound: boolean,
  neighborCount: number | null,
  countyTier: 'A' | 'B',
  countyName: string,
  opts: { permitsChecked?: boolean; codeChecked?: boolean } = {},
): DiagnosticReport['confidenceAssessment'] {
  const dataGrade = countyTier === 'A' && adapterFound ? 'high' : 'low';
  const tierBNote = countyTier === 'B';
  const permitsChecked = opts.permitsChecked ?? countyTier === 'A';
  const codeChecked = opts.codeChecked ?? false;
  return [
    {
      topic: 'Property basics (owner, address, year built, size)',
      grade: dataGrade,
      note: tierBNote
        ? `${countyName} is on the links-only tier - we did not retrieve property appraiser data directly. Use the portal link to verify.`
        : adapterFound
          ? 'Pulled live from the county Property Appraiser endpoint.'
          : 'Property Appraiser endpoint did not resolve this address. Results limited.',
    },
    {
      topic: 'Permit record',
      grade: permitsChecked ? dataGrade : 'low',
      note: !permitsChecked
        ? `Permit records were not checked for ${countyName} on this run. Use the Building Dept portal link to verify.`
        : permitCount === 0
          ? 'Zero permits retrieved from the county permit dataset. High confidence that nothing is in the digital system; does NOT rule out paper archives.'
          : `${permitCount} permits retrieved from the live county endpoint.`,
    },
    {
      topic: 'Code enforcement',
      grade: codeChecked ? 'high' : 'low',
      note: !codeChecked
        ? `Code-enforcement records were not checked for ${countyName} on this run.`
        : codeEnfCount === 0
          ? 'No cases found in the available code-compliance endpoints.'
          : `${codeEnfCount} case(s) retrieved across code-compliance endpoints.`,
    },
    {
      topic: 'Unpermitted-work inference',
      grade: 'medium',
      note:
        'Inference compares extra-features actual-year-built to permit issue-date, plus AI visual comparison of satellite + Street View against the permit log. Certified records pull by address will upgrade to high or rule out entirely.',
    },
    {
      topic: 'Neighbor comparison',
      grade: neighborCount !== null && neighborCount > 0 ? 'high' : 'low',
      note:
        neighborCount === null
          ? 'The neighbor-permit lookup did not return a usable answer for this run, so this establishes neither activity nor its absence on the block. Re-run, or check the county permit portal directly.'
          : neighborCount > 0
            ? `${neighborCount} permits found on parcels in the same block.`
            : tierBNote
              ? 'Not retrieved for this county tier.'
              : 'No neighbor permits found - unusual for a populated block. May indicate a rural or platted-but-undeveloped area.',
    },
    {
      topic: 'Site walk / visual verification',
      grade: 'not_observed',
      note: 'This report is records-level only. Walking the property will upgrade or downgrade the flags above.',
    },
  ];
}

function buildNextSteps(
  permits: Permit[],
  flags: { strong: Flag[]; medium: Flag[]; weak: Flag[] },
  countyName: string,
  tier: 'A' | 'B',
  portalLinks: { propertyAppraiser: string | null; buildingDept: string | null },
): string[] {
  const s: string[] = [];
  if (tier === 'B') {
    s.push(
      `Confirm the property directly on the ${countyName} Property Appraiser portal${portalLinks.propertyAppraiser ? ` (${portalLinks.propertyAppraiser})` : ''}. That will give you owner, year built, extra features, and the full permit history as that county records it.`,
    );
    s.push(
      'If the AI visual comparison above surfaced any flags, take screenshots and cross-reference against what the Property Appraiser and Building Dept portals show for this address.',
    );
  } else if (permits.length === 0) {
    s.push(
      `Pull a certified records package from the ${countyName} Building Department by ADDRESS (not just folio). This is the single most important step - paper archives sometimes hide permits the online portal missed.`,
    );
  } else if (flags.strong.length > 0) {
    s.push(
      'Ask the listing agent for permit paperwork (original construction permit, invoices, inspection approvals). A single document can close the biggest flag fast.',
    );
  }
  if (flags.strong.length > 0) {
    s.push(
      'If work is confirmed unpermitted, have the seller run after-the-fact permits (permit rescue) before closing. Budget roughly 3x the original scope cost to legalize.',
    );
  } else if (s.length < 2) {
    s.push(
      'Walk the property - look at the roof, the rear yard, the windows, and any fence. Anything visibly newer than the house is worth a question.',
    );
  }
  s.push(
    "Price anything you can't close into your offer, and get a written disclosure naming each specific item.",
  );
  return s.slice(0, 3);
}

function buildVisualChecklist(
  yearBuilt: number | null,
  permits: Permit[],
  features: ExtraFeature[],
): ChecklistItem[] {
  const list: ChecklistItem[] = [];
  const currentYear = new Date().getFullYear();

  const scopeText = (p: Permit) => [p.appType ?? '', p.scope ?? ''].join(' ').toUpperCase();
  const anyPermitMatches = (re: RegExp) => permits.some((p) => re.test(scopeText(p)));

  const hasReroof = anyPermitMatches(/\bREROOF|ROOF\b/);
  const hasFence = anyPermitMatches(/FENCE/);
  const hasPatio = anyPermitMatches(/PATIO|SLAB/);
  const hasShed = anyPermitMatches(/SHED|DETACH|ACCESSOR/);
  const hasWindows = anyPermitMatches(/WINDOW|DOOR|IMPACT/);
  const hasAC = anyPermitMatches(/MECHANICAL|A\/?C|HVAC|CONDENS/);
  const hasPool = anyPermitMatches(/POOL/);
  const hasAddition = anyPermitMatches(/ADDITION|ENCLOSE|ENCLOSURE|CONVERSION/);

  const roofAge = yearBuilt ? currentYear - yearBuilt : null;
  list.push({
    item: 'Roof',
    whatPermitRecordSays: hasReroof
      ? 'A re-roof permit is on file. Note the issue year and compare.'
      : yearBuilt
        ? `No re-roof permit on file. House is ${roofAge} years old, so if the roof dates to ${yearBuilt} it is well past the 15-25 year shingle / 25-40 year tile service life typical in Florida.`
        : 'No re-roof permit on file and year-built is unknown.',
    whatToLookFor:
      'On the satellite image (inside the red outline), compare the roof tone and pattern to the neighbors. Bright, uniform, clean lines = newer; streaky, algae-stained, patched = original. On Street View, scrub the timeline - a sudden roof-color change between two years is a dated reroof.',
    ifMismatchMeans:
      'A visibly newer roof with no re-roof permit on file is a likely unpermitted re-roof. Florida counties require a permit for anything beyond spot repair; no permit means no wind-mitigation certificate and potential insurance issues for the buyer.',
  });

  const fenceFeature = features.find((f) => /FENCE/i.test(f.description));
  if (fenceFeature && !hasFence) {
    list.push({
      item: 'Fence',
      whatPermitRecordSays: `Property Appraiser records a ${fenceFeature.description}${fenceFeature.actualYearBuilt ? ` dated to ${fenceFeature.actualYearBuilt}` : ''}. No fence permit on file.`,
      whatToLookFor:
        'On Street View and in the satellite view, confirm the fence exists along the property line. Note height and material (wood, chain-link, PVC, CBS wall).',
      ifMismatchMeans:
        'A 6ft+ fence in most Florida jurisdictions requires a permit. If visible, this is a likely unpermitted fence - typically minor to resolve after-the-fact.',
    });
  }

  const patioFeature = features.find((f) => /PATIO|SLAB|PORCH/i.test(f.description));
  if (patioFeature && !hasPatio) {
    list.push({
      item: 'Patio / concrete slab',
      whatPermitRecordSays: `Property Appraiser records a ${patioFeature.description} (${patioFeature.units ?? '?'} sq ft)${patioFeature.actualYearBuilt ? ` dated to ${patioFeature.actualYearBuilt}` : ''}. No patio / slab permit on file.`,
      whatToLookFor:
        'Inside the red polygon on the satellite image, look at the rear yard - concrete slabs show as bright rectangles against grass. Note size and whether a roof cover sits on top (screen enclosure, tile cover, flat roof).',
      ifMismatchMeans:
        'An unpermitted slab is usually fine structurally; an unpermitted COVERED patio (roof over slab) is a real flag because it needs wind-load engineering in HVHZ.',
    });
  }

  const shedFeature = features.find((f) => /SHED|UTILITY BLDG|DETACH|GAZEBO|CABANA/i.test(f.description));
  if (shedFeature && !hasShed) {
    list.push({
      item: 'Shed / detached structure',
      whatPermitRecordSays: `Property Appraiser records a ${shedFeature.description}${shedFeature.actualYearBuilt ? ` dated to ${shedFeature.actualYearBuilt}` : ''}. No shed / detached-structure permit on file.`,
      whatToLookFor:
        'Inside the red polygon, look for freestanding structures in the side or rear yard. Anything over ~100 sq ft in most Florida jurisdictions needs a permit.',
      ifMismatchMeans:
        'Unpermitted sheds over 100 sq ft are a common permit-rescue item; straightforward but costs money.',
    });
  }

  const poolFeature = features.find((f) => /POOL|SPA/i.test(f.description));
  if (poolFeature && !hasPool) {
    list.push({
      item: 'Pool / spa',
      whatPermitRecordSays: `Property Appraiser records a ${poolFeature.description}${poolFeature.actualYearBuilt ? ` dated to ${poolFeature.actualYearBuilt}` : ''}. No pool permit on file.`,
      whatToLookFor:
        'Inside the red polygon, the pool should be visible as a bright blue rectangle / kidney shape. Note whether it has a screen enclosure (visible as a gray mesh overlay). Pools OUTSIDE the polygon are neighbors\' and are not your concern.',
      ifMismatchMeans:
        'An unpermitted pool added after the house was built is a serious flag - pools require structural, electrical, and barrier permits. Legalizing after-the-fact is expensive.',
    });
  }

  if (roofAge && roofAge >= 20 && !hasWindows) {
    list.push({
      item: 'Windows / doors',
      whatPermitRecordSays:
        'No window or door replacement permit on file. Impact windows have been the Florida standard since post-Andrew; absence of any permit on a 20+ year old house suggests either originals or unpermitted replacement.',
      whatToLookFor:
        'On Street View, compare window frames to the vintage of the house - new impact windows have thicker aluminum or vinyl frames and often a visible NOA sticker. Compare door hardware and door color across timeline.',
      ifMismatchMeans:
        'Unpermitted window replacement is extremely common in Florida and a real flag for buyer insurance. No NOA approval paperwork means no wind-mitigation credit.',
    });
  }

  if (roofAge && roofAge >= 15 && !hasAC) {
    list.push({
      item: 'HVAC (A/C condenser + air handler)',
      whatPermitRecordSays:
        'No mechanical / A/C permit on file. Average condenser lifespan in Florida is 10-15 years.',
      whatToLookFor:
        'On Street View, look at the side of the house for the outdoor condenser unit. Shiny coil fins and visible model-year sticker = newer; rusted, weathered = original.',
      ifMismatchMeans:
        'A/C swaps without permits are widespread. Minor to fix after-the-fact but must be disclosed to the buyer and insurer.',
    });
  }

  if (!hasAddition) {
    list.push({
      item: 'Additions / enclosures',
      whatPermitRecordSays: 'No addition, enclosure, or conversion permit on file.',
      whatToLookFor:
        'On the satellite image (inside the red polygon only), trace the house footprint and compare to neighbors. Look for: a visible joint where old roof meets new roof; a rectangular extension off the original footprint; a garage door that has been infilled.',
      ifMismatchMeans:
        'A visible addition / enclosed garage / rear extension with no permit is the most expensive unpermitted work to resolve - often requires full engineering and 3x original cost to legalize.',
    });
  }

  return list;
}

function sentenceize(parts: string[]): string {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return parts.slice(0, -1).join(', ') + ', and ' + parts[parts.length - 1];
}

function summarizeBuckets(buckets: Record<number, ExtraFeature[]>, yearBuilt: number | null): string[] {
  const out: string[] = [];
  if (!yearBuilt) return out;
  const postBuildYears = Object.keys(buckets)
    .map(Number)
    .filter((y) => y > yearBuilt)
    .sort();
  for (const y of postBuildYears) {
    const items = buckets[y].map((f) => f.description.toLowerCase());
    out.push(`${y} additions on file (${sentenceize(items)})`);
  }
  return out;
}

async function resolveFolioSearch(folioInput: string): Promise<GeocodeResult | null> {
  const blank = {
    countyDisplay: null,
    source: 'census' as const,
    partialMatch: false,
    locationType: null,
    inputZip: null,
    inputCity: null,
    matchedZip: null,
    matchedCity: null,
    confidence: 'high' as const,
    confidenceReason: null,
  };

  const monroe = await monroeParcelByRechar(folioInput).catch(() => null);
  if (monroe?.lat != null && monroe.lng != null) {
    return {
      ...blank,
      lat: monroe.lat,
      lng: monroe.lng,
      formattedAddress: [monroe.location, monroe.keyName].filter(Boolean).join(', ') || `Parcel ${monroe.rechar}`,
      county: 'monroe',
    };
  }

  const digits = folioInput.replace(/\D+/g, '');
  if (digits.length === 13) {
    const folio = compactFolio(digits);
    const [pa, center] = await Promise.all([
      paByFolio(folio).catch(() => null),
      lotCenterByFolio(folio).catch(() => null),
    ]);
    if (pa && center) {
      const site = pa?.SiteAddress?.[0]?.Address ?? `Folio ${folio}`;
      return {
        ...blank,
        lat: center.lat,
        lng: center.lng,
        formattedAddress: String(site),
        county: 'miami-dade',
      };
    }
  }

  const fr = await parcelByFolio(folioInput);
  if (!fr) return null;
  return {
    ...blank,
    lat: fr.lat,
    lng: fr.lng,
    formattedAddress: fr.parcel.siteAddress ?? `Folio ${folioInput}`,
    county: fr.parcel.countyKey,
  };
}

// ---------------------------------------------------------------------------
// Main entry
// ---------------------------------------------------------------------------

export async function runDiagnostic(input: {
  address?: string;
  folio?: string;
  userThenPhoto?: UserUploadedThen | null;
}): Promise<DiagnosticReport> {
  const rawAddress = (input.address ?? '').trim();
  if (!rawAddress && !input.folio) {
    throw new Error('Provide an address.');
  }

  // 1. Resolve a point. A folio-only search goes straight to the FL DOR roll by
  //    parcel id - geocoding a bare folio string just lands on the state
  //    centroid (Polk County), which used to make the folio field look broken.
  //    Address searches geocode as usual.
  const folioInput = (input.folio ?? '').trim();
  let geo: GeocodeResult;
  if (!rawAddress && folioInput) {
    const resolved = await resolveFolioSearch(folioInput);
    if (!resolved) {
      throw new Error(
        `Could not locate folio "${folioInput}". Check the number, or search by street address instead.`,
      );
    }
    geo = resolved;
  } else {
    const g = await geocode(rawAddress);
    if (!g) {
      throw new Error(
        `Could not geocode "${rawAddress}". Confirm the address spelling and that it is in Florida.`,
      );
    }
    geo = g;
  }
  // If no county came back (Census fallback), reverse-lookup via FCC.
  let countyKey = geo.county;
  if (!countyKey) {
    countyKey = await reverseCounty(geo.lat, geo.lng);
  }
  const countyInfo = toCountyInfo(countyKey);

  // 2. County adapter.
  const adapter = getCountyAdapter(countyKey);
  const adapterResult = adapter
    ? await adapter.run({
        address: geo.formattedAddress || rawAddress,
        zip: geo.matchedZip ?? geo.inputZip,
        lat: geo.lat,
        lng: geo.lng,
        typedAddress: rawAddress || null,
      })
    : (await import('./counties/types')).emptyResult(
        [],
        [
          `No county adapter available for "${countyInfo.name}". Imagery-only diagnostic.`,
        ],
      );

  const typedForMatch = rawAddress || '';
  if (typedForMatch && /^\s*\d/.test(typedForMatch) && adapterResult.propertyBasics.siteAddress) {
    if (!addressesMatch(typedForMatch, adapterResult.propertyBasics.siteAddress)) {
      throw new Error(
        `We couldn't confirm this property. The closest record is "${adapterResult.propertyBasics.siteAddress}", which is not "${typedForMatch}".`,
      );
    }
  }
  if (
    typedForMatch &&
    adapterResult.notes.some((n) => /couldn't confirm this property|could not confirm a Monroe/i.test(n))
  ) {
    throw new Error(
      `We couldn't confirm this property. Double-check the street address, or enter the county folio number directly.`,
    );
  }

  // 2b. Municipal permit layer. For counties without a countywide permit feed
  //     (Broward, Palm Beach), pull real permits + code cases from any city that
  //     publishes them as queryable ArcGIS data (e.g. Fort Lauderdale). Merges
  //     into the adapter result so the report shows live records instead of just
  //     portal links. No-op for counties/cities without open permit data.
  let municipalPermitsQueried = false;
  // Did we search the governing CITY's own code records, and whose? Permits
  // from a city are not code cases; only a city source that covers code counts.
  let cityCodeChecked = false;
  let cityCodeSource: string | null = null;
  try {
    const municipal = await fetchMunicipalPermits({ countyKey, lat: geo.lat, lng: geo.lng });
    if (municipal.found) {
      municipalPermitsQueried = true;
      if (municipal.permits.length) adapterResult.permits = municipal.permits;
      if (municipal.codeCasesOpen.length || municipal.codeCasesClosedPast5.length) {
        adapterResult.codeCasesOpen = municipal.codeCasesOpen;
        adapterResult.codeCasesClosedPast5 = municipal.codeCasesClosedPast5;
      }
      // Both flags, not just the first. `codeCasesSupported` says the city
      // publishes code cases; `codeCasesRead` says its layer answered on THIS
      // run. A permit layer that answered cannot certify a code layer that
      // did not: that path turned a 503 into a green "None open".
      if (municipal.codeCasesSupported && municipal.codeCasesRead) {
        cityCodeChecked = true;
        cityCodeSource = municipal.cityName;
      }
      adapterResult.sourcesTried = [...adapterResult.sourcesTried, ...municipal.sources];
      adapterResult.notes = [...adapterResult.notes, ...municipal.notes];
    }
  } catch (err: any) {
    console.error('[orchestrator] municipal permits failed:', String(err?.message ?? err).slice(0, 160));
  }

  // 2c. Upgrade the county's Property Appraiser link to the deepest one we can:
  //     a direct parcel-record deep link when the adapter built one, else the
  //     county's property-SEARCH page, else the directory homepage. This makes
  //     the "Property Appraiser" button drop the user straight into the county's
  //     property lookup even for counties we don't pull live data for.
  countyInfo.portals.propertyAppraiser = bestPropertyAppraiserLink(
    countyKey,
    adapterResult.propertyBasics.paRecordUrl,
    countyInfo.portals.propertyAppraiser,
  );

  // 3. Parcel polygon.
  // The confirmed lot wins over the geocoder's point. If the point sits on a
  // different lot (the geocoder moved the house number, or landed on a
  // neighbour), move it to the confirmed lot so the outline, aerials and
  // Street View all show the same house as the records.
  if (countyKey === 'miami-dade' && adapterResult.propertyBasics.folio) {
    const atPoint = await folioAtPoint(geo.lat, geo.lng).catch(() => null);
    if (atPoint && atPoint !== compactFolio(adapterResult.propertyBasics.folio)) {
      const c = await lotCenterByFolio(adapterResult.propertyBasics.folio).catch(() => null);
      if (c) geo = { ...geo, lat: c.lat, lng: c.lng };
    }
  }
  const polygon = await fetchParcelPolygon(geo.lat, geo.lng, countyKey);

  // Same folio must crop the same aerials. The geocoded point moves with the
  // input string; the parcel interior does not.
  if (polygon.polygon && !polygon.isFallback) {
    const inside = interiorPoint(polygon.polygon);
    if (inside) geo = { ...geo, lat: inside.lat, lng: inside.lng };
  }

  // 3b. Aim point - the canonical "where the camera should look" coord.
  //     Polygon centroid is much closer to the actual building than the
  //     parcel-line geocode for typical FL residential lots (rectangular,
  //     house in the middle 60-70%). Falls back to the geocode when no
  //     polygon is available (synthetic-fallback case).
  const aim = polygon.polygon && !polygon.isFallback
    ? polygonCentroid(polygon.polygon)
    : { lat: geo.lat, lng: geo.lng };

  // 3c. Which municipality governs this parcel.
  //
  //      Only Miami-Dade's Property Appraiser record carries one. Every other
  //      county adapter returns null - correctly, because the statewide
  //      cadastral roll has no municipality field - so without this the report
  //      never learned the city. That is not a cosmetic gap: `cityGoverns` is
  //      false without a name, so a City of Tampa address was told "we could
  //      not establish which authority enforces code" while the deep scan can
  //      read Tampa's own code records on request.
  //
  //      The same lookup is already wired into the deep-scan enqueue and into
  //      the lien provider (`fl-records.ts`). The code axis was the one path
  //      that still had no way to learn the city.
  //
  //      Resolved from Census incorporated-place boundaries at a PARCEL point,
  //      never from the postal city in the typed address: mail addressed to
  //      "Miami, FL" is usually not in the City of Miami.
  //
  //      NOT `aim`. Codex R1 P2-1: `aim` is a camera point, and the area
  //      centroid of a concave lot - a U, an L, a flag lot - can sit outside
  //      the ring entirely, in the notch, which may belong to the NEXT
  //      jurisdiction. Reproduced against the real `polygonCentroid`: a
  //      U-shaped ring returns the neighbour's city. Staying amber does not
  //      make a wrong authority attribution acceptable.
  //
  //      So: with a real parcel polygon, use a point PROVEN inside it, and
  //      when no such point can be found, resolve nothing rather than fall
  //      back to a point we cannot vouch for. With no parcel polygon at all
  //      (`isFallback`, e.g. every Hillsborough address - the synthetic box is
  //      not parcel evidence) the geocoded address point is the only thing
  //      available; that is an inference and cannot guarantee the lot's
  //      jurisdiction, which is why it is never dressed up as parcel-verified.
  //
  //      `municipalityFinding` holds the precedence and failure rules, and
  //      is tested against them directly.
  const jurisdictionPoint = polygon.polygon && !polygon.isFallback
    ? interiorPoint(polygon.polygon)
    : { lat: geo.lat, lng: geo.lng };

  //      The finding is tri-state on purpose: a boundary source that answers
  //      "inside no incorporated place" has ESTABLISHED that the county
  //      governs, and that is not the same as nobody answering. Collapsing
  //      both to a null municipality told unincorporated readers we could not
  //      establish their authority when we could.
  const municipalityResult = await municipalityFinding(
    adapterResult.propertyBasics.municipality,
    jurisdictionPoint,
  );
  const municipality =
    municipalityResult.kind === 'named' ? municipalityResult.municipality : null;
  const unincorporatedConfirmed = municipalityResult.kind === 'unincorporated';

  // 4. Google Static Maps URLs with polygon overlay.
  const closeSatUrl = buildSubjectSatelliteUrl(geo.lat, geo.lng, polygon.polygon);
  const contextSatUrl = buildContextSatelliteUrl(geo.lat, geo.lng, polygon.polygon);

  // 5. Street View (unified engine) + historical NAIP, in parallel.
  //    The Street View engine returns BOTH the current frames and the
  //    historical THEN/NOW pairs from one Google pano-list call, all
  //    rendered with bearing-to-aim so the camera points at the building
  //    rather than at the parcel-line geocode.
  const [svEngine, historicalAerials, floodResult, countyExtras, mapillary, liens] = await Promise.all([
    buildStreetViewEngine({
      searchLat: geo.lat,
      searchLng: geo.lng,
      aimLat: aim.lat,
      aimLng: aim.lng,
      // Pass the parcel polygon so the engine can compute headings
      // perpendicular to the road-facing edge instead of just bearing-to-
      // centroid. The building usually sits close to one edge of the lot
      // with the front yard between it and the road; perpendicular-to-edge
      // points the camera at the building, not into the empty yard.
      aimPolygon: polygon.polygon && !polygon.isFallback ? polygon.polygon : null,
    }),
    // Miami-Dade publishes a 3-inch aerial for nearly every year; elsewhere (or
    // if the county server is down) fall back to the 2 to 3 ft NAIP photos.
    (countyKey === 'miami-dade'
      ? fetchCountyAerials(geo.lat, geo.lng, polygon.polygon).then((r) =>
          r.allFrames.length >= 2 ? r : fetchHistoricalAerials(geo.lat, geo.lng, polygon.polygon),
        )
      : fetchHistoricalAerials(geo.lat, geo.lng, polygon.polygon)),
    // Flood (FEMA NFHL) only needs the point, so run it in parallel with imagery
    // rather than adding its latency to the end of the pipeline.
    assessFlood(geo.lat, geo.lng),
    // Miami-Dade only: tax reset, permit health, evacuation zone, sewer/septic.
    // Never throws; a slow county server just leaves this section out.
    countyKey === 'miami-dade' && adapterResult.propertyBasics.folio
      ? fetchMiamiDadeExtras({
          folio: adapterResult.propertyBasics.folio,
          lat: geo.lat,
          lng: geo.lng,
          permits: adapterResult.permits,
        }).catch(() => null)
      : Promise.resolve(null),
    // Older street-level photos with matching angle. Google no longer lists
    // Street View history, so Mapillary is the source. Never throws.
    mapillarySidesForReport(aim.lat, aim.lng).catch(() => ({
      sides: [],
      allFrames: [],
      failureReason: 'Mapillary lookup failed.' as string | null,
    })),
    // Recorded liens and unpaid fines, for the counties with a live source
    // (see lib/lien-providers). A failed source is "not checked", never
    // "no liens"; a county with no live source returns null, which the report
    // renders as nothing rather than as "clear".
    adapterResult.propertyBasics.folio
      ? openLiens(adapterResult.propertyBasics.folio, countyKey ?? '')
          .then((got) => (got ? { lines: got.lines, checked: true, scope: got.scope, county: countyKey ?? '' } : null))
          .catch(() => ({ lines: [] as LienLine[], checked: false, scope: '', county: countyKey ?? '' }))
      : Promise.resolve(null),
  ]);
  const streetViewImages = svEngine.current;

  // Reshape engine output into the HistoricalStreetViewPair the report and
  // vision-compare expect.
  // Google history first (when it exists); otherwise Mapillary's same-angle pair.
  const useMapillary = svEngine.historicalSides.length === 0 && mapillary.sides.length > 0;
  const historicalSides = useMapillary ? mapillary.sides : svEngine.historicalSides;
  const primarySide =
    historicalSides.find((s) => s.then && s.now) ??
    historicalSides[0] ??
    null;
  const historicalStreetView = {
    then: primarySide?.then ?? null,
    now: primarySide?.now ?? null,
    sides: historicalSides,
    allFrames: useMapillary ? mapillary.allFrames : svEngine.allFrames,
    source: useMapillary ? 'Mapillary (CC BY-SA, Mapillary contributors)' : svEngine.source,
    failureReason: useMapillary
      ? null
      : `${svEngine.failureReason ?? ''}${svEngine.failureReason && mapillary.failureReason ? ' ' : ''}${mapillary.failureReason ?? ''}`.trim() || null,
  };

  // 6. Vision comparison - THEN (historical NAIP + historical Street View)
  //    vs NOW (current Google sat + current Street View).
  const features = adapterResult.extraFeatures;
  const permits = adapterResult.permits;
  const yearBuilt = adapterResult.propertyBasics.yearBuilt;

  // Same parcel and same photos: reuse the saved answer so the findings do not
  // change between requests. An uploaded photo is always checked fresh.
  const parcelId = adapterResult.propertyBasics.folio || adapterResult.propertyBasics.siteAddress || rawAddress || '';
  // County aerials: compare five flights spread from the year built (or 2005)
  // to today, dated by the series check. Otherwise the older NAIP check runs.
  const countySeries =
    historicalAerials.source.startsWith('Miami-Dade') && !input.userThenPhoto
      ? spreadFrames(historicalAerials.allFrames, 6, yearBuilt)
      : null;
  const aerialYears = [
    historicalAerials.then?.captureYear,
    historicalAerials.now?.captureYear,
    ...(countySeries ? countySeries.map((f) => f.captureYear) : []),
  ];
  const aerialKey =
    parcelId && !input.userThenPhoto
      ? aiCacheKey('aerial', `${countyKey ?? ''}:${parcelId}`, [
          ...aerialYears,
          permits.length,
        ])
      : null;
  // A failed permit lookup means "no permit" is unknown this run; say so and do not save it.
  // No folio means the permits were never looked up.
  const permitsUnknown =
    !adapterResult.propertyBasics.folio || (adapterResult.notes ?? []).some((n: string) => /permit lookup failed/i.test(n));
  const savedAerial = aerialKey ? await getSavedAnswer<VisualComparison>(aerialKey) : null;
  const visualComparison = savedAerial ?? (countySeries && countySeries.length >= 2
    ? await compareCountyAerials({ frames: countySeries, keyImageUrl: closeSatUrl, outlineApprox: polygon.isFallback, permits, yearBuilt, permitsUnknown })
    : await compareImagery({
    closeSatelliteUrl: closeSatUrl,
    contextSatelliteUrl: contextSatUrl,
    streetViewImages,
    thenAerial: historicalAerials.then,
    nowAerial: historicalAerials.now,
    // Pass every Mapillary side pair so corner properties get full coverage.
    streetViewSides: historicalStreetView.sides,
    // Realtor-supplied historical photo (optional). When provided, the AI
    // uses it as the canonical THEN frame for facade-level comparison even
    // if Google/Mapillary failed to find a usable front-facing capture.
    userUploadedThen: input.userThenPhoto ?? null,
    permits,
    features,
    yearBuilt,
    polygonIsFallback: polygon.isFallback,
  }));
  if (aerialKey && !savedAerial && !permitsUnknown && visualComparison.performed && visualComparison.observations.length > 0) {
    await saveAnswer(aerialKey, 'aerial', visualComparison);
  }

  // 7. Assemble the final DiagnosticReport.
  const buckets = yearBuckets(features);
  const codeEnf = { open: adapterResult.codeCasesOpen, closedPast5: adapterResult.codeCasesClosedPast5 };

  // Insurability & roof-age risk. Permits are queried live only for Miami-Dade
  // and any matched municipal source; elsewhere a missing roof permit is unknown,
  // not "original roof".
  const permitsQueried = countyKey === 'miami-dade' || countyKey === 'monroe' || municipalPermitsQueried;
  const insurance = assessInsurance(
    permits,
    adapterResult.propertyBasics.yearBuilt,
    new Date().getFullYear(),
    permitsQueried,
  );

  const flags = buildFlags(
    permits,
    adapterResult.neighborPermitTotal,
    buckets,
    codeEnf,
    adapterResult.propertyBasics.homesteadStatusText,
    yearBuilt,
    countyInfo.name,
  );

  const confidence = buildConfidence(
    permits.length,
    codeEnf.open.length + codeEnf.closedPast5.length,
    adapterResult.found,
    adapterResult.neighborPermitTotal,
    countyInfo.tier,
    countyInfo.name,
    {
      permitsChecked: permitsQueried,
      codeChecked: adapterResult.codeCasesChecked === true || cityCodeChecked,
    },
  );

  const nextSteps = buildNextSteps(
    permits,
    flags,
    countyInfo.name,
    countyInfo.tier,
    {
      propertyAppraiser: countyInfo.portals.propertyAppraiser,
      buildingDept: countyInfo.portals.buildingDept,
    },
  );

  // Flood risk (FEMA NFHL) was fetched in parallel above. The 50% "substantial
  // improvement" caveat gets a sharper clause when there's a likely unpermitted
  // addition in play, which we only know once the flags are built.
  const hasUnpermittedAdditions = flags.strong.some((f) =>
    /addition|unpermit/i.test(`${f.title} ${f.detail}`),
  );
  const flood = floodResult;
  if (flood.inSFHA && flood.fiftyPercentNote && hasUnpermittedAdditions) {
    flood.fiftyPercentNote +=
      ' Resolving unpermitted additions here can count toward that threshold, so confirm the path with the floodplain administrator before starting.';
  }

  // Milestone / recertification / SIRS exposure — derived from building class + age.
  const recert = assessRecert(
    adapterResult.propertyBasics.dorDescription,
    yearBuilt,
    countyKey ?? '',
    new Date().getFullYear(),
  );

  // Turn the findings into fix-paths + a buyer negotiation pack.
  const negotiation = buildNegotiationPack({
    flags,
    openCases: codeEnf.open,
    permits,
    insurance,
    flood,
    recert,
  });

  const postBuildSummary = summarizeBuckets(buckets, yearBuilt);

  const heated = adapterResult.propertyBasics.heatedArea;
  const lot = adapterResult.propertyBasics.lotSize;

  const bottomLine: string[] = [];
  {
    // Build the property summary only from the fields we actually have, so a
    // parcel with missing roll data never renders as "?-built, ? heated sq ft".
    const desc = adapterResult.propertyBasics.dorDescription ?? 'property';
    const head = yearBuilt ? `${yearBuilt}-built ${desc}` : desc;
    let sizeStr = '';
    if (heated && lot) sizeStr = `${heated.toLocaleString()} heated sq ft on a ${lot.toLocaleString()} sq ft lot`;
    else if (heated) sizeStr = `${heated.toLocaleString()} heated sq ft`;
    else if (lot) sizeStr = `${lot.toLocaleString()} sq ft lot`;
    if (yearBuilt || heated || lot) {
      bottomLine.push(sizeStr ? `${head}, ${sizeStr}.` : `${head}.`);
    } else {
      bottomLine.push(
        `Property details (year built, size, lot) were not returned for this parcel from the state certified roll - confirm with the county Property Appraiser.`,
      );
    }
  }
  if (countyInfo.tier === 'B') {
    bottomLine.push(
      `${countyInfo.name} is on the links-only tier - diagnostic leans on the AI visual comparison (satellite + Street View, parcel-bounded) plus the portal links. Use them to verify.`,
    );
  } else {
    bottomLine.push(
      permits.length === 0
        ? adapterResult.neighborPermitTotal === null
          ? `Zero building permits on file in the ${countyInfo.name} public archive. The neighbor-permit lookup did not return a usable answer for this run, so the block comparison is unavailable rather than zero.`
          : `Zero building permits on file in the ${countyInfo.name} public archive. Neighbors on the same block show ${adapterResult.neighborPermitTotal} combined permits.`
        : `${permits.length} building permit(s) on file for this parcel.`,
    );
  }
  if (postBuildSummary.length > 0) {
    const unmatched = postBuildSummary.filter((line) => {
      if (/fence/i.test(line) && permits.some((p) => /fence/i.test(`${p.appType ?? ''} ${p.scope ?? ''}`))) return false;
      return true;
    });
    if (unmatched.length > 0) {
      bottomLine.push(
        `The Property Appraiser's own extra-features record lists ${sentenceize(unmatched)} - none of which are matched by a permit on file.`,
      );
    } else {
      bottomLine.push(
        `The Property Appraiser's extra-features record lists ${sentenceize(postBuildSummary)}, and a later permit on file covers that work.`,
      );
    }
  }
  if (permits.some((p) => /^owner$/i.test((p.contractor ?? '').trim()))) {
    bottomLine.push('One or more permits list the contractor as OWNER (owner-builder / self-permitted).');
  }
  if (codeEnf.open.length > 0) {
    bottomLine.push(`${codeEnf.open.length} OPEN code enforcement case(s) against this parcel. Resolve before closing.`);
  } else if (codeEnf.closedPast5.length > 0) {
    bottomLine.push(
      `${codeEnf.closedPast5.length} closed code case(s) in the past 5 years. Read the detail to see whether any were construction-related.`,
    );
  }
  bottomLine.push('This is a records + imagery triage, not a confirmed violation. Verify with the AHJ before acting.');

  // If the address match itself is uncertain, lead with that - every finding
  // below is keyed to this parcel, so a wrong match makes the whole report wrong.
  // Two independent triggers:
  //   (a) the geocoder flagged the match low-confidence, OR
  //   (b) the parcel we actually resolved sits in a different ZIP than the user
  //       typed. (b) catches the case where the geocode was confident but the
  //       county address search fell back to a same-street parcel elsewhere.
  const requestedZip = geo.inputZip;
  const resolvedZip = (adapterResult.propertyBasics.siteAddress ?? '').match(/\b(\d{5})(?:-\d{4})?\b/)?.[1] ?? null;
  const zipMismatch = !!(requestedZip && resolvedZip && requestedZip !== resolvedZip);
  if (geo.confidence === 'low' || zipMismatch) {
    const reason = zipMismatch
      ? `You searched ZIP ${requestedZip}, but the closest county record is in ${resolvedZip}.`
      : (geo.confidenceReason ?? '');
    bottomLine.unshift(
      `ADDRESS MATCH UNCERTAIN - you searched "${rawAddress || geo.formattedAddress}" but the closest record found was "${adapterResult.propertyBasics.siteAddress ?? geo.formattedAddress}". ${reason} Confirm this is the right property before relying on anything below.`.trim(),
    );
  }

  const thenVsNow: ThenVsNow = {
    coordinates: { lat: geo.lat, lng: geo.lng },
    satelliteImageUrl: closeSatUrl,
    contextSatelliteImageUrl: contextSatUrl,
    streetViewImages,
    streetViewUrl: `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${geo.lat},${geo.lng}`,
    streetViewTimelineUrl: `https://www.google.com/maps?q=&layer=c&cbll=${geo.lat},${geo.lng}&cbp=11,0,0,0,0`,
    mapsJsKey: browserMapsKey() ?? null,
    historicalAerialUrl: countyInfo.portals.historicalAerial,
    satelliteUrl: `https://www.google.com/maps/@${geo.lat},${geo.lng},20z/data=!3m1!1e3`,
    parcelPolygon: polygon.polygon,
    parcelPolygonSource: polygon.source,
    visualChecklist: buildVisualChecklist(yearBuilt, permits, features),
    visualComparison,
    historicalAerials,
    historicalStreetView,
    userUploadedThen: input.userThenPhoto ?? null,
  };

  const dataSources: string[] = [
    `Geocoding: ${geo.source === 'google' ? 'Google Geocoding API' : 'US Census Bureau Geocoder (no key)'}`,
    `Parcel boundary: ${polygon.source}`,
    'Google Static Maps (satellite) for current aerial view, with parcel polygon drawn in red',
    'Google Street View Static API for ground-level imagery',
    ...adapterResult.sourcesTried,
  ];
  if (!flood.failureReason) {
    dataSources.push('FEMA National Flood Hazard Layer (NFHL) for the flood zone');
  }
  if (visualComparison.performed) {
    dataSources.push(`Anthropic Claude (${visualComparison.modelUsed}) for AI visual comparison`);
  }
  if (historicalAerials.then && historicalAerials.now) {
    dataSources.push(
      historicalAerials.source.startsWith('Miami-Dade')
        ? `Miami-Dade County yearly aerial photography (${historicalAerials.then.captureYear} to ${historicalAerials.now.captureYear})`
        : `Microsoft Planetary Computer (USDA NAIP) for historical aerial imagery - compared ${historicalAerials.then.captureYear} vs ${historicalAerials.now.captureYear}`,
    );
  }
  if (historicalStreetView.then && historicalStreetView.now) {
    const src = historicalStreetView.source ?? 'Historical Street View';
    dataSources.push(
      `${src} - compared ${historicalStreetView.then.captureYear} vs ${historicalStreetView.now.captureYear}`,
    );
  }

  const dataLimitations: string[] = [
    ...adapterResult.notes,
    'Records reflect the digital portal only. Paper/microfilm permit archives predating county digital migration may not appear.',
    ...(countyKey !== 'miami-dade' && features.length === 0
      ? [
          'The records-based "addition with no matching permit" check relies on itemized, dated improvement records that are published only by the Miami-Dade Property Appraiser. For this county those itemized records and live permits are not available, so the imagery Then-vs-Now comparison above is the primary check for additions here, confirm anything it surfaces against the county building department.',
        ]
      : []),
    polygon.isFallback
      ? 'No parcel polygon was available for this county; a synthetic ~120ft box was drawn around the geocoded point as a subject-area hint. This reduces the accuracy of the neighbor/subject distinction.'
      : 'Parcel polygon came from a live county or statewide source; AI visual analysis was constrained to the area inside the red outline.',
    'This tool never makes legal or final compliance determinations. Always verify with the AHJ before acting.',
  ];

  const finalReport: DiagnosticReport = {
    generatedAt: new Date().toISOString(),
    query: {
      address: rawAddress || geo.formattedAddress,
      zip: geo.inputZip ?? geo.matchedZip,
    },
    property: {
      folio: adapterResult.propertyBasics.prettyFolio ?? adapterResult.propertyBasics.folio,
      siteAddress: adapterResult.propertyBasics.siteAddress ?? geo.formattedAddress ?? null,
      mailingAddress: adapterResult.propertyBasics.mailingAddress,
      mailingMatchesSite: adapterResult.propertyBasics.mailingMatchesSite,
      owner: adapterResult.propertyBasics.owner,
      subdivision: adapterResult.propertyBasics.subdivision,
      municipality,
      unincorporatedConfirmed,
      yearBuilt: adapterResult.propertyBasics.yearBuilt,
      heatedArea: adapterResult.propertyBasics.heatedArea,
      totalArea: adapterResult.propertyBasics.totalArea,
      lotSize: adapterResult.propertyBasics.lotSize,
      bedrooms: adapterResult.propertyBasics.bedrooms,
      bathrooms: adapterResult.propertyBasics.bathrooms,
      dorDescription: adapterResult.propertyBasics.dorDescription,
      zoning: adapterResult.propertyBasics.zoning,
      homesteadBaseYear: adapterResult.propertyBasics.homesteadBaseYear,
      homesteadPercent: adapterResult.propertyBasics.homesteadPercent,
      homesteadStatusText: adapterResult.propertyBasics.homesteadStatusText,
    },
    sales: adapterResult.sales,
    extraFeatures: features,
    permitHistory: {
      totalSubjectPermits: permits.length,
      subjectPermits: permits,
      totalInspections: adapterResult.inspectionCount,
      neighborPermitCount: adapterResult.neighborPermitTotal,
      neighborByAddress: adapterResult.neighborByAddress,
    },
    codeEnforcement: {
      openCount: codeEnf.open.length,
      closedPast5yCount: codeEnf.closedPast5.length,
      openCases: codeEnf.open,
      closedCases: codeEnf.closedPast5,
      // Who we actually asked. Zero open cases means nothing without this: a
      // county search returning zero is the normal result for any address
      // inside a municipality, because the city enforces its own code there.
      countyCodeChecked: adapterResult.codeCasesChecked === true,
      cityCodeChecked,
      cityCodeSource,
    },
    flags,
    confidenceAssessment: confidence,
    insurance,
    flood,
    countyExtras,
    liens,
    recert,
    negotiation,
    nextSteps,
    dataSources,
    dataLimitations,
    ahj: {
      slug: countyInfo.slug,
      name: countyInfo.name + ' Building Department',
      note: countyInfo.scraperNote,
    },
    county: countyInfo,
    thenVsNow,
    bottomLine,
    // Surface alternate parcels (excluding the one we used) only when the match
    // is uncertain - so the user can re-run by folio if we picked wrong.
    addressCandidates:
      geo.confidence === 'low' || zipMismatch
        ? (adapterResult.candidates ?? [])
            .filter((c) => c.folio !== adapterResult.propertyBasics.folio)
            .slice(0, 5)
        : [],
    sourcesAsOf: new Date().toISOString(),
  };

  // Append every successful diagnostic to the Palma Ledger. Fire-and-log:
  // ledger failures NEVER block the user response. Skipped silently for
  // counties not yet in scope (Miami-Dade / Broward / Palm Beach in Phase 1).
  await recordToLedger(countyKey, { lat: geo.lat, lng: geo.lng }, finalReport);

  // Closing readiness + shareable record link. Pure computation; if anything
  // here fails the report still ships without them.
  try {
    finalReport.readiness = computeReadiness(finalReport);
    finalReport.record = createRecordToken(finalReport);
  } catch (err) {
    console.error('[orchestrator] readiness/record failed', err);
  }

  return finalReport;
}

// Used by /api/check/pdf to ensure a CountyInfo is present even on legacy
// clients that POST an older-shape report back to the server.
export { FL_COUNTY_DIRECTORY };
