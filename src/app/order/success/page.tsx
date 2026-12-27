import Link from 'next/link';

export default function OrderSuccessPage() {
  return (
    <main className="mx-auto max-w-xl px-4 py-16">
      <h1 className="font-serif text-3xl font-semibold text-ink">Order received</h1>
      <p className="mt-3 text-sm text-ink-soft">
        If payment went through, a receipt is on its way to the email entered at checkout.
        Buyer Reports are issued automatically. Pro Reports, lien searches, packs and Palma Verified
        are handled by Palma staff.
      </p>
      <Link href="/" className="mt-6 inline-block text-sm font-semibold text-[#1f3864] hover:underline">
        Back to the permit check
      </Link>
    </main>
  );
}
