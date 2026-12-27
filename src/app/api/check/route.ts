import { NextRequest, NextResponse } from 'next/server';
import { runDiagnostic } from '@/lib/orchestrator';
import { saveCheckLead } from '@/lib/leads';
import { buildCheckSummary } from '@/lib/check-summary';
import type { UserUploadedThen } from '@/lib/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;

// 6 MB cap on the uploaded historical photo. Vercel serverless function body
// limit is around 4.5 MB by default; we keep client-side scaling under that.
const MAX_USER_PHOTO_BYTES = 6 * 1024 * 1024;

export async function POST(req: NextRequest) {
  let body: {
    address?: string;
    folio?: string;
    userThenPhoto?: UserUploadedThen | null;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: 'Body must be JSON of shape { address?: string; folio?: string; userThenPhoto?: { dataUrl, captureDate?, caption? } }' },
      { status: 400 },
    );
  }
  if (!body.address && !body.folio) {
    return NextResponse.json(
      { error: 'Provide either an address or a folio.' },
      { status: 400 },
    );
  }
  // Validate the uploaded photo if present.
  let userThenPhoto: UserUploadedThen | null = null;
  if (body.userThenPhoto?.dataUrl) {
    const url = body.userThenPhoto.dataUrl;
    if (!/^data:image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(url)) {
      return NextResponse.json(
        { error: 'userThenPhoto.dataUrl must be a base64 image data URL (jpeg/png/webp/gif).' },
        { status: 400 },
      );
    }
    if (url.length > MAX_USER_PHOTO_BYTES) {
      return NextResponse.json(
        { error: `Uploaded photo too large (>${Math.floor(MAX_USER_PHOTO_BYTES / 1024 / 1024)} MB after base64 encoding). Try a smaller image.` },
        { status: 413 },
      );
    }
    userThenPhoto = {
      dataUrl: url,
      captureDate: body.userThenPhoto.captureDate ?? null,
      caption: body.userThenPhoto.caption ?? null,
    };
  }
  try {
    const report = await runDiagnostic({
      address: body.address,
      folio: body.folio,
      userThenPhoto,
    });
    const checkId = await saveCheckLead({ report, unlocked: false });
    report.checkId = checkId;
    return NextResponse.json({ ...report, summary: buildCheckSummary(report), locked: true });
  } catch (err: any) {
    // Log the real error server-side for debugging; never leak stack traces or
    // internal messages to the client.
    const raw = String(err?.message ?? err);
    console.error('[api/check] runDiagnostic failed:', raw);

    // Distinguish "we couldn't locate this property" (a user-actionable 422)
    // from an actual server fault (500). Geocode returning nothing is by far
    // the most common cause and shouldn't read like the app broke.
    const looksLikeUnconfirmed = /couldn't confirm this property/i.test(raw);
    if (looksLikeUnconfirmed) {
      return NextResponse.json(
        {
          error:
            "We couldn't confirm this property. The closest record is a different address, so no report was issued. Double-check the street address, or enter the county folio number directly.",
        },
        { status: 422 },
      );
    }
    const looksLikeNotFound =
      /geocode|could not (?:locate|find|determine)|no results|not found|address/i.test(raw);
    if (looksLikeNotFound) {
      return NextResponse.json(
        {
          error:
            "We couldn't locate that property. Double-check the street address and ZIP, or enter the county folio number directly.",
        },
        { status: 422 },
      );
    }
    return NextResponse.json(
      {
        error:
          "Something went wrong pulling the records for this property. This is usually temporary - please try again in a moment, or call 305-393-0690 and we'll run it for you.",
      },
      { status: 500 },
    );
  }
}

export async function GET() {
  return NextResponse.json({
    ok: true,
    usage: 'POST { address?: string; folio?: string }',
  });
}
