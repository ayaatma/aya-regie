# send-mail

Sends one validation mail (« ton inscription est validée ») through the association's mailbox, and
records it in the table `mail_log`. Why and how: `core.ts` (the pure part, tested in
`tools/src/send-mail.test.ts`) and `index.ts` (HTTP, the régisseur's session check, SMTP).

The message itself is written in the browser from the event's templates (Réglages > Mails de
validation); this function never reads the plan.

## One-time setup

1. **Database**: the table `mail_log` and the new columns come with the migration
   `db/migrations/2026-10-22_registration_validation.sql` (`npm run migrate -- --apply` in `tools/`).
2. **Secrets**, in Supabase (Edge Functions > Secrets, or `npx supabase secrets set NAME=value`):

   | Name             | Value                                                                 |
   |------------------|-----------------------------------------------------------------------|
   | `SMTP_HOST`      | the mail server, `ssl0.ovh.net` for an OVH mailbox                    |
   | `SMTP_USER`      | the mailbox's full address                                            |
   | `SMTP_PASSWORD`  | its password                                                          |
   | `SMTP_PORT`      | optional, `465` by default (Supabase refuses outgoing 25 and 587)     |
   | `SMTP_FROM`      | optional, the sender address, the mailbox by default (OVH insists)    |
   | `SMTP_FROM_NAME` | optional, the name shown as sender, e.g. the association's            |
   | `SMTP_REPLY_TO`  | optional, where answers go when not to the mailbox                    |

   The same mailbox as the login links (Authentication > SMTP Settings) works. Nothing of this goes
   in the repository.

   **Game code** (since 2026-10-25, optional): a step whose text holds `{numero_jeu}` or
   `{lien_jeu}` asks a partner game for a number at the moment it sends (see `game.ts`). It needs
   two more secrets; without them such a step is refused, and every other mail still leaves.

   | Name           | Value                                                                    |
   |----------------|--------------------------------------------------------------------------|
   | `GAME_API_URL` | the game's endpoint, given by the game's author                             |
   | `GAME_API_KEY` | the key the game's author handed over, sent as `X-QR-Cle`                |

   The table `game_code` comes with `db/migrations/2026-10-25_game_code.sql`.
3. **Deploy**, from the repository root:

   ```
   npx supabase functions deploy send-mail --remote=<ref>
   ```

Until this is done, validating somebody still works; the mail is recorded as failed with the
reason, and « Renvoyer le mail » on the fiche tries again.

## The event's own sending address (since 2026-11-02)

Réglages > Adresse d'envoi lets a régisseur give an event its own SMTP account (OVH, Gmail or any
server on port 465), test it with a real mail and read the sender domain's SPF, DKIM and DMARC
with advice. Nothing to do in Supabase beyond:

1. migration 59 (`db/migrations/2026-11-02_mail_account_and_pages.sql`), which creates `mail_account`;
2. redeploying this function (`npx supabase functions deploy send-mail`).

The password is encrypted here (AES-GCM) with a key derived from `SUPABASE_SERVICE_ROLE_KEY`,
which Supabase gives every function: no secret to add. Rotating that key makes the stored
passwords unreadable; the function then says to type the password again in Réglages. An event with
no row in `mail_account` keeps sending through the `SMTP_*` secrets above.
