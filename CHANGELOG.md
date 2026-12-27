# Changelog

## v2 accuracy and funnel foundation (Dec 27, 2026)

Branch only. Not deployed. Live payments stay off.

### Property matching
- ZIP is parsed from the end of the address or after the state, so house number 13417 is no longer treated as ZIP 13417.
- Monroe parcels come from the free county map (`Parcels/MapServer/0`, fields RECHAR, LOCATION, NAME). Folio search accepts `00380030-000000`, `00380030000000`, and `00380030`.
- After a match, the returned site address must share the searched house number and street. A different property is refused with "couldn't confirm this property".

### Monroe permits
- Permits are read from the free Oracle `publicSectorRecordLists` API, including after-the-fact permits and code-case numbers named in the description.

### Scoring and honesty
- Aerial crops use the parcel interior, and the vision cache is keyed by folio and aerial years, so address and folio searches of the same house agree.
- An aerial AI result does not change the score unless the comparison is shown.
- Roof glance no longer says "No concern" for an aging or unknown roof.
- Unchecked code or lien sources say they were not checked.
- Inspection counts come from county inspection rows keyed by permit number.
- Contractor OWNER is labeled owner-builder / self-permitted.
- Coverage copy no longer claims live permits for all 67 Florida counties.

### Funnel
- Free instant summary stays ungated.
- Email unlocks full detail and the PDF.
- Every check and unlock is saved to Supabase `check_leads` when the database is configured, and the office is still notified.
- Report CTA still requests a PBS fix-path quote.

### Pricing (approved, checkout off)
- Free Check $0
- Buyer Report $29 (replaces Palma Checked $5.99)
- Pro Report $149
- Lien Search $99
- Realtor / investor pack $199 for 10 co-branded reports
- Palma Verified $599

Stripe checkout and the pricing UI stay behind `STRIPE_CHECKOUT_ENABLED`, which is off. No live charges.

### Before / after on the three test addresses

**13417 SW 260 Ln, Homestead**
- Before: folio 30-6926-025-0070 and 6 permits, but the banner said ZIP 13417; mailing match was false; inspections showed 0; contractor OWNER was not labeled; score moved from 62 to 70 between address and folio search.
- After: same folio, 6 permits, open case 20260245865, both owners, mailing match on the street, inspection count from county rows, owner-builder label, no false ZIP warning.

**161 S Indies Dr, Duck Key**
- Before: folio null, "could not resolve a Monroe County parcel", zero permits, score 60.
- After: parcel 00380030-000000, owner PEREZ CARLOS, permit ENV-2025-0066 tied to code case LAND-JUN24-0009.

**1000 Coconut Creek Blvd, Coconut Creek**
- Before: returned folio 484232000050 at 3501 SW Davie Rd with no warning.
- After: refused with "couldn't confirm this property".
