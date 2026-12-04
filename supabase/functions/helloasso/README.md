# helloasso

Suivi > Ventes: links one event to its association's HelloAsso account, lists the account's forms,
and copies the sales of the forms chosen into `sale_item`, with no personal data. Why and how:
`index.ts` (who may call it, what is kept) and `core.ts` (the pure part, tested in
`tools/src/sales.test.ts`).

Needs migration 74 (`db/migrations/2026-11-17_sales.sql`).

## Keys

None in the function's environment. The régie types the client id and secret of THEIR association
in Suivi > Ventes; they are kept per event in `private.helloasso_link`, which only this function
reads, with the service key, after the database confirmed the caller writes that event. Secrets set
earlier in the project's environment (HELLO_ASSO_CLIENT_ID, HELLO_ASSO_SECRET) are not read: delete
them once the keys are typed in the tool.

## Deploy

From the repository root:

```
npx supabase functions deploy helloasso --remote=<ref>
```

JWT verification stays on (the default).
