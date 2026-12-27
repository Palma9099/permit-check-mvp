import { afterEach, describe, expect, it, vi } from 'vitest';
import { miamiDadeAdapter } from '@/lib/counties/miami-dade-adapter';
import { monroeAdapter } from '@/lib/counties/monroe-adapter';
import { buildStatewideAdapter } from '@/lib/counties/statewide-adapter';
import { FL_COUNTY_DIRECTORY } from '@/lib/counties/portals';

const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
  vi.restoreAllMocks();
});

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('regression: 13417 SW 260 Ln Homestead', () => {
  it('resolves folio 30-6926-025-0070, 6 permits, and open case 20260245865', async () => {
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('GetAddress')) {
        return json({ MinimumPropertyInfos: [{ Strap: '30-6926-025-0070', SiteAddress: '13417 SW 260 LN' }] });
      }
      if (url.includes('GetPropertySearchByFolio')) {
        return json({
          PropertyInfo: { YearBuilt: 2006, BuildingHeatedArea: 1760, Municipality: 'UNINCORPORATED COUNTY', DORDescription: 'Single family' },
          OwnerInfos: [{ Name: 'YUNIER DAGOSTINI' }, { Name: 'BEATRIZ FEBLES' }],
          SiteAddress: [{ Address: '13417 SW 260 LN, UNINCORPORATED COUNTY, FL 33032-0000' }],
          MailingAddress: { Address1: '13417 SW 260 LN' },
        });
      }
      if (url.includes('miamidade_permit_data')) {
        return json({
          features: ['2027017089', '2027002257', '2027002274', '2027002273', '2026055786', '2026052842'].map((n) => ({
            attributes: { PermitNumber: n, ApplicationTypeDescription: n === '2026052842' ? 'FENCE' : 'ALTER', PermitIssuedDate: '2026-06-17', ContractorName: 'OWNER' },
          })),
        });
      }
      if (url.includes('MD_LandInformation/MapServer/1')) return json({ features: [] });
      if (url.includes('inspectionsData')) {
        return json({ features: [{ attributes: { permit_number: 2027017089, inspection_description: 'FINAL' } }] });
      }
      if (url.includes('BuildingViolation')) {
        return json({
          features: [{ attributes: { CASE_NUM: '20260245865', FOLIO: '3069260250070', OPEN_DATE: 1770440400000, CASE_TYPE: 'All Other Code Violations' } }],
        });
      }
      if (url.includes('CodeCompliance') || url.includes('Closed_Building') || url.includes('Energov') || url.includes('Open_Building')) {
        return json({ features: [] });
      }
      return json({ features: [] });
    }) as any;

    const r = await miamiDadeAdapter.run({
      address: '13417 SW 260 Ln, Homestead FL',
      zip: null,
      lat: 25.52,
      lng: -80.45,
      typedAddress: '13417 SW 260 Ln, Homestead FL',
    });
    expect(r.propertyBasics.prettyFolio).toBe('30-6926-025-0070');
    expect(r.permits).toHaveLength(6);
    expect(r.permits.every((p) => p.contractor === 'OWNER')).toBe(true);
    expect(r.codeCasesOpen.some((c) => c.caseNumber === '20260245865')).toBe(true);
    expect(r.inspectionCount).toBe(1);
    expect(r.propertyBasics.owner).toMatch(/BEATRIZ FEBLES/);
    expect(r.propertyBasics.mailingMatchesSite).toBe(true);
  });
});

describe('regression: 161 S Indies Dr Duck Key', () => {
  it('resolves 00380030-000000 and permit ENV-2025-0066 tied to LAND-JUN24-0009', async () => {
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('mcgis4.monroecounty-fl.gov')) {
        return json({
          features: [{
            attributes: {
              RECHAR: '00380030-000000',
              LOCATION: '161 S INDIES Dr',
              NAME: 'PEREZ CARLOS',
              KEYNAME: 'DUCK KEY',
              ADD1: '7370 NW 43rd St',
              CITY: 'Miami',
              STATE: 'FL',
              ZIP: '33166',
            },
            geometry: { rings: [[[-80.913, 24.768], [-80.912, 24.768], [-80.912, 24.769], [-80.913, 24.768]]] },
          }],
        });
      }
      if (url.includes('publicSectorRecordLists')) {
        return json({
          items: [{
            LnpRecordId: 'ENV-2025-0066',
            RecordType: 'Environmental-Landscaping Permit',
            Status: 'Completed',
            RecordStatusDescription: 'Completed',
            Description: 'ATF Land Clear and Fill to satisfy Code Case No. LAND-JUN24-0009',
            IssueDate: '2025-07-30T18:18:41.199+00:00',
            ParcelAddressAddress1: '161 S INDIES DRIVE',
            RecordParcel: [{ ParcelIdEntered: '00380030-000000' }],
          }],
        });
      }
      return json({});
    }) as any;

    const r = await monroeAdapter.run({
      address: '161 S Indies Dr, Duck Key FL',
      zip: null,
      lat: 24.7682,
      lng: -80.9132,
      typedAddress: '161 S Indies Dr, Duck Key FL',
    });
    expect(r.found).toBe(true);
    expect(r.propertyBasics.folio).toBe('00380030-000000');
    expect(r.permits.some((p) => p.permitNumber === 'ENV-2025-0066')).toBe(true);
    expect(r.codeCasesOpen.some((c) => c.caseNumber === 'LAND-JUN24-0009')).toBe(true);
  });
});

describe('regression: 1000 Coconut Creek Blvd', () => {
  it('does not return 3501 SW Davie Rd', async () => {
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('PARCEL_POLY_BCPA_TAXROLL') || url.includes('Florida_Statewide_Cadastral')) {
        return json({
          features: [{
            attributes: {
              FOLIO: '484232000050',
              ADDRESS_LINE_1: '3501 SW DAVIE RD',
              ADDRESS_LINE_2: 'DAVIE FL33314',
              CITY: 'DAVIE',
              ZIP: '33314',
              NAME_LINE_1: 'DIST BRD OF TRS BCC COMP OFF',
              SITUS_ZIP_CODE: 33066,
              ACTUAL_YEAR_BUILT: 1971,
              BLDG_TOT_SQ_FOOTAGE: 53815,
              CO_NO: 16,
              PARCEL_ID: '484232000050',
              PHY_ADDR1: '3501 SW DAVIE RD',
              PHY_CITY: 'DAVIE',
              OWN_NAME: 'DIST BRD OF TRS BCC COMP OFF',
            },
          }],
        });
      }
      return json({ features: [] });
    }) as any;

    const adapter = buildStatewideAdapter(FL_COUNTY_DIRECTORY['broward'], []);
    const r = await adapter.run({
      address: '1000 Coconut Creek Blvd, Coconut Creek FL 33066',
      zip: '33066',
      lat: 26.24306,
      lng: -80.17258,
      typedAddress: '1000 Coconut Creek Blvd, Coconut Creek FL 33066',
    });
    expect(r.found).toBe(false);
    expect(r.propertyBasics.siteAddress ?? '').not.toMatch(/3501 SW Davie/i);
    expect(r.notes.join(' ')).toMatch(/couldn't confirm this property/i);
  });
});
