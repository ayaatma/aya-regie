/**
 * `send-mail`, AyaRégie's third Supabase Edge Function, 2026-10-22.
 *
 *   POST { eventId, personKind, personKey, to, subject, body, reason, stepKey?, planning?, game? }
 *        with the régisseur's session
 *     →  200 { entry, game }   the `mail_log` row, sent or failed: a refusal by the mail server
 *                        (or by the game) is an answer, recorded, not an error of this function;
 *                        `game` the number the game gave, null when none was asked (game.ts)
 *     |  4xx/5xx { error }   nothing was sent; `logged` true when the failure is recorded anyway
 *
 * Sends one mail (a validation, a step of the follow-up, a free message) through the event's own
 * sending address when it has one (table mail_account, since 2026-11-02, see `account.ts`), else
 * through the association's mailbox (secrets SMTP_HOST, SMTP_USER, SMTP_PASSWORD, optional
 * SMTP_PORT, SMTP_FROM, SMTP_FROM_NAME, SMTP_REPLY_TO), and records it.
 * See `core.ts` for why, and `README.md` for the setup.
 *
 *   POST { action: 'game-code', eventId, personKind, personKey, to, stepKey, link }
 *     →  200 { game, error }   one person's game number, asked before any mail so the preview
 *                        shows the mail exactly as it will leave (2026-11-21); nothing is sent
 *
 *   POST { action: 'account-get' | 'account-save' | 'account-delete' | 'account-test', eventId, … }
 *     →  the event's sending address read, written (its password encrypted here), removed, or
 *        tried with a real mail and a look at the sender domain's SPF, DKIM and DMARC.
 *
 * THE ROW IS WRITTEN AS THE RÉGISSEUR, with their own token, so `sent_by` is who pressed the
 * button and row level security applies exactly as it does in the browser. The service_role key
 * is never used to reach the database: only, through HKDF, as the key that seals the passwords.
 */

import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

import {
  AccountError,
  DKIM_SELECTORS,
  dnsAdvice,
  domainOf,
  openPassword,
  parseAccount,
  publicAccount,
  sealPassword,
  settingsOf,
} from './account.ts';
import {
  explainSmtpError,
  gameRow,
  logRow,
  parseGameCodeRequest,
  parseSendRequest,
  RequestError,
  type GameCodeRequest,
  smtpSettings,
  type SendRequest,
  type SmtpSettings,
} from './core.ts';
import { fillGameCode, gameLinkFor, gameSettings, readGameAnswer, type GameAnswer } from './game.ts';
import { withAllowedOrigin } from '../_shared/cors.ts';

const cors = {
  'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
  'access-control-allow-methods': 'POST, OPTIONS',
};

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } });

Deno.serve(withAllowedOrigin(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json(405, { error: 'POST attendu.' });

  // The token passed to getUser explicitly: see the 2026-09-16 note in `../sheet-csv/index.ts`.
  const token = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '').trim();
  if (token === '') return json(401, { error: 'Connexion régisseur requise.' });
  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: who, error: whoError } = await supabase.auth.getUser(token);
  if (whoError || !who.user) {
    return json(401, { error: 'Connexion régisseur requise: la session a expiré, reconnectez-vous puis réessayez.' });
  }

  const raw: unknown = await request.json().catch(() => null);
  const secret = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  // ---- The event's sending address (2026-11-02) --------------------------------------------
  const action = raw !== null && typeof raw === 'object' ? String((raw as Record<string, unknown>).action ?? '') : '';
  if (action.startsWith('account-')) {
    const r = raw as Record<string, unknown>;
    const eventId = String(r.eventId ?? '');
    if (!/^[0-9a-f-]{36}$/i.test(eventId)) return json(400, { error: "Identifiant d'événement invalide." });
    const { data: row, error: readError } = await supabase.from('mail_account').select('*').eq('event_id', eventId).maybeSingle();
    if (readError) return json(500, { error: `Adresse d'envoi illisible (migration 59 appliquée ?) : ${readError.message}` });
    try {
      if (action === 'account-get') return json(200, { account: publicAccount(row) });
      if (action === 'account-delete') {
        const { error } = await supabase.from('mail_account').delete().eq('event_id', eventId);
        if (error) return json(500, { error: error.message });
        return json(200, { account: null });
      }
      const fields = parseAccount(r.account);
      const typed = typeof r.password === 'string' ? r.password : '';
      if (action === 'account-save') {
        if (typed === '' && !row) throw new AccountError('Le mot de passe de la boîte est demandé.');
        const sealed =
          typed === '' ? { cipher: String(row!.password_cipher), iv: String(row!.password_iv) } : await sealPassword(secret, typed);
        const { data: saved, error } = await supabase
          .from('mail_account')
          .upsert({
            event_id: eventId,
            host: fields.host,
            port: fields.port,
            user_name: fields.user,
            from_address: fields.from,
            from_name: fields.fromName,
            reply_to: fields.replyTo,
            password_cipher: sealed.cipher,
            password_iv: sealed.iv,
            updated_at: new Date().toISOString(),
            updated_by: who.user.id,
          })
          .select('*')
          .single();
        if (error) return json(500, { error: error.message });
        return json(200, { account: publicAccount(saved) });
      }
      if (action === 'account-test') {
        const to = String(r.to ?? '').trim();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new AccountError("L'adresse qui doit recevoir le test n'est pas une adresse.");
        const password =
          typed !== '' ? typed : row ? await openPassword(secret, String(row.password_cipher), String(row.password_iv)) : '';
        if (password === '') throw new AccountError('Le mot de passe de la boîte est demandé pour tester.');
        const dns = await checkDomain(domainOf(fields.from), fields.host);
        try {
          await deliver(settingsOf(fields, password), {
            to,
            subject: "Test de l'adresse d'envoi",
            body:
              `Ce message vient d'Aya Régie, envoyé par ${fields.host}:${fields.port} au nom de ${fields.from}.\n\n` +
              "S'il est arrivé dans les indésirables, voir les conseils affichés dans Réglages, Adresse d'envoi.",
          });
        } catch (cause) {
          return json(200, { ok: false, error: explainSmtpError(cause), dns });
        }
        return json(200, { ok: true, error: '', dns });
      }
      return json(400, { error: 'Action inconnue.' });
    } catch (cause) {
      if (cause instanceof AccountError) return json(400, { error: cause.message });
      throw cause;
    }
  }

  // ---- One person's game number, for the preview (2026-11-21) ---------------------------------
  // The window of a sending shows the mail as it will leave, number and link included. Only this
  // function holds the game's key, so the browser asks here; nothing is sent.
  if (action === 'game-code') {
    let ask: GameCodeRequest;
    try {
      ask = parseGameCodeRequest(raw);
    } catch (cause) {
      if (cause instanceof RequestError) return json(400, { error: cause.message });
      throw cause;
    }
    // Row level security on `event`: only a member of the event sees it, so only they get a number.
    const { data: event } = await supabase.from('event').select('id').eq('id', ask.eventId).maybeSingle();
    if (!event) return json(403, { error: "Cet événement n'est pas le vôtre." });
    const settings = gameSettings((name) => Deno.env.get(name));
    if ('missing' in settings) return json(503, { error: `Le jeu n'est pas configuré (secrets ${settings.missing.join(', ')} absents).` });
    const answer = await askGame(settings, ask.to);
    if (!answer.ok) return json(200, { game: null, error: answer.error.replace(/: aucun mail envoyé\.$/, '.') });
    const link = gameLinkFor(ask.link, answer.numero, ask.to);
    await keepGameRow(supabase, gameRow(ask, answer.numero, link));
    return json(200, { game: { numero: answer.numero, email: ask.to, link, isNew: answer.isNew }, error: '' });
  }

  let send: SendRequest;
  try {
    send = parseSendRequest(raw);
  } catch (cause) {
    if (cause instanceof RequestError) return json(400, { error: cause.message });
    throw cause;
  }

  // The event's own address when it has one, the function's secrets otherwise.
  let smtp: SmtpSettings;
  const { data: account } = await supabase.from('mail_account').select('*').eq('event_id', send.eventId).maybeSingle();
  if (account) {
    const fields = publicAccount(account)!;
    try {
      smtp = settingsOf(fields, await openPassword(secret, String(account.password_cipher), String(account.password_iv)));
    } catch (cause) {
      if (cause instanceof AccountError) return json(503, { error: cause.message });
      throw cause;
    }
  } else {
    const fallback = smtpSettings((name) => Deno.env.get(name));
    if ('missing' in fallback) {
      return json(503, {
        error: `La boîte d'envoi n'est pas configurée (secrets ${fallback.missing.join(', ')} absents, et pas d'adresse d'envoi dans Réglages).`,
      });
    }
    smtp = fallback;
  }

  let outcome: 'envoye' | 'echec' = 'envoye';
  let failure = '';

  // The game's number first, for the very address the mail goes to (see game.ts). No number, no
  // mail: the failure is recorded like a refusal of the mail server, and the same button retries.
  let game: { numero: string; email: string; link: string; isNew: boolean } | null = null;
  if (send.game) {
    const settings = gameSettings((name) => Deno.env.get(name));
    if ('missing' in settings) {
      return json(503, { error: `Le jeu n'est pas configuré (secrets ${settings.missing.join(', ')} absents): aucun mail envoyé.` });
    }
    const answer = await askGame(settings, send.to);
    if (answer.ok) {
      const link = gameLinkFor(send.game.link, answer.numero, send.to);
      game = { numero: answer.numero, email: send.to, link, isNew: answer.isNew };
      send = { ...send, subject: fillGameCode(send.subject, answer.numero, link), body: fillGameCode(send.body, answer.numero, link) };
      // The number exists in the game whatever the mail does next: kept, so the fiche and the
      // personal page show it. A row that cannot be written loses nothing the game does not still know.
      await keepGameRow(supabase, gameRow(send, answer.numero, link));
    } else {
      outcome = 'echec';
      failure = answer.error;
    }
  }

  if (outcome === 'envoye') {
    try {
      await deliver(smtp, send);
    } catch (cause) {
      outcome = 'echec';
      failure = explainSmtpError(cause);
    }
  }

  const { data: entry, error: logError } = await supabase
    .from('mail_log')
    .insert(logRow(send, outcome, failure))
    .select('id, person_kind, person_key, recipient, subject, outcome, error, reason, step_key, planning, sent_at')
    .single();
  if (logError) {
    // Sent (or not) but not recorded: say both, so the browser records it itself.
    return json(500, {
      error: `${outcome === 'envoye' ? 'Mail envoyé' : failure}, mais le journal des mails n'a pas pu être écrit: ${logError.message}`,
      sent: outcome === 'envoye',
      logged: false,
      game,
    });
  }
  return json(200, { entry, game });
}));

/** The game's number for one address (`ajouter`, idempotent: the same address gets the same number). */
async function askGame(settings: { url: string; key: string }, to: string): Promise<GameAnswer> {
  try {
    const response = await fetch(settings.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-qr-cle': settings.key },
      body: JSON.stringify({ action: 'ajouter', email: to }),
      signal: AbortSignal.timeout(15_000),
    });
    return readGameAnswer(response.status, await response.text());
  } catch (cause) {
    return { ok: false, error: `Le jeu ne répond pas (${cause instanceof Error ? cause.message : String(cause)}): aucun mail envoyé.` };
  }
}

/**
 * A `game_code` row, unless the very same one is already there: since 2026-11-21 the preview asks
 * before the sending does, and one number shown then sent must not make two rows.
 */
async function keepGameRow(supabase: ReturnType<typeof createClient>, row: ReturnType<typeof gameRow>): Promise<void> {
  const { data: same } = await supabase
    .from('game_code')
    .select('id')
    .eq('event_id', row.event_id)
    .eq('person_kind', row.person_kind)
    .eq('person_key', row.person_key)
    .eq('email', row.email)
    .eq('numero', row.numero)
    .eq('link', row.link)
    .eq('step_key', row.step_key)
    .limit(1);
  if (same && same.length > 0) return;
  await supabase.from('game_code').insert(row);
}

/** One mail through one account. Throws what nodemailer throws. */
async function deliver(smtp: SmtpSettings, mail: { to: string; subject: string; body: string }): Promise<void> {
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.port === 465,
    auth: { user: smtp.user, pass: smtp.password },
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 20_000,
  });
  await transport.sendMail({
    from: smtp.fromName ? { name: smtp.fromName, address: smtp.from } : smtp.from,
    to: mail.to,
    replyTo: smtp.replyTo || undefined,
    subject: mail.subject,
    text: mail.body,
  });
}

/** The TXT records of one name, through DNS over HTTPS; empty when none or when DNS cannot be asked. */
async function txtOf(name: string): Promise<string[]> {
  try {
    const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(5_000),
    });
    const answer = (await response.json()) as { Answer?: Array<{ type: number; data: string }> };
    return (answer.Answer ?? []).filter((a) => a.type === 16).map((a) => a.data.replace(/"\s*"/g, '').replace(/^"|"$/g, ''));
  } catch {
    return [];
  }
}

/** SPF, DKIM and DMARC of the sender domain, judged by `dnsAdvice`. */
async function checkDomain(domain: string, host: string) {
  if (domain === '') return [];
  const names = [domain, `_dmarc.${domain}`, ...DKIM_SELECTORS.map((sel) => `${sel}._domainkey.${domain}`)];
  const found = await Promise.all(names.map(async (name) => [name, await txtOf(name)] as const));
  return dnsAdvice(domain, host, new Map(found.filter(([, records]) => records.length > 0)));
}
