// Miami-Dade adapter - wraps the existing Miami-Dade Property Appraiser +
// ArcGIS Open Data pipeline into the CountyAdapter interface. The heavy
// lifting still lives in lib/miami-dade.ts; this file is the thin shim that
// exposes it in the common shape the new dispatcher expects.

import {
  paByAddress,
  paByFolio,
  permitsByFolio,
  inspectionsByPermits,
  neighborPermits,
  codeEnforcement, mergePermits, permitLayerByFolio, folioAtPoint } from '../miami-dade-raw';
import { mailingMatchesSiteStreet } from '../address-match';
import type { AdapterResult, CountyAdapter } from './types';
import { emptyResult } from './types';
import type { ExtraFeature, Permit, Sale } from '../types';

function cleanString(s: unknown): string {
  return typeof s === 'string' ? s.replace(/\s+/g, ' ').trim() : '';
}

function toNum(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string') {
    const cleaned = v.replace(/[, ]+/g, '').trim();
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function prettyFolio(folio: string): string {
  const f = folio.replace(/\D+/g, '').padStart(13, '0').slice(-13);
  if (f.length !== 13) return folio;
  return `${f.slice(0, 2)}-${f.slice(2, 6)}-${f.slice(6, 9)}-${f.slice(9, 13)}`;
}

function parseHomestead(pa: any): {
  baseYear: number | null;
  percent: number | null;
  statusText: string;
} {
  const pi = pa?.PropertyInfo ?? {};
  const base = typeof pi.HxBaseYear === 'number' ? pi.HxBaseYear : null;
  const pct =
    typeof pi.PercentHomesteadCapped === 'number' ? pi.PercentHomesteadCapped : null;

  const taxInfos: any[] = pa?.Taxable?.TaxableInfos ?? [];
  const recentYears = taxInfos
    .filter((t) => typeof t?.Year === 'number')
    .sort((a, b) => b.Year - a.Year)
    .slice(0, 3);
  const exemptZeroYears = recentYears
    .filter((t) => (t.CountyExemptionValue ?? 0) === 0)
    .map((t) => String(t.Year));

  let text = '';
  if (base && base > 1900) {
    text = `Homestead on file - HxBaseYear ${base}. `;
  } else {
    text = 'No homestead on file. ';
  }
  if (exemptZeroYears.length > 0) {
    text += `CountyExemptionValue $0 for: ${exemptZeroYears.join(', ')}.`;
  }
  return { baseYear: base, percent: pct, statusText: text.trim() };
}

// Year built is exposed at PropertyInfo.YearBuilt as a number for single-
// building parcels and as the literal string "Multiple (See Building Info.)"
// for parcels with more than one building footprint. In the second case the
// PA UI links to the BuildingInfos array; each building has an `Actual` year.
// We take the earliest Actual across all buildings as the parcel's year built
// (matches what the PA web UI shows on the cover sheet).
function resolveYearBuilt(pa: any): number | null {
  const pi = pa?.PropertyInfo ?? {};
  if (typeof pi.YearBuilt === 'number' && pi.YearBuilt > 1800) return pi.YearBuilt;
  if (typeof pi.YearBuilt === 'string') {
    const n = Number(pi.YearBuilt.replace(/\D+/g, ''));
    if (Number.isFinite(n) && n > 1800) return n;
  }
  // Fall through: scan BuildingInfos for the earliest Actual year built.
  const infos: any[] = pa?.Building?.BuildingInfos ?? [];
  const actualYears = infos
    .map((b) => (typeof b?.Actual === 'number' ? b.Actual : null))
    .filter((y): y is number => typeof y === 'number' && y > 1800);
  if (actualYears.length === 0) return null;
  return Math.min(...actualYears);
}

// PA returns the city as the literal "Unincorporated County" for parcels
// outside any incorporated municipality. That's not a place name a buyer
// will recognize, so we expand it to "Unincorporated Miami-Dade County".
function normalizeMiamiDadeCity(city: string | null | undefined): string | null {
  if (!city) return null;
  const c = city.trim();
  if (/^unincorporated\s+county$/i.test(c)) return 'Unincorporated Miami-Dade County';
  return c;
}

function normalizeMiamiDadeAddress(addr: string | null | undefined): string | null {
  if (!addr) return null;
  return addr.replace(/,\s*Unincorporated County,/i, ', Unincorporated Miami-Dade County,');
}

function dedupeExtraFeatures(arr: any[]): ExtraFeature[] {
  const seen = new Set<string>();
  const out: ExtraFeature[] = [];
  for (const raw of arr) {
    const feature: ExtraFeature = {
      description: cleanString(raw?.Description),
      units: typeof raw?.Units === 'number' ? raw.Units : null,
      actualYearBuilt:
        typeof raw?.ActualYearBuilt === 'number' ? raw.ActualYearBuilt : null,
    };
    if (!feature.description) continue;
    const key = `${feature.description}|${feature.units}|${feature.actualYearBuilt}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(feature);
  }
  return out;
}

function formatSales(pa: any): Sale[] {
  const arr = Array.isArray(pa?.SalesInfos) ? pa.SalesInfos : [];
  return arr.map((s: any) => ({
    date: cleanString(s?.DateOfSale) || null,
    price: typeof s?.SalePrice === 'number' ? s.SalePrice : null,
    qualificationDescription: cleanString(s?.QualificationDescription) || null,
  }));
}

function mailingMatchesSite(pa: any): { matches: boolean | null; mail: string | null; site: string | null } {
  const site = pa?.SiteAddress?.[0]?.Address as string | undefined;
  const mail = pa?.MailingAddress?.Address1 as string | undefined;
  if (!site || !mail) return { matches: null, mail: mail ?? null, site: site ?? null };
  return { matches: mailingMatchesSiteStreet(mail, site), mail, site };
}

function ownerNames(pa: any): string | null {
  const names = (pa?.OwnerInfos ?? [])
    .map((o: any) => cleanString(o?.Name))
    .filter(Boolean);
  return names.length ? names.join(' & ') : null;
}

const SOURCE_LINES = [
  'Miami-Dade Property Appraiser public JSON (PaServicesProxy): owner, building, extra features, sales, benefit/taxable',
  'Miami-Dade Open Data (ArcGIS FeatureServer): miamidade_permit_data (permits), Open_Building_Violations, BuildingViolation_gdb, CodeComplianceViolation (Open/Closed past 5y), EnergovCodeCasePublicView, inspectionsData',
];

const NOTE_LINES = [
  'Records reflect the digital portal only. Paper/microfilm permit archives predating the Miami-Dade digital migration may not appear.',
  'Miami-Dade v1 covers unincorporated county + folios visible in the countywide miamidade_permit_data table. City-of-Miami Beach, Coral Gables, and similar city-portal-only permits may be under-represented.',
];

export const miamiDadeAdapter: CountyAdapter = {
  slug: 'fl-miami-dade',
  name: 'Miami-Dade County',
  tier: 'A',
  async run({ address, zip, lat, lng, typedAddress }): Promise<AdapterResult> {
    const none = { folio: null, candidates: [] as Array<{ folio: string; address: string }> };
    // Typed address first, then the geocoder's version, then the lot at the map point.
    let byAddr = typedAddress && /^\s*\d/.test(typedAddress) ? await paByAddress(typedAddress, zip).catch(() => none) : none;
    if (!byAddr.folio) byAddr = await paByAddress(address, zip).catch(() => none);
    let matchedByPoint = false;
    if (!byAddr.folio) {
      const atPoint = await folioAtPoint(lat, lng).catch(() => null);
      if (atPoint) {
        byAddr = { folio: atPoint, candidates: [] };
        matchedByPoint = true;
      }
    }
    const folio = byAddr.folio;
    if (!folio) {
      return emptyResult(
        SOURCE_LINES,
        [
          ...NOTE_LINES,
          `Miami-Dade Property Appraiser could not resolve "${address}" to a folio. Property may be in a city portal not yet connected, or the address string may need correction.`,
        ],
      );
    }

    const lookupFailures: string[] = [];
    const [pa, tablePermits, layerPermits, neighbors, codeEnf] = await Promise.all([
      paByFolio(folio).catch(() => null),
      // One retry: under load the county service sometimes drops a request, and
      // an empty list would read as "no permits" everywhere downstream.
      permitsByFolio(folio).catch(() => permitsByFolio(folio)).catch((e) => {
        console.error('[miami-dade] permit lookup failed', e);
        lookupFailures.push('The county permit lookup failed for this run, so "no permits" below is NOT confirmed. Re-run, or check the county permit portal directly.');
        return [] as Permit[];
      }),
      // The sibling path above records a user-visible note when it fails; this
      // one only logged, so a failed layer lookup still read as "no permits" in
      // the report with nothing saying otherwise. The layer is the OLDER GIS
      // permit record, so losing it silently is how an old expired permit goes
      // unmentioned. The lien provider already refuses to publish permits
      // unless BOTH the table and the layer answer; this is that rule for the
      // adapter path.
      permitLayerByFolio(folio).catch(() => permitLayerByFolio(folio)).catch((e) => {
        console.error('[miami-dade] permit layer lookup failed', e);
        lookupFailures.push('The county permit LAYER lookup failed for this run, so "no permits" below is NOT confirmed and an older expired permit could be missing. Re-run, or check the county permit portal directly.');
        return [] as Permit[];
      }),
      // A failed or truncated neighbor read must not arrive here as 0. Zero
      // neighbor permits is a published claim ("unusual for a populated
      // block"), so the absence of an answer is carried as null and qualified
      // in the notes instead of being flattened into a confident count.
      neighborPermits(folio).catch((e) => {
        console.error('[miami-dade] neighbor permit lookup failed', e);
        lookupFailures.push('The neighbor-permit lookup did not return a complete answer for this run, so the neighbor permit count is reported as unavailable, not as zero. Re-run, or check the county permit portal directly.');
        return null;
      }),
      codeEnforcement(folio).catch(() => ({ open: [], closedPast5: [], failed: ['all violation sources'] })),
    ]);

    const permits = mergePermits(tablePermits, layerPermits);
    let inspectionCount: number | null = null;
    try {
      inspectionCount = await inspectionsByPermits(permits.map((p) => p.permitNumber).filter((n): n is string => !!n));
    } catch (e) {
      console.error('[miami-dade] inspection lookup failed', e);
      lookupFailures.push('The inspection lookup did not return a complete answer for this run, so the inspection count is reported as unavailable, not as zero.');
      inspectionCount = null;
    }

    if (!pa) {
      return emptyResult(
        SOURCE_LINES,
        [...NOTE_LINES, `PA lookup failed for folio ${folio}.`],
      );
    }

    const pi = pa.PropertyInfo ?? {};
    const homestead = parseHomestead(pa);
    const features = dedupeExtraFeatures(pa.ExtraFeature?.ExtraFeatureInfos ?? []);
    const mailMatch = mailingMatchesSite(pa);

    return {
      found: true,
      // Miami-Dade is the one county whose code records this adapter queries.
      // That covers the county's own jurisdiction, not a city's.
      //
      // Gated on every violation source having answered. A failed source is
      // caught into an empty list above, so an unconditional `true` here let a
      // total code-source outage read as a confirmed zero and print a green
      // "None open". The limitation note alone was not enough: the tile is
      // what a reader believes. A partial failure can also be hiding the one
      // source that held the hit, so partial counts as not checked too.
      codeCasesChecked: codeEnf.failed.length === 0,
      propertyBasics: {
        folio,
        prettyFolio: prettyFolio(folio),
        siteAddress: normalizeMiamiDadeAddress(cleanString(pa.SiteAddress?.[0]?.Address)) || null,
        // Who enforces code here. Miami-Dade County's code data covers its
        // unincorporated area; inside Hialeah, Miami Beach and the rest, the
        // city does. Without this the report cannot tell "the authority said
        // no" from "we never asked the authority".
        municipality: cleanString(pi.Municipality) || null,
        mailingAddress: mailMatch.mail,
        mailingMatchesSite: mailMatch.matches,
        owner: ownerNames(pa),
        subdivision: cleanString(pa.LegalDescription?.[0]?.Description) || null,
        yearBuilt: resolveYearBuilt(pa),
        heatedArea: toNum(pi.BuildingHeatedArea),
        totalArea: toNum(pi.BuildingActualArea),
        lotSize: toNum(pi.LotSize),
        bedrooms: toNum(pi.BedroomCount),
        bathrooms: toNum(pi.BathroomCount),
        dorDescription: cleanString(pi.DORDescription) || null,
        zoning: cleanString(pi.PrimaryZone) || null,
        homesteadBaseYear: homestead.baseYear,
        homesteadPercent: homestead.percent,
        homesteadStatusText: homestead.statusText,
        // Verified deep link straight to this parcel on the MDCPA property app.
        paRecordUrl: `https://apps.miamidadepa.gov/PropertySearch/#/?folio=${folio.replace(/\D+/g, '')}`,
      },
      sales: formatSales(pa),
      extraFeatures: features,
      permits,
      inspectionCount,                       // null when the source did not answer
      neighborPermitTotal: neighbors ? neighbors.total : null,
      neighborByAddress: neighbors ? neighbors.byAddress : [],
      codeCasesOpen: codeEnf.open,
      codeCasesClosedPast5: codeEnf.closedPast5,
      sourcesTried: SOURCE_LINES,
      notes: [
        ...lookupFailures,
        ...(codeEnf.failed.length
          ? [`Some county violation records did not answer this run (${codeEnf.failed.length} of 6), so "no open cases" is not confirmed. Re-run the report.`]
          : []),
        ...(matchedByPoint ? ['The Property Appraiser address search did not find this address, so the lot was matched by its map location. Check the owner and address above.'] : []),
        ...NOTE_LINES,
      ],
      candidates: byAddr.candidates,
    };
  },
};
