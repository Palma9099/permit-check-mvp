// Monroe County permits from the free Oracle public-sector API.
//
// https://fa-ettl-saasfaprod1.fa.ocs.oraclecloud.com/fscmRestApi/resources/11.13.18.05/publicSectorRecordLists
// finder=RecordListSearchFinder;value=<address>&expand=RecordParcel
// Responses may be gzip; fetch decompresses them.

import type { CodeCase, Permit } from '../types';
import { fetchWithTimeout } from '../net';
import { addressesMatch } from '../address-match';

const BASE =
  'https://fa-ettl-saasfaprod1.fa.ocs.oraclecloud.com/fscmRestApi/resources/11.13.18.05/publicSectorRecordLists';

export interface MonroePermitPull {
  permits: Permit[];
  linkedCases: CodeCase[];
  checked: boolean;
  note: string | null;
}

function isoDate(v: unknown): string | null {
  const t = typeof v === 'string' ? v : '';
  if (!t) return null;
  const d = t.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

function codeCaseFromDescription(desc: string, permitId: string, issueDate: string | null): CodeCase | null {
  const m = desc.match(/code\s*case\s*(?:no\.?|number|#)?\s*[:.]?\s*([A-Z0-9][A-Z0-9-]{3,})/i);
  if (!m) return null;
  return {
    caseNumber: m[1].toUpperCase(),
    caseDate: issueDate,
    status: 'Linked from permit',
    problemDescription: `Named on permit ${permitId}: ${desc}`.slice(0, 240),
    lastAction: '',
    lien: '',
  };
}

function mapPermit(item: any): Permit {
  const parcel = Array.isArray(item?.RecordParcel) ? item.RecordParcel[0] : null;
  const status = String(item?.RecordStatusDescription || item?.Status || '').trim() || null;
  const issued = isoDate(item?.IssueDate);
  const expires = isoDate(item?.ExpirationDate);
  const bits = [status, issued ? `issued ${issued}` : null, expires ? `expires ${expires}` : null].filter(Boolean);
  return {
    permitNumber: item?.LnpRecordId ? String(item.LnpRecordId) : null,
    processNumber: item?.LnpRecordId ? String(item.LnpRecordId) : null,
    appType: item?.RecordType ? String(item.RecordType) : null,
    issueDate: issued,
    status: bits.join(', ') || status,
    estValue: typeof item?.Total === 'number' ? item.Total : null,
    contractor: item?.BusBusinessName || item?.PersonName || null,
    scope: [item?.Description, parcel?.ParcelIdEntered ? `parcel ${parcel.ParcelIdEntered}` : null]
      .filter(Boolean)
      .join(' - ') || null,
  };
}

async function search(value: string): Promise<any[]> {
  const url =
    `${BASE}?finder=${encodeURIComponent(`RecordListSearchFinder;value=${value}`)}` +
    `&expand=RecordParcel&limit=50`;
  const res = await fetchWithTimeout(url, {
    cache: 'no-store',
    timeoutMs: 15000,
    retries: 1,
    label: 'monroe-permits',
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`monroe permits HTTP ${res.status}`);
  const data: any = await res.json();
  return Array.isArray(data?.items) ? data.items : [];
}

function parcelOf(item: any): string | null {
  const rows = Array.isArray(item?.RecordParcel) ? item.RecordParcel : [];
  const id = rows[0]?.ParcelIdEntered;
  return id ? String(id) : null;
}

function addressOf(item: any): string {
  return String(item?.ParcelAddressAddress1 || '').trim();
}

export async function fetchMonroePermits(opts: {
  address?: string | null;
  parcelId?: string | null;
}): Promise<MonroePermitPull> {
  const queries: string[] = [];
  if (opts.address) {
    const street = opts.address.split(',')[0].trim();
    if (street) queries.push(street);
  }
  if (opts.parcelId) queries.push(opts.parcelId);

  if (queries.length === 0) {
    return { permits: [], linkedCases: [], checked: false, note: 'No Monroe address or parcel id to search.' };
  }

  try {
    const seen = new Set<string>();
    const items: any[] = [];
    for (const q of queries) {
      const rows = await search(q);
      for (const row of rows) {
        const id = String(row?.LnpRecordId ?? '');
        if (!id || seen.has(id)) continue;
        const parcelOk = !opts.parcelId || !parcelOf(row) || parcelOf(row) === opts.parcelId;
        const addrOk = !opts.address || !addressOf(row) || addressesMatch(opts.address, addressOf(row));
        if (!parcelOk && !addrOk) continue;
        if (opts.parcelId && parcelOf(row) && parcelOf(row) !== opts.parcelId) continue;
        seen.add(id);
        items.push(row);
      }
    }
    const permits = items.map(mapPermit);
    const linkedCases: CodeCase[] = [];
    for (const item of items) {
      const c = codeCaseFromDescription(String(item?.Description ?? ''), String(item?.LnpRecordId ?? ''), isoDate(item?.IssueDate));
      if (c) linkedCases.push(c);
    }
    return { permits, linkedCases, checked: true, note: null };
  } catch (err: any) {
    return {
      permits: [],
      linkedCases: [],
      checked: false,
      note: `Monroe permit records did not answer this run (${String(err?.message ?? err).slice(0, 120)}). "No permits" is not confirmed.`,
    };
  }
}
