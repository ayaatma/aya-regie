# person-photo

The photos of the personal page (`/?code=`), for somebody with an access code and no account:
their own photo, which they send and frame themselves, and the photos of the people the page
shows them (same créneaux, responsables). Why and how: `index.ts`; the pure part is `core.ts`,
tested in `tools/src/person-photo.test.ts`.

## Setup

1. **Database**: `photo_scope` and the photo hashes come with the migration
   `db/migrations/2026-10-26_personal_page.sql` (`npm run migrate -- --apply` in `tools/`).
2. **Deploy**, from the repository root:

   ```
   npx supabase functions deploy person-photo --remote=<ref>
   ```

It uses the `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` every Edge
Function receives; no secret to add. The service key only touches the bucket `photos`, after
Postgres has said what the code may see.
