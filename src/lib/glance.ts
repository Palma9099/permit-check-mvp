// "At a glance" metrics shared by the web report and the PDF. One source, so the
// words on screen and in print never drift apart. Each metric carries a short
// explanation: what it is, what it means for a buyer, and for an owner.

import {
  codeVerdict,
  cityGoverns,
  municipalityKnown,
  verdictValue,
  verdictDetail,
  verdictTone,
  verdictBuyerNote,
  verdictOwnerNote,
  type CodeAuthority,
} from './code-authority';
import { cityCodeCoverage, unincorporatedCodeOffice } from './city-code-portals';
import { normalizeCountyKey } from './counties/portals';
import type { DiagnosticReport } from './types';
import type { Persona } from './persona';

export type Tone = 'red' | 'amber' | 'green' | 'grey';

export interface GlanceInfo {
  what: string;
  buyer: string; // advice to someone buying
  owner: string; // advice to someone who owns and keeps it
  seen?: string; // what a buyer, lender or insurer will see (third person)
  seller?: string; // advice to someone about to sell
}

export interface GlanceItem {
  key: 'permits' | 'roof' | 'flood' | 'recert' | 'code' | 'aerial';
  label: string;
  value: string;
  detail: string;
  tone: Tone;
  info: GlanceInfo;
}

export function buildGlance(r: DiagnosticReport): GlanceItem[] {
  const year = r.property.yearBuilt;
  const age = year ? new Date().getFullYear() - year : null;

  // Permits
  const n = r.permitHistory.totalSubjectPermits;
  const permitsPulled = /miami-dade|monroe/i.test(r.county?.name ?? '');
  const noPermitOld = n === 0 && !!age && age > 15 && permitsPulled;
  const permits: GlanceItem = {
    key: 'permits',
    label: 'Permits',
    value: !permitsPulled && n === 0 ? 'Not checked' : n === 0 ? 'None found' : `${n} on file`,
    detail:
      !permitsPulled && n === 0
        ? 'Permit records were not pulled for this county. Use the building department portal.'
        : n === 0
        ? /miami-dade/i.test(r.county?.name ?? '')
          ? `${year ? `Built ${year}. ` : ''}None since 2020, none open or expired.`
          : year ? `Built ${year}. Nothing in county records.` : 'Nothing in county records.'
        : 'Listed in county records.',
    tone: !permitsPulled && n === 0 ? 'grey' : n === 0 ? (noPermitOld ? 'amber' : 'grey') : 'green',
    info: {
      what: 'Permits the county has on record for this address.',
      buyer: noPermitOld
        ? `A home this old with no permits usually means the roof, A/C, windows or any additions were never permitted, or the permits are on paper. Unpermitted work can block insurance, a loan or a resale, and it becomes yours when you buy.`
        : n === 0
        ? 'No permits on file. For a newer home that can be normal. Ask the seller what work was done.'
        : 'Permits show what was done legally. Ask for final inspections on any that are still open.',
      owner: noPermitOld
        ? 'If work was done without a permit, an after-the-fact permit is usually the fix. Do it before you list the home or file an insurance claim.'
        : 'Keep your final inspection papers. Buyers and insurers ask for them.',
    },
  };

  // Roof and insurance. "aging" and "unknown" are not "No concern": the
  // score already deducts for those bands, and the PDF used to contradict itself.
  const roofBand = r.insurance.band;
  const roofRisk = roofBand === 'old' || roofBand === 'aging' || roofBand === 'unknown' || roofBand === 'watch';
  const roofValue =
    roofBand === 'newer' ? 'No concern'
    : roofBand === 'watch' ? 'Watch'
    : roofBand === 'aging' ? 'Aging'
    : roofBand === 'unknown' ? 'Unknown'
    : 'Likely original';
  const roofDetail =
    roofBand === 'newer' ? 'Roof permit on record.'
    : roofBand === 'unknown' ? 'Roof age could not be confirmed from the records.'
    : r.insurance.roofPermitYear
      ? `Most recent roof permit ${r.insurance.roofPermitYear}.`
      : 'No recent roof permit. Insurers may balk.';
  const roof: GlanceItem = {
    key: 'roof',
    label: 'Roof and insurance',
    value: roofValue,
    detail: roofDetail,
    tone: roofBand === 'newer' ? 'green' : roofBand === 'old' ? 'red' : 'amber',
    info: {
      what: 'Roof age estimated from permits. Florida insurers price and approve homes mostly by roof age.',
      buyer: roofRisk
        ? 'Many Florida insurers decline roofs older than about 15 to 20 years or charge much more. Get a 4-point and wind-mitigation inspection and a bindable quote before your contingency ends. Budget for a possible new roof.'
        : 'A permitted newer roof helps you get coverage. Still order a 4-point and wind-mitigation inspection, since those set your premium.',
      owner: roofRisk
        ? 'A roof inspection and a wind-mitigation report can lower your premium. Replacing an aging roof protects your coverage and your resale value.'
        : 'Keep the roof permit and wind-mitigation report. They earn premium credits and help a sale.',
    },
  };

  // Flood
  const zone = r.flood.zone;
  const flood: GlanceItem = {
    key: 'flood',
    label: 'Flood zone',
    value: zone ? `Zone ${zone}` : 'Unknown',
    detail: zone ? (r.flood.inSFHA ? 'High-risk area. Insurance likely required.' : 'Low risk. Not required.') : 'Check FEMA map.',
    tone: zone ? (r.flood.inSFHA ? 'red' : 'green') : 'grey',
    info: {
      what: 'FEMA flood zone for this address. It drives flood insurance and what you can build.',
      buyer: r.flood.inSFHA
        ? 'Lenders require flood insurance in this zone, which adds real monthly cost. Big renovations may require raising the home. Get a flood quote before you offer.'
        : 'Lenders usually do not require flood insurance here, but about a quarter of flood claims come from low-risk zones. A low-cost policy is worth pricing.',
      owner: r.flood.inSFHA
        ? 'An elevation certificate can lower your flood premium. Keep it with your records.'
        : 'Low-cost preferred-risk flood coverage is often available. Storm surge and heavy rain can still reach low-risk zones.',
    },
  };

  // Milestone / recertification
  const recertNA = /no|unlikely|not/i.test(String(r.recert.applies));
  const recert: GlanceItem = {
    key: 'recert',
    label: 'Milestone / recert',
    value: recertNA ? 'Not expected' : 'May apply',
    detail: recertNA ? 'Condos and large buildings only.' : 'Check county deadline.',
    tone: recertNA ? 'grey' : 'amber',
    info: {
      what: "Florida's milestone inspection and recertification rules for older buildings.",
      buyer: recertNA
        ? 'These rules target condos, co-ops and larger buildings. This looks like a single-family home, so it is usually not a concern.'
        : 'Older buildings can be forced into a structural inspection and funded reserve study. Ask for the inspection status and any special assessments before you buy.',
      owner: recertNA
        ? 'Nothing to do now. Confirm with the county if the building type changes.'
        : 'Know your deadline. Missing it can bring fines and block permits and refinancing.',
    },
  };

  // Code enforcement and liens (liens first: they block a clean closing).
  //
  // The counts alone cannot decide this. A county search returning zero is the
  // normal result for any address inside a municipality, because the city
  // enforces its own code there - so "0 open" has to be read together with
  // WHO was actually searched. See lib/code-authority.ts for the incident that
  // made this necessary.
  const open = r.codeEnforcement.openCount;
  const liens = r.liens?.lines.length ?? 0;
  const municipality = r.property.municipality ?? null;
  const confirmedUnincorporated = r.property.unincorporatedConfirmed === true;
  // The county key the adapter registry is keyed on. The report's slug is
  // "fl-hillsborough"; the registry says "hillsborough". Prefer normalizing the
  // display name, fall back to stripping the slug prefix.
  const countyKey =
    normalizeCountyKey(r.county?.name ?? '') ?? (r.county?.slug ?? '').replace(/^fl-/, '') ?? null;
  const authority: CodeAuthority = {
    municipality,
    cityGoverns: cityGoverns(municipality),
    cityChecked: r.codeEnforcement.cityCodeChecked === true,
    countyChecked: r.codeEnforcement.countyCodeChecked !== false,
    // A blank municipality is usually the appraiser telling us nothing, not
    // telling us the parcel is unincorporated - EXCEPT when the boundary
    // source answered and placed the point inside no incorporated place.
    // That is a positive finding that the county governs, carried explicitly
    // so it cannot be confused with a failed lookup.
    municipalityKnown: municipalityKnown(municipality) || confirmedUnincorporated,
    // Whether this product can reach this city's code office at all. It
    // changes what we tell the reader to do next, never the verdict.
    //
    // Codex R1: the district office was unreachable here. A confirmed
    // unincorporated parcel has no municipality, so the city lookup returned
    // null and the reader got generic advice even though the county office
    // that governs them is known. Only the confirmed flag opens this door; a
    // null municipality on its own still gets nothing.
    cityCoverage:
      cityCodeCoverage(municipality, countyKey) ??
      (confirmedUnincorporated
        ? (() => {
            const office = unincorporatedCodeOffice(countyKey);
            return office
              ? { name: office.name, platform: 'none', portalUrl: null, deepScanReads: false, office }
              : null;
          })()
        : null),
    // Used only when the parcel is explicitly unincorporated, so the
    // report names the county that governs instead of "the county".
    countyName: r.county?.name ?? null,
  };
  const verdict = codeVerdict(authority, open, liens);
  const code: GlanceItem = {
    key: 'code',
    label: 'Code and liens',
    value: verdictValue(verdict),
    detail: verdictDetail(verdict, !!r.liens?.checked),
    tone: verdictTone(verdict),
    info: {
      what: 'Open code violations, recorded code liens and unpaid fines tied to this property.',
      buyer: verdictBuyerNote(verdict),
      owner: verdictOwnerNote(verdict),
    },
  };

  // Aerial photo comparison
  const vc = r.thenVsNow.visualComparison;
  const changes = vc?.performed ? vc.observations.filter((o) => o.severity === 'flag').length : 0;
  const aerial: GlanceItem = {
    key: 'aerial',
    label: 'Aerial photos',
    value: vc?.performed ? (changes ? 'Changes seen' : 'Matches permits') : 'Not compared',
    detail: vc?.performed
      ? `${String(vc.thenCaptureDate ?? '').slice(0, 4) || 'Older'} to ${String(vc.nowCaptureDate ?? '').slice(0, 4) || 'now'}, from above.`
      : 'No historical photos.',
    tone: vc?.performed ? (changes ? 'amber' : 'green') : 'grey',
    info: {
      what: 'We compare older and newer aerial photos of the lot against the permit record.',
      buyer: changes
        ? 'Visible changes without a matching permit (an addition, shed, roof or driveway) are questions for the seller, not proof. Ask, then confirm with the county.'
        : 'Nothing notable changed between the photos. It does not rule out interior work.',
      owner: changes
        ? 'Counties and buyers use aerial photos to spot unpermitted work. If you built it, permit it.'
        : 'Your lot looks consistent with the permit record. Keep records of any future work.',
    },
  };

  // Extra voices: what a third party will see, and advice for a seller.
  permits.info.seen = noPermitOld
    ? 'A buyer, lender or insurer who pulls the county record will see no permits for a home this old, and will ask what was repaired and whether it was permitted.'
    : n === 0
    ? 'A buyer will see no permits on file.'
    : 'A buyer will see the permits on file and may ask for the final inspections.';
  permits.info.seller = noPermitOld
    ? 'Pull your permit file and close the gaps before you list. An after-the-fact permit is usually the fix.'
    : 'Gather your permit finals and inspection reports so you can hand them over when asked.';

  roof.info.seen = roofRisk
    ? 'An insurer checks roof age first. With no recent roof permit it will likely assume an original roof and may decline the policy or add a surcharge.'
    : 'An insurer will see a recent roof permit, which helps it approve coverage.';
  roof.info.seller = roofRisk
    ? 'Order a 4-point and wind-mitigation inspection before you list, and gather the roof permit and any warranty. If the roof is near the end of its life, price a replacement or plan a credit.'
    : 'Have the roof permit, final inspection and any warranty ready for buyers and their insurers.';

  flood.info.seen = r.flood.inSFHA
    ? "A buyer's lender will see a high-risk flood zone and require flood insurance, which adds monthly cost."
    : "A buyer's lender will see a low-risk zone and usually will not require flood insurance.";
  flood.info.seller = r.flood.inSFHA
    ? 'Have an elevation certificate ready if you have one. Buyers will want to price flood insurance before they commit.'
    : 'Nothing to fix. Be ready to say the zone if a buyer asks.';

  recert.info.seen = recertNA
    ? 'A buyer will see a single-family home, where milestone rules usually do not apply.'
    : 'A buyer will ask about the inspection status and any special assessments.';
  recert.info.seller = recertNA
    ? 'Nothing to do for a single-family home.'
    : 'Have the inspection status, reserve study and any assessments ready for buyers.';

  code.info.seen =
    liens > 0
      ? "A buyer's title company will find the recorded lien. It must be paid and released before closing."
      : open === 0
      ? 'A buyer will find no open county violations.'
      : 'A buyer will find the open case, and fines or liens can follow the property to them.';
  code.info.seller =
    liens > 0
      ? 'Pay off and release the lien before you list, or the title company will hold the closing.'
      : open === 0
      ? 'Keep it clean until closing. A new case can delay a sale.'
      : 'Close open cases before you list so fines and liens do not reach the buyer.';

  aerial.info.seen = changes
    ? 'A buyer or inspector comparing older and newer aerials will spot visible changes and ask whether they were permitted.'
    : 'A buyer comparing aerials will see nothing notable changed.';
  aerial.info.seller = changes
    ? 'Be ready to explain the visible changes, and permit them if needed, before a buyer asks.'
    : 'Nothing to fix. Keep records of any future work.';

  return [permits, roof, flood, recert, code, aerial];
}

export function glanceVerdict(items: GlanceItem[], role: Persona | null = null): string {
  const k = items.filter((b) => b.tone === 'red' || b.tone === 'amber').length;
  const n = `${k} thing${k > 1 ? 's' : ''}`;
  switch (role) {
    case 'seller':
      return k ? `${n} a buyer will find. Fix ${k > 1 ? 'them' : 'it'} before you list.` : 'Nothing alarming for a buyer to find in county records.';
    case 'owner':
      return k ? `${n} to look after.` : 'Your home looks in good standing in county records.';
    case 'pro':
      return k ? `${n} to flag for your client.` : 'Nothing alarming in county records for your client.';
    case 'other':
    case null:
      return k ? `${n} worth checking.` : 'Nothing alarming in county records.';
    default:
      return k ? `${n} flagged. Before you make an offer:` : 'Nothing alarming in county records.';
  }
}

export function glanceNextSteps(items: GlanceItem[], role: Persona | null = null, r?: DiagnosticReport): string[] {
  const by = Object.fromEntries(items.map((i) => [i.key, i])) as Record<GlanceItem['key'], GlanceItem>;
  const out: string[] = [];
  const noHomestead = !!r && (r.property.homesteadPercent ?? 0) === 0 && /no homestead/i.test(r.property.homesteadStatusText ?? '');

  if (role === 'seller') {
    if (by.permits.tone === 'amber') out.push('Pull your permit file and close any gaps before you list.');
    if (by.roof.tone === 'red') out.push('Get a roof, 4-point and wind-mitigation inspection before you list.');
    if (by.aerial.tone === 'amber') out.push('Be ready to explain changes visible from the air, and permit them if needed.');
    if (by.code.tone === 'red') out.push('Close open code cases so they do not reach the buyer.');
    out.push('Send buyers the dated property record up front to build trust.');
  } else if (role === 'owner') {
    if (by.roof.tone === 'red' || by.roof.tone === 'amber') out.push('Get a wind-mitigation inspection. It can cut your insurance premium.');
    if (by.permits.tone === 'amber') out.push('Close permit gaps now so they never surprise you at a sale or a claim.');
    if (by.flood.tone === 'red') out.push('Get an elevation certificate to lower your flood premium.');
    if (by.code.tone === 'red') out.push('Resolve the open code case before fines grow.');
    if (noHomestead) out.push('If this is your primary home and you have no homestead exemption, apply with the county property appraiser (deadline March 1).');
    out.push('Keep the dated property record with your insurance and closing papers.');
  } else if (role === 'pro') {
    if (by.permits.tone === 'amber') out.push('Request the certified permit file from the county, by address.');
    if (by.roof.tone === 'red') out.push('Order roof, 4-point and wind-mitigation inspections for your client.');
    if (by.aerial.tone === 'amber') out.push('Flag the aerial changes to your client and confirm with the county.');
    out.push('Send your client the dated property record and the fix quotes.');
  } else if (role === 'other' || role === null) {
    if (by.permits.tone === 'amber') out.push('Pull the certified permit file from the county, by address.');
    if (by.roof.tone === 'red') out.push('Order a roof, 4-point and wind-mitigation inspection.');
    if (by.aerial.tone === 'amber') out.push('Ask the owner, or the county, about the changes seen from the air.');
    out.push('Get an insurance quote to see what the roof and age do to the price.');
  } else {
    if (by.permits.tone === 'amber') out.push('Pull the certified permit file from the county, by address.');
    if (by.roof.tone === 'red') out.push('Order a roof, 4-point and wind-mitigation inspection.');
    if (by.aerial.tone === 'amber') out.push('Ask the seller about the changes seen from the air.');
    out.push('Get an insurance quote before your contingency ends.');
  }
  // A recorded lien comes first for everyone: it holds up the closing.
  if (r?.liens?.lines.length) out.unshift('Order the lien search, then pay off and release the recorded lien before closing.');
  return out.slice(0, 5);
}


export interface TipSection {
  label: string;
  text: string;
  forYou: boolean; // true only when this paragraph is the one written for the reader
}

// The paragraphs shown in a metric's "i" popup, chosen for the reader. Only a
// paragraph written for the reader's own role carries the "for you" tag.
export function tipSections(role: Persona | null | undefined, info: GlanceInfo): TipSection[] {
  const seen = info.seen ?? info.buyer;
  const seller = info.seller ?? info.owner;
  switch (role) {
    case 'buyer':
      return [{ label: 'If you are buying', text: info.buyer, forYou: true }];
    case 'owner':
      return [
        { label: 'What to do about it', text: info.owner, forYou: true },
        { label: 'What a buyer or insurer would see', text: seen, forYou: false },
      ];
    case 'seller':
      return [
        { label: 'What a buyer will see', text: seen, forYou: false },
        { label: 'What to do before you list', text: seller, forYou: true },
      ];
    case 'pro':
      return [
        { label: 'For a buyer client', text: info.buyer, forYou: false },
        { label: 'For an owner client', text: info.owner, forYou: false },
      ];
    default:
      return [
        { label: 'If you are buying', text: info.buyer, forYou: false },
        { label: 'If you own it', text: info.owner, forYou: false },
      ];
  }
}
