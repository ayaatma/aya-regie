/**
 * Who sees what, as each account, on the live database: the access check of migration 66
 * (2026-11-17, per-event membership). See .claude/memory/project_security_plan.md.
 *
 *   npm run access-check                         the database as it is
 *   npm run access-check -- --with <file.sql>    a migration of db/migrations applied first
 *
 * EVERYTHING HAPPENS IN ONE TRANSACTION THAT IS ROLLED BACK. Nothing it does is kept: not the
 * migration given with --with, not the test event it creates, not the save it makes. It still
 * runs against the real base, so the save of the real plan holds the event's rows for a few
 * seconds: a régisseur saving at that moment waits, nobody loses anything.
 *
 * It impersonates accounts the way PostgREST does (`set local role authenticated` and the JWT
 * claims), so no password is needed and every policy is the real one:
 *   - an account that is a member of nothing sees no row of any table, no photo, no plan, and
 *     every write function refuses it;
 *   - each real account still sees every row it may (the journal: the event's rows plus its own
 *     rows written before an event was open);
 *   - a save of the real plan, unchanged, passes the policies and leaves the same row counts;
 *   - an event created by account 1 is invisible to account 2 until invited, a régie member
 *     cannot delete it nor manage its access, and an event never loses its last admin;
 *   - the anonymous key reaches none of the new functions.
 * Read ÉCHEC as a door to close before deploying, not as a flaky test.
 *
 * Needs the same connection as `npm run migrate` (.env.deploy.local at the repository root).
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const withAt = process.argv.indexOf('--with');
const migration = withAt >= 0 ? process.argv[withAt + 1] ?? '' : '';
const envPath = join(root, '.env.deploy.local');
if (!existsSync(envPath)) throw new Error(`Fichier absent: ${envPath} (le même que pour npm run migrate).`);
const url = (/^SUPABASE_DB_URLs*=s*(.*)$/m.exec(readFileSync(envPath, 'utf8'))?.[1] ?? '').trim().replace(/^["']|["']$/g, '');
const c = new pg.Client({
  connectionString: url,
  ssl: { ca: readFileSync(join(here, '..', 'supabase-ca.crt'), 'utf8'), rejectUnauthorized: true, servername: new URL(url).hostname },
});
await c.connect();
const ok = (m: string) => console.log('  ok   ' + m);
const bad = (m: string) => { console.log('ÉCHEC ' + m); process.exitCode = 1; };
const STRANGER = '11111111-1111-4111-8111-111111111111';
const as = async (sub: string | null) => {
  await c.query('reset role');
  if (sub === null) return;
  await c.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify({ sub, role: 'authenticated' })]);
  await c.query('set local role authenticated');
};
const expectError = async (label: string, sql: string, params: unknown[] = [], pattern = /./) => {
  await c.query('savepoint s');
  try { await c.query(sql, params); bad(label + ': aucune erreur'); }
  catch (e) { (pattern.test((e as Error).message) ? ok : bad)(label + ': ' + (e as Error).message); }
  await c.query('rollback to savepoint s');
};
const count = async (sql: string, params: unknown[] = []) => (await c.query(sql, params)).rows[0].n as number;
try {
  await c.query('begin');
  await c.query(`set local lock_timeout = '5s'`);
  await c.query(`set local statement_timeout = '90s'`);
  if (migration !== '') {
    const t0 = Date.now();
    const file = existsSync(migration) ? migration : join(root, 'db', 'migrations', migration);
    await c.query(readFileSync(file, 'utf8'));
    ok(`${migration} exécutée (puis annulée) en ${Date.now() - t0} ms`);
  }
  const users = (await c.query('select id from auth.users order by created_at')).rows.map((r) => r.id as string);
  const ev = (await c.query('select id, version, plan_format from event')).rows[0];
  const members = await count('select count(*)::int n from event_member');
  (members === users.length ? ok : bad)(`${members} membres pour ${users.length} comptes`);
  const tables = (await c.query(`select tablename from pg_tables where schemaname='public' and tablename not in ('schema_migration','app_setting') order by 1`)).rows.map((r) => r.tablename as string);

  // A stranger: an authenticated token of nobody who is a member.
  await as(STRANGER);
  const seen: string[] = [];
  for (const t of tables) { const n = await count(`select count(*)::int n from public.${t}`); if (n > 0) seen.push(`${t}=${n}`); }
  (seen.length === 0 ? ok : bad)(`inconnu: aucune ligne dans ${tables.length} tables ${seen.join(' ')}`);
  const photos = await count(`select count(*)::int n from storage.objects where bucket_id='photos'`);
  (photos === 0 ? ok : bad)(`inconnu: ${photos} photo visible`);
  const lp = (await c.query('select * from list_plans()')).rows.length;
  (lp === 0 ? ok : bad)(`inconnu: list_plans rend ${lp} planning`);
  await expectError('inconnu: save_plan', 'select save_plan($1, $2, $3::jsonb, null, $4)', [ev.id, ev.version, '{}', ev.plan_format], /unknown event/);
  await expectError('inconnu: write_entitlements', `select write_entitlements($1, '[]')`, [ev.id], /non autorisé/);
  await expectError('inconnu: add_event_member', `select add_event_member($1, 'x@y.z', 'regie')`, [ev.id], /administration/);
  await expectError('inconnu: insert direct d\'un événement', `insert into event (name, starts_at) values ('x', now())`, [], /row-level security/);
  const upd = (await c.query(`update event set name = name where id = $1`, [ev.id])).rowCount;
  (upd === 0 ? ok : bad)(`inconnu: update direct de l'événement touche ${upd} ligne`);
  const lm = (await c.query('select * from list_event_members($1)', [ev.id])).rows.length;
  (lm === 0 ? ok : bad)(`inconnu: list_event_members rend ${lm} ligne`);
  const rg = (await c.query('select is_regisseur() r')).rows[0].r;
  (rg === false ? ok : bad)('inconnu: is_regisseur faux');

  // Every real account: still sees everything it saw.
  await as(null);
  const totals: Record<string, number> = {};
  for (const t of tables) totals[t] = await count(`select count(*)::int n from public.${t}`);
  for (const [i, u] of users.entries()) {
    await as(null);
    const own = await count('select count(*)::int n from app_log where event_id is not null or created_by = $1', [u]);
    await as(u);
    const logs = await count('select count(*)::int n from app_log');
    (logs === own ? ok : bad)(`compte ${i + 1}: journal ${logs} lignes, attendu ${own} (celles de l'événement et les siennes hors événement)`);
    await c.query('savepoint w');
    try { await c.query(`select write_log(null, '[{"message":"essai","session":"essai"}]'::jsonb)`); ok(`compte ${i + 1}: écrit dans le journal hors événement`); }
    catch (e) { bad(`compte ${i + 1}: write_log hors événement: ${(e as Error).message}`); }
    await c.query('rollback to savepoint w');
    const diff: string[] = [];
    for (const t of tables) { if (t === 'planning_view' || t === 'app_log') continue; const n = await count(`select count(*)::int n from public.${t}`); if (n !== totals[t]) diff.push(`${t} ${n}/${totals[t]}`); }
    (diff.length === 0 ? ok : bad)(`compte ${i + 1}: voit toutes les lignes ${diff.join(' ')}`);
  }

  // A save of the same body round-trips, under the new policies.
  await as(users[0]!);
  const body = (await c.query('select load_plan($1)->$2 p', [ev.id, 'plan'])).rows[0].p;
  const t1 = Date.now();
  const saved = (await c.query('select save_plan($1, $2, $3::jsonb, $4, $5) r', [ev.id, ev.version, body, 'essai migration', ev.plan_format])).rows[0].r;
  (saved.ok ? ok : bad)(`compte 1: save_plan du même plan, ${JSON.stringify(saved).slice(0, 50)}, en ${Date.now() - t1} ms`);
  await as(null);
  const diff2: string[] = [];
  for (const t of tables) { if (['plan_version', 'app_log', 'planning_view'].includes(t)) continue; const n = await count(`select count(*)::int n from public.${t}`); if (n !== totals[t]) diff2.push(`${t} ${n}/${totals[t]}`); }
  (diff2.length === 0 ? ok : bad)(`après la sauvegarde, mêmes nombres de lignes ${diff2.join(' ')}`);

  // A new event by account 1: account 2 does not see it, until invited.
  await as(users[0]!);
  // Access codes are unique across events: give the copy fresh ones.
  const codes = (await c.query(`select access_code from organiser where access_code <> '' union select access_code from volunteer where access_code <> ''`)).rows.map((r) => r.access_code as string);
  let text = JSON.stringify({ ...body, name: 'Essai accès' });
  for (const code of codes) text = text.split(`"${code}"`).join(`"Z${code.slice(1)}"`);
  const copy = JSON.parse(text);
  const fresh = () => 'T' + Math.random().toString(36).slice(2, 15).toUpperCase().padEnd(13, 'X');
  for (const list of ['organisers', 'volunteers']) for (const p of copy[list] ?? []) p.accessCode = fresh();
  const created = (await c.query('select create_plan($1::jsonb, $2) r', [copy, ev.plan_format])).rows[0].r;
  ok(`compte 1: create_plan ${created.id}`);
  const n1 = await count('select count(*)::int n from event');
  (n1 === 2 ? ok : bad)(`compte 1 voit ${n1} événements`);
  if (users[1]) {
    await as(users[1]);
    const n2 = await count('select count(*)::int n from event where id = $1', [created.id]);
    const v2 = await count('select count(*)::int n from volunteer v where v.event_id = $1', [created.id]);
    (n2 === 0 && v2 === 0 ? ok : bad)(`compte 2 ne voit pas le nouvel événement (${n2} / ${v2} bénévoles)`);
    await expectError('compte 2: invite sur un événement où il n\'est rien', `select add_event_member($1, 'a@b.c', 'regie')`, [created.id], /administration/);
    await as(users[0]!);
    const email2 = (await c.query('select email from list_event_members($1) where user_id = $2', [ev.id, users[1]])).rows[0].email;
    const added = (await c.query('select add_event_member($1, $2, $3) r', [created.id, email2, 'regie'])).rows[0].r;
    (added.status === 'ajoute' ? ok : bad)(`compte 1 invite compte 2 en régie: ${added.status}`);
    const again = (await c.query('select add_event_member($1, $2, $3) r', [created.id, email2.toUpperCase(), 'admin'])).rows[0].r;
    (again.status === 'deja' ? ok : bad)(`la même adresse en majuscules: ${again.status}`);
    const unknown = (await c.query(`select add_event_member($1, 'personne-inexistante@example.invalid', 'regie') r`, [created.id])).rows[0].r;
    (unknown.reason === 'inconnu' ? ok : bad)(`adresse sans compte: ${JSON.stringify(unknown)}`);
    await expectError('compte 1 se retire, seul admin', 'select remove_event_member($1, $2)', [created.id, users[0]], /au moins un compte en administration/);
    await expectError('compte 1 se rétrograde, seul admin', `select set_event_member_role($1, $2, 'regie')`, [created.id, users[0]], /au moins un compte en administration/);
    await as(users[1]);
    const v3 = await count('select count(*)::int n from volunteer v where v.event_id = $1', [created.id]);
    (v3 > 0 ? ok : bad)(`compte 2 invité voit maintenant ${v3} bénévoles`);
    await expectError('compte 2 (régie) supprime l\'événement', `select delete_plan($1, 'Essai accès')`, [created.id], /administration/);
    await expectError('compte 2 (régie) retire le compte 1', 'select remove_event_member($1, $2)', [created.id, users[0]], /administration/);
    await expectError('compte 2 (régie) se nomme admin', `select set_event_member_role($1, $2, 'admin')`, [created.id, users[1]], /administration/);
    const r = (await c.query('select is_regisseur() r')).rows[0].r;
    (r === true ? ok : bad)('compte 2: is_regisseur vrai');
    await as(users[0]!);
    const del = (await c.query(`select delete_plan($1, 'Essai accès') r`, [created.id])).rows[0].r;
    (del.ok ? ok : bad)('compte 1 (admin) supprime son événement');
  }
  await as(null);
  await c.query('set local role anon');
  await expectError('anon: get_public_planning', 'select * from get_public_planning($1)', [ev.id], /permission denied/);
  await expectError('anon: list_event_members', 'select * from list_event_members($1)', [ev.id], /permission denied/);
  await expectError('anon: create_plan', `select create_plan('{}'::jsonb, 99)`, [], /permission denied/);
} catch (e) {
  bad('arrêt: ' + (e as Error).message);
} finally {
  await c.query('rollback');
  console.log("Transaction annulée: rien n'a été conservé.");
  await c.end();
}
