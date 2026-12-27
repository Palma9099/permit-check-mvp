import type { DiagnosticReport } from './types';
import { computeReadiness } from './readiness';
import { buildGlance } from './glance';

export interface CheckSummary {
  matchedAddress: string | null;
  folio: string | null;
  permitCount: number;
  openOrExpiredPermits: number;
  openCodeCases: number | null;
  codeChecked: boolean;
  floodZone: string | null;
  roofSignal: string;
  score: number;
  bandLabel: string;
}

export function buildCheckSummary(r: DiagnosticReport): CheckSummary {
  const rd = r.readiness ?? computeReadiness(r);
  const glance = Object.fromEntries(buildGlance(r).map((g) => [g.key, g]));
  const permits = r.permitHistory.subjectPermits;
  const openOrExpired = permits.filter((p) => /open|expired/i.test(p.status ?? '')).length;
  const codeChecked = r.codeEnforcement.countyCodeChecked === true || r.codeEnforcement.cityCodeChecked === true;
  return {
    matchedAddress: r.property.siteAddress,
    folio: r.property.folio,
    permitCount: r.permitHistory.totalSubjectPermits,
    openOrExpiredPermits: openOrExpired,
    openCodeCases: codeChecked ? r.codeEnforcement.openCount : null,
    codeChecked,
    floodZone: r.flood?.zone ?? null,
    roofSignal: glance.roof?.value ?? 'Unknown',
    score: rd.score,
    bandLabel: rd.bandLabel,
  };
}
