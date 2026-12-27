'use client';

import { useEffect, useState } from 'react';
import { startCheckout, type ProductKey } from '@/lib/orders';

interface Tier {
  key: string;
  name: string;
  label: string;
  description: string;
  turnaround: string;
  paid: boolean;
}

export default function PricingTable({
  recordToken,
  address,
}: {
  recordToken?: string | null;
  address?: string | null;
}) {
  const [enabled, setEnabled] = useState(false);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/pricing')
      .then((r) => r.json())
      .then((j) => {
        setEnabled(j?.checkoutEnabled === true);
        setTiers(Array.isArray(j?.tiers) ? j.tiers : []);
      })
      .catch(() => setEnabled(false));
  }, []);

  if (!enabled || tiers.length === 0) return null;

  async function buy(key: string) {
    if (key === 'free_check') return;
    setBusy(key);
    const ok = await startCheckout({
      product: key as ProductKey,
      record: recordToken ?? undefined,
      address: address ?? undefined,
      returnPath: window.location.pathname + window.location.search,
    });
    if (!ok) setBusy(null);
  }

  return (
    <section className="mt-8 rounded-2xl bg-white px-5 py-6 ring-1 ring-black/10">
      <h2 className="font-serif text-2xl font-semibold text-ink">Reports and searches</h2>
      <p className="mt-1 text-sm text-ink-soft">Prices approved for this product. Checkout stays off until it is switched on.</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        {tiers.map((t) => (
          <div key={t.key} className="rounded-xl border border-black/10 px-4 py-4">
            <div className="flex items-baseline justify-between gap-3">
              <div className="font-semibold text-ink">{t.name}</div>
              <div className="text-sm font-semibold text-[#1f3864]">{t.label}</div>
            </div>
            <p className="mt-2 text-sm text-ink-soft">{t.description}</p>
            <p className="mt-1 text-xs text-ink-muted">{t.turnaround}</p>
            {t.paid && (
              <button
                type="button"
                onClick={() => buy(t.key)}
                disabled={busy !== null}
                className="mt-3 rounded-full bg-[#1f3864] px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-60"
              >
                {busy === t.key ? 'Opening checkout…' : `Buy ${t.name}`}
              </button>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
