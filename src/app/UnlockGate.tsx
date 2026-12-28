'use client';

import { useState } from 'react';
import type { DiagnosticReport } from '@/lib/types';
import type { Persona } from '@/lib/persona';

export default function UnlockGate({
  report,
  role,
  onUnlocked,
  onUnlockEmail,
}: {
  report: DiagnosticReport;
  role: Persona | null;
  onUnlocked: (report: DiagnosticReport) => void;
  onUnlockEmail?: (email: string) => void;
}) {
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setErr('');
    if (!/.+@.+\..+/.test(email.trim())) {
      setErr('Enter a valid email to unlock the full report and PDF.');
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/unlock', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          phone: phone.trim(),
          role,
          checkId: report.checkId,
          report,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setErr(data?.error || 'Could not unlock. Please try again.');
        return;
      }
      onUnlockEmail?.(email.trim());
      onUnlocked((data.report as DiagnosticReport) ?? report);
    } catch {
      setErr('Network error. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 rounded-2xl bg-[#0d1b33] px-6 py-6 text-white">
      <h2 className="font-serif text-2xl font-semibold !text-white">Email me the full report and PDF</h2>
      <p className="mt-2 text-sm !text-white/85">
        The summary above is free. Enter an email to open the permit list, aerial findings, fix path and PDF.
      </p>
      <form onSubmit={submit} className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <input
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          type="email"
          placeholder="Email"
          className="rounded-md px-3 py-2.5 text-sm text-[#102447]"
        />
        <input
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          type="tel"
          placeholder="Phone (optional)"
          className="rounded-md px-3 py-2.5 text-sm text-[#102447]"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-white px-4 py-2.5 text-sm font-semibold text-[#102447] disabled:opacity-60"
        >
          {busy ? 'Unlocking…' : 'Unlock full report'}
        </button>
      </form>
      {err && <p className="mt-2 text-sm !text-amber-200">{err}</p>}
      <p className="mt-3 text-xs !text-white/70">
        Email and optional phone are stored so we can send the report and follow up.{' '}
        <a href="/privacy" className="underline !text-white">
          Privacy Policy
        </a>
      </p>
    </section>
  );
}
