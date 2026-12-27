import { describe, expect, it } from 'vitest';
import { addressesMatch, mailingMatchesSiteStreet, parseZip } from '@/lib/address-match';
import { formatMonroeRechar, monroeFolioVariants } from '@/lib/counties/monroe-parcels';
import { buildGlance } from '@/lib/glance';
import { computeReadiness } from '@/lib/readiness';
import { PRODUCTS, FREE_CHECK } from '@/lib/orders';
import { stripeCheckoutEnabled } from '@/lib/stripe-flag';
import type { DiagnosticReport } from '@/lib/types';

describe('ZIP is never the house number', () => {
  it('does not read 13417 as a ZIP', () => {
    expect(parseZip('13417 SW 260 Ln Homestead')).toBeNull();
    expect(parseZip('13417 SW 260 Ln, Homestead FL')).toBeNull();
  });
  it('reads a ZIP at the end or after the state', () => {
    expect(parseZip('13417 SW 260 Ln, Homestead FL 33032')).toBe('33032');
    expect(parseZip('1000 Coconut Creek Blvd, Coconut Creek FL 33066')).toBe('33066');
  });
});

describe('property match refuses a different street', () => {
  it('matches the Homestead house to itself', () => {
    expect(addressesMatch('13417 SW 260 Ln Homestead', '13417 SW 260 LN, UNINCORPORATED COUNTY, FL 33032')).toBe(true);
  });
  it('matches Duck Key Drive to Dr', () => {
    expect(addressesMatch('161 S Indies Dr Duck Key', '161 S INDIES Dr')).toBe(true);
  });
  it('does not match Coconut Creek Blvd to Davie Rd', () => {
    expect(addressesMatch('1000 Coconut Creek Blvd, Coconut Creek FL 33066', '3501 SW Davie Rd, Davie')).toBe(false);
  });
});

describe('mailing match uses the street only', () => {
  it('treats the same Homestead street as a match', () => {
    expect(mailingMatchesSiteStreet('13417 SW 260 LN', '13417 SW 260 LN, UNINCORPORATED COUNTY, FL 33032-0000')).toBe(true);
  });
});

describe('Monroe folio formats', () => {
  it('accepts dashed, compact, and 8-digit prefix forms', () => {
    expect(formatMonroeRechar('00380030-000000')).toBe('00380030-000000');
    expect(formatMonroeRechar('00380030000000')).toBe('00380030-000000');
    expect(formatMonroeRechar('00380030')).toBe('00380030-000000');
    expect(monroeFolioVariants('00380030-000000')).toEqual(expect.arrayContaining(['00380030-000000', '00380030000000', '00380030']));
  });
});

function stubReport(over: Partial<DiagnosticReport> = {}): DiagnosticReport {
  return {
    generatedAt: '2026-12-27T00:00:00.000Z',
    query: { address: '13417 SW 260 Ln', zip: null },
    property: {
      folio: '30-6926-025-0070',
      siteAddress: '13417 SW 260 LN',
      mailingAddress: '13417 SW 260 LN',
      mailingMatchesSite: true,
      owner: 'YUNIER DAGOSTINI & BEATRIZ FEBLES',
      subdivision: null,
      municipality: 'Unincorporated Miami-Dade County',
      unincorporatedConfirmed: true,
      yearBuilt: 2006,
      heatedArea: 1760,
      totalArea: 1760,
      lotSize: null,
      bedrooms: null,
      bathrooms: null,
      dorDescription: 'Single family',
      zoning: null,
      homesteadBaseYear: null,
      homesteadPercent: null,
      homesteadStatusText: '',
    },
    sales: [],
    extraFeatures: [],
    permitHistory: { totalSubjectPermits: 6, subjectPermits: [], totalInspections: 1, neighborPermitCount: 0, neighborByAddress: [] },
    codeEnforcement: { openCount: 1, closedPast5yCount: 6, openCases: [], closedCases: [], countyCodeChecked: true, cityCodeChecked: false, cityCodeSource: null },
    flags: { strong: [], medium: [], weak: [] },
    confidenceAssessment: [],
    insurance: { roofPermitYear: null, roofAgeYears: null, roofBasis: 'No roofing permit', band: 'aging', insurabilityNote: '', openingProtection: false, windMitNote: '', recommendations: [] },
    flood: { zone: 'AE', zoneSubtype: null, inSFHA: true, baseFloodElevationFt: null, summary: '', insuranceNote: '', fiftyPercentNote: null, source: 'FEMA', failureReason: null },
    recert: { applies: 'unlikely', buildingClass: 'single family', programs: [], timing: '', detail: '', recommendation: null },
    negotiation: null,
    nextSteps: [],
    dataSources: [],
    dataLimitations: [],
    ahj: { slug: 'fl-miami-dade', name: 'Miami-Dade', note: '' },
    county: { slug: 'fl-miami-dade', name: 'Miami-Dade County', tier: 'A', portals: { propertyAppraiser: null, buildingDept: null, codeEnforcement: null, historicalAerial: null }, scraperNote: '' },
    thenVsNow: {
      coordinates: { lat: 25.5, lng: -80.4 },
      satelliteImageUrl: null,
      contextSatelliteImageUrl: null,
      streetViewImages: [],
      streetViewUrl: '',
      streetViewTimelineUrl: '',
      mapsJsKey: null,
      historicalAerialUrl: null,
      satelliteUrl: '',
      parcelPolygon: null,
      parcelPolygonSource: '',
      visualChecklist: [],
      visualComparison: { performed: false, summary: '', observations: [], modelUsed: null, failureReason: null, thenCaptureDate: null, nowCaptureDate: null },
      historicalAerials: { then: null, now: null, allFrames: [], source: '', failureReason: null },
      historicalStreetView: { then: null, now: null, sides: [], allFrames: [], source: null, failureReason: null },
      userUploadedThen: null,
    },
    bottomLine: [],
    liens: { lines: [], checked: false, scope: '', county: 'miami-dade' },
    ...over,
  } as DiagnosticReport;
}

describe('honesty and deterministic scoring', () => {
  it('does not call an aging roof No concern', () => {
    const roof = buildGlance(stubReport()).find((g) => g.key === 'roof');
    expect(roof?.value).not.toBe('No concern');
    expect(roof?.tone).not.toBe('green');
  });

  it('does not score an aerial result that was not shown', () => {
    const hidden = stubReport();
    const shown = stubReport({
      thenVsNow: {
        ...stubReport().thenVsNow,
        visualComparison: {
          performed: true,
          summary: 'Driveway changed',
          observations: [{ area: 'Driveway', whatWeSaw: 'changed', vsPermitRecord: 'no permit', severity: 'flag' }],
          modelUsed: 'test',
          failureReason: null,
          thenCaptureDate: '2022',
          nowCaptureDate: '2026',
        },
      },
    });
    const a = computeReadiness(hidden);
    const b = computeReadiness(hidden);
    expect(a.score).toBe(b.score);
    expect(a.factors.find((f) => f.key === 'aerial')?.penalty).toBe(0);
    expect(computeReadiness(shown).factors.find((f) => f.key === 'aerial')?.penalty).toBeGreaterThan(0);
  });

  it('does not call unchecked liens a clear result', () => {
    const r = computeReadiness(stubReport({
      codeEnforcement: { openCount: 0, closedPast5yCount: 0, openCases: [], closedCases: [], countyCodeChecked: false, cityCodeChecked: false, cityCodeSource: null },
      liens: { lines: [], checked: false, scope: '', county: 'monroe' },
    }));
    const code = r.factors.find((f) => f.key === 'code');
    expect(code?.reason.toLowerCase()).toMatch(/not checked/);
  });
});

describe('approved prices stay behind the checkout flag', () => {
  it('lists the approved catalog', () => {
    expect(FREE_CHECK.cents).toBe(0);
    expect(PRODUCTS.buyer_report.cents).toBe(2900);
    expect(PRODUCTS.pro_report.cents).toBe(14900);
    expect(PRODUCTS.lien_search.cents).toBe(9900);
    expect(PRODUCTS.realtor_pack.cents).toBe(19900);
    expect(PRODUCTS.verified.cents).toBe(59900);
    expect(PRODUCTS.buyer_report.name).toBe('Buyer Report');
  });
  it('keeps checkout off unless the flag is true', () => {
    const prev = process.env.STRIPE_CHECKOUT_ENABLED;
    delete process.env.STRIPE_CHECKOUT_ENABLED;
    expect(stripeCheckoutEnabled()).toBe(false);
    process.env.STRIPE_CHECKOUT_ENABLED = 'true';
    expect(stripeCheckoutEnabled()).toBe(true);
    if (prev === undefined) delete process.env.STRIPE_CHECKOUT_ENABLED;
    else process.env.STRIPE_CHECKOUT_ENABLED = prev;
  });
});
