// HTTPS fetch for Monroe County GIS.
//
// The county parcel MapServer does not send its DigiCert intermediate, so
// Node's default trust store cannot verify the leaf. We add that one
// intermediate and still verify the chain and the hostname. Tests stub
// global fetch, so this helper uses global fetch when it has been replaced.

import https from 'node:https';
import tls from 'node:tls';
import { DIGICERT_G2_TLS_INTERMEDIATE_PEM } from './certs/digicert-g2-intermediate';

const agent = new https.Agent({
  ca: [...tls.rootCertificates, DIGICERT_G2_TLS_INTERMEDIATE_PEM],
});

function httpsGet(url: string, timeoutMs: number): Promise<Response> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent, timeout: timeoutMs }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on('end', () => {
        const body = Buffer.concat(chunks);
        resolve(
          new Response(body, {
            status: res.statusCode ?? 0,
            headers: res.headers as HeadersInit,
          }),
        );
      });
    });
    req.on('timeout', () => {
      req.destroy();
      reject(new Error(`[monroe] timeout after ${timeoutMs}ms`));
    });
    req.on('error', reject);
  });
}

export async function monroeFetch(
  url: string,
  opts: { timeoutMs?: number; label?: string } = {},
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 12000;
  try {
    return await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  } catch (err: any) {
    const msg = String(err?.cause?.code ?? err?.code ?? err?.cause?.message ?? err?.message ?? err);
    if (!/UNABLE_TO_VERIFY|CERT|unable to verify/i.test(msg)) throw err;
    return httpsGet(url, timeoutMs);
  }
}

export async function monroeJson(url: string, label = 'monroe'): Promise<any> {
  const res = await monroeFetch(url, { timeoutMs: 12000, label });
  if (!res.ok) throw new Error(`[${label}] HTTP ${res.status}`);
  return res.json();
}
