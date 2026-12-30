import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy Policy | Permit History Check',
  description:
    'How Palma Property Intelligence collects, uses, and stores information on the permit history check, including analytics, lead capture, uploaded photos, and payments.',
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-10 sm:py-14">
      <header className="rounded-2xl bg-gradient-to-br from-[#1f3864] to-[#0b1c38] px-6 py-9 text-white shadow-card sm:px-10">
        <div className="mb-3 text-[11px] font-semibold uppercase tracking-[0.22em] text-[#d9b46a]">
          Palma Property Intelligence
        </div>
        <h1 className="font-serif text-4xl font-semibold leading-tight sm:text-5xl">Privacy Policy</h1>
        <p className="mt-4 max-w-2xl text-base text-white/80">
          This policy describes how this permit history check collects and uses information.
          Last updated December 28, 2026.
        </p>
      </header>

      <article className="prose-section relative z-10 -mt-8 mx-3 rounded-xl border border-black/5 bg-card p-6 shadow-card sm:mx-6 sm:p-8">
        <p>
          Palma Building Solutions operates this tool at permit-check-mvp.vercel.app and related
          Palma domains. Questions, access requests, and deletion requests go to{' '}
          <a href="mailto:office@palma.llc" className="font-semibold text-[#1f3864] hover:underline">
            office@palma.llc
          </a>
          .
        </p>

        <h2>What we collect</h2>
        <p>Depending on how you use the tool, we collect:</p>
        <ul>
          <li>
            Property search details you enter, such as an address or folio, and the records report
            generated for that property.
          </li>
          <li>
            Contact details you submit. Unlocking the full report asks for an email and an optional
            phone number. The quote form can collect a name, email, phone, and message. A deep scan
            asks for an email so results can be sent when a county portal is slow. A lien search
            order can collect a name, company, email, phone, and closing date.
          </li>
          <li>
            Historical photos you upload, plus any year, date, or caption you add, so the report can
            compare an older facade photo with the current view.
          </li>
          <li>
            Payment and order details when you buy a paid report or search. Checkout is a one-time
            Stripe payment. Stripe collects card details. We receive the order information needed to
            fulfill the purchase, such as email, name, phone, product, and property.
          </li>
          <li>
            Usage data from Google Analytics and Meta Pixel, described below.
          </li>
        </ul>

        <h2>How reports and leads are stored</h2>
        <p>
          When the database is configured, every records check is saved in the Supabase table
          check_leads, including the property, score, findings, and the full report.
          Email and phone are added to that row when you unlock the full report. The same table can
          also store contact details from the quote form. Unlock and quote submissions are emailed
          to the office at office@palma.llc so staff can follow up about the property.
        </p>
        <p>
          Deep scan jobs store the email, address or folio, and scan result so the worker can finish
          the search and send the results. Finished lien searches store the client contact used to
          deliver the search.
        </p>

        <h2>Uploaded historical photos</h2>
        <p>
          An uploaded historical photo is sent to our server with the check. It is used as the older
          reference image in the report. When automated visual review is enabled, the photo is also
          sent to Anthropic so the model can compare it with current imagery. Because the photo is
          part of the report, it is stored with that report in check_leads when the
          database is configured. Upload a photo only if you have the right to share it.
        </p>

        <h2>Google Analytics</h2>
        <p>
          This site loads Google Analytics 4. Google may set cookies or similar identifiers and
          collect device, browser, and page-use information so we can see how the tool is used.
          Submitting the quote form can also send a lead event to Google Analytics. Google processes
          that data under its own terms.
        </p>

        <h2>Meta Pixel</h2>
        <p>
          This site loads the Meta Pixel. Meta may set cookies or similar identifiers and receive
          page-view events so we can measure visits and advertising. Meta processes that data under
          its own terms.
        </p>

        <h2>One-time payments</h2>
        <p>
          Paid products on this tool are one-time purchases, not subscriptions. When checkout is
          switched on, payment is processed by Stripe Checkout. We do not store full card numbers.
          Stripe may collect email, name, and phone to complete the payment and send a receipt. We
          use the paid order details to deliver the report or search and to notify the office.
        </p>

        <h2>Other service providers</h2>
        <p>
          We use service providers to run the tool, including Vercel for hosting, Supabase for stored
          checks and jobs, Resend for email, Google for address suggestions and map imagery, Stripe
          for payments, and Anthropic for optional visual review. County and public-record sources
          are queried to build the report. Those providers process information under their own
          terms.
        </p>

        <h2>How we use information</h2>
        <p>
          We use this information to run the check, unlock and deliver reports, process one-time
          payments, contact you about a property or order, measure site usage, and improve the tool.
        </p>

        <h2>Your choices</h2>
        <p>
          You can use the free summary without unlocking. Email is required to open the full report
          and PDF. Phone on the unlock form is optional. You can block cookies in your browser,
          which may limit analytics and advertising measurement.
        </p>
        <p>
          To ask what we hold, request a correction, or request deletion of your contact details,
          uploaded photo, or stored report, email{' '}
          <a href="mailto:office@palma.llc" className="font-semibold text-[#1f3864] hover:underline">
            office@palma.llc
          </a>
          . Include the email, phone, or property address you used so we can find the record. You
          can also call 305-393-0690.
        </p>

        <h2>Contact</h2>
        <p>
          Privacy and deletion requests:{' '}
          <a href="mailto:office@palma.llc" className="font-semibold text-[#1f3864] hover:underline">
            office@palma.llc
          </a>
          .
        </p>
        <p>
          <Link href="/" className="font-semibold text-[#1f3864] hover:underline">
            Back to the permit check
          </Link>
        </p>
      </article>
    </main>
  );
}
