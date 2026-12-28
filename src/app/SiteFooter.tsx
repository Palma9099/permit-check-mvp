import Link from 'next/link';

export default function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-black/10">
      <div className="mx-auto flex max-w-4xl flex-col gap-3 px-4 py-8 text-xs text-ink-muted sm:flex-row sm:items-start sm:justify-between">
        <p className="max-w-2xl">
          Records-level triage only. Not legal advice, not a final compliance
          determination. Always verify with the AHJ before acting.
        </p>
        <p className="shrink-0">
          <Link href="/privacy" className="font-semibold text-[#1f3864] hover:underline">
            Privacy
          </Link>
          {' · '}
          <a href="mailto:office@palma.llc" className="hover:underline">
            office@palma.llc
          </a>
        </p>
      </div>
    </footer>
  );
}
