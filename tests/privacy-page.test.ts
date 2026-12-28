import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (rel: string) => readFileSync(resolve(__dirname, '..', rel), 'utf8');

describe('privacy page disclosures', () => {
  const page = read('src/app/privacy/page.tsx');

  it('names the live collection points the tool actually uses', () => {
    expect(page).toContain('Google Analytics');
    expect(page).toContain('Meta Pixel');
    expect(page).toContain('check_leads');
    expect(page).toContain('email');
    expect(page).toContain('phone');
    expect(page).toContain('Historical photos');
    expect(page).toContain('one-time');
    expect(page).toContain('Stripe');
    expect(page).toContain('office@palma.llc');
  });
});

describe('privacy links', () => {
  it('puts Privacy in the site footer', () => {
    const footer = read('src/app/SiteFooter.tsx');
    const layout = read('src/app/layout.tsx');
    expect(footer).toContain('href="/privacy"');
    expect(layout).toContain('SiteFooter');
  });

  it('links Privacy near the unlock and upload forms', () => {
    expect(read('src/app/UnlockGate.tsx')).toContain('href="/privacy"');
    expect(read('src/app/page.tsx')).toContain('href="/privacy"');
  });
});
