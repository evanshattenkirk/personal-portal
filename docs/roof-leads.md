# Roof Leads (/roofs)

A private page for the lead-pack business: packs by county, the companies to
call about them, and the sales.

**This repository is public. Never commit an import file, a lead, or a real
company from the call list.** Real records live only in Supabase. The demo
fixtures in `src/lib/roofs-demo.ts` are fictional.

## Setup

1. Run `supabase/migrations/0013_roof_leads.sql` in the Supabase SQL editor.
   Until it runs, `/roofs` shows a notice and the rest of the portal is
   unaffected. It only adds tables, with the same owner-only rules as the rest.
2. Open `/roofs`, choose Import and pick `portal_import.json`.

No new environment variables or tokens are needed.

## How it behaves

- **Packs** are draft, on hold or ready. Only a ready pack with leads can be
  sold, and to one buyer at a time until its exclusive period ends.
- **Sales** go agreed, paid, delivered. The buyer's file unlocks at paid, and
  the exclusive period starts that day. A refund, or cancelling an unpaid
  sale, puts the pack back up for sale.
- **Calls**: logging an outcome sets the next follow-up (voicemail 2 days,
  sample 1 day, not now 30 days, moved off weekends). Today lists what's due,
  then companies never called in counties that have a pack to sell.

## Imports

`{ "version": 1, "packs": [{ …pack, "leads": [...] }], "roofers": [...] }`,
with the field names in `src/lib/roofs-records.ts`. The whole file is checked
before anything is saved. Importing again is safe:

- Research fields are refreshed, except any field changed by hand on the page
  (the row's `edited` list).
- Call status, follow-ups and notes never come from the file.
- A pack's leads are replaced by the ones in the file. Old leads are removed
  only after every new one is saved. A pack with no `leads` field keeps the
  leads it has; anything there that isn't a list is refused.
- A pack someone has agreed to buy keeps the leads it was sold with.
- Packs and companies missing from the file are left alone.

## Code map

- `src/lib/roofs.ts`: types and the pure rules (what can be sold, sale steps,
  follow-ups, the buyer's CSV). Tested in `tests/roofs.test.ts`.
- `src/lib/roofs-records.ts`: field lists, validation, row mapping, merging.
- `src/lib/roofs-data.ts` and `src/app/roof-actions.ts`: owner-only reads and
  writes. Leads load one pack at a time.
- `src/components/RoofLeads.tsx`: the page.
