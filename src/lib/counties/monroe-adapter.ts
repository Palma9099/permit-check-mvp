// Monroe County adapter: parcel from the free MapServer, permits from the
// free Oracle public-sector API. Code cases are not published as a queryable
// county layer, so a linked case named on a permit is shown, and the report
// still says county code records were not independently searched.

import type { AdapterResult, CountyAdapter } from './types';
import { emptyResult } from './types';
import {
  monroeHitToParcel,
  monroeParcelByAddress,
  monroeParcelByPoint,
  monroeParcelByRechar,
} from './monroe-parcels';
import { fetchMonroePermits } from './monroe-permits';
import { addressesMatch } from '../address-match';
import { mailingMatchesSiteStreet } from '../address-match';

const SOURCES = [
  'Monroe County GIS Parcels MapServer (RECHAR, LOCATION, NAME)',
  'Monroe County Oracle publicSectorRecordLists (permits, status, parcel, linked code-case numbers)',
];

export const monroeAdapter: CountyAdapter = {
  slug: 'fl-monroe',
  name: 'Monroe County',
  tier: 'A',
  async run({ address, lat, lng, typedAddress }): Promise<AdapterResult> {
    const typed = (typedAddress || address || '').trim();
    let hit =
      (typed ? await monroeParcelByAddress(typed).catch(() => null) : null) ??
      (await monroeParcelByPoint(lat, lng).catch(() => null));

    if (hit && typed && hit.location && !addressesMatch(typed, hit.location)) {
      hit = null;
    }

    if (!hit) {
      return emptyResult(SOURCES, [
        `We couldn't confirm this property. The Monroe County parcel map did not return a matching house number and street for "${typed || address}".`,
      ]);
    }

    const parcel = monroeHitToParcel(hit);
    const permits = await fetchMonroePermits({
      address: hit.location || typed,
      parcelId: hit.rechar,
    });

    const mailMatch = mailingMatchesSiteStreet(parcel.mailingAddress, parcel.siteAddress);

    return {
      found: true,
      // Linked cases named on a permit are not a county code-case search.
      codeCasesChecked: false,
      propertyBasics: {
        folio: parcel.parcelId,
        prettyFolio: parcel.parcelId,
        siteAddress: parcel.siteAddress,
        mailingAddress: parcel.mailingAddress,
        mailingMatchesSite: mailMatch,
        owner: parcel.owner,
        subdivision: parcel.legal,
        municipality: null,
        yearBuilt: parcel.yearBuilt,
        heatedArea: parcel.livingArea,
        totalArea: parcel.livingArea,
        lotSize: parcel.landSqft,
        bedrooms: null,
        bathrooms: null,
        dorDescription: parcel.dorUseDescription,
        zoning: null,
        homesteadBaseYear: null,
        homesteadPercent: null,
        homesteadStatusText: parcel.homesteadStatusText,
        paRecordUrl: parcel.paRecordUrl ?? null,
      },
      sales: parcel.sales,
      extraFeatures: [],
      permits: permits.permits,
      inspectionCount: null,
      neighborPermitTotal: null,
      neighborByAddress: [],
      codeCasesOpen: permits.linkedCases,
      codeCasesClosedPast5: [],
      sourcesTried: SOURCES,
      notes: [
        permits.checked
          ? `Monroe permits were read from the county public-sector API (${permits.permits.length} record${permits.permits.length === 1 ? '' : 's'}).`
          : permits.note ?? 'Monroe permit records were not checked.',
        'Monroe County code-case records are not published as a queryable layer. A case number named on a permit is shown; that is not a full code search.',
        'Inspection counts are not published on the Monroe permit list used here.',
      ],
      candidates: [],
    };
  },
};

export async function monroeResolveFolio(folio: string) {
  return monroeParcelByRechar(folio);
}
