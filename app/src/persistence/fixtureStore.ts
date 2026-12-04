/**
 * The development store: the generated scenarios, edited locally.
 *
 * A scenario is fetched once from `public/fixtures/`, then every save writes to localStorage
 * with a version number, exactly as Supabase will. The optimistic lock is real here too: open
 * the same scenario in two tabs, edit both, and the second save is refused with the banner.
 * That is deliberate, because a conflict path only ever works if it is exercised.
 *
 * Fixtures are written by `npm run fixture -- --all` in `tools/`.
 */

import { acceptsWhatsapp, organiserEdge, organiserRoleOf, personalEntitlements, PlanIndex, whatsappPoleInvites, type Organiser, type Plan } from '../engine.ts';
import type { LogEntry } from '../log/logger.ts';
import { normalisePlan } from './normalise.ts';
import type {
  LeadMate,
  PageMate,
  CheckpointResult,
  LogRow,
  PlanRef,
  PlanStore,
  PlanVersionRef,
  RestoreResult,
  SaveResult,
  StoredPlan,
  OrganiserPlanning,
  ResponsableDoor,
  VolunteerQuestion,
  VolunteerSchedule,
  ConduiteIndexEntry,
  ConduiteReadable,
  SpecialGuestReadable,
} from './types.ts';
import { conduiteScope, targetId } from '../engine.ts';
import { fixtureConduites } from '../conduite/conduiteStore.ts';
import { fixtureSpecial } from '../special/specialStore.ts';

interface Manifest {
  generatedAt: string;
  scenarios: Array<{ id: string; file: string; label: string; volunteers: number; shifts: number }>;
}

interface Envelope {
  plan: Plan;
  version: number;
  savedAt: string;
  /** What the régisseur did to produce this plan. Absent on an envelope written before 2026-09-08. */
  label?: string | null;
}

/** One archived version, the localStorage twin of a `plan_version` row. */
interface Archived extends Envelope {
  archivedAt: string;
  /** Named by the régisseur, and therefore exempt from both retention rules below. */
  pinned?: boolean;
}

const KEY_PREFIX = 'lototekno:plan:';
const VERSIONS_PREFIX = 'lototekno:versions:';
const LOG_PREFIX = 'lototekno:log:';

/**
 * How many journal entries this store keeps, against 5000 in Postgres.
 *
 * The same reason the version cap is 5 here and 50 there: localStorage is about 5 MB in total,
 * shared with the plan itself, and losing the plan to make room for its journal would be the
 * wrong way round.
 */
const LOG_MAX = 500;

/**
 * The same two retention rules as the database, and the same reasoning, with one number changed.
 *
 * KEEP_EVERY: a save whose predecessor was archived less than this ago archives nothing, keeping
 * the OLDER body. A restore point thirty seconds back is worth nothing, since Ctrl+Z already
 * goes there.
 *
 * KEEP_MAX is 5 here against 50 in Postgres, and that is the one deliberate difference: a plan
 * is about 100 KB of JSON and the whole of localStorage is about 5 MB, shared with everything
 * else this origin stores. Fifty versions here would break the plan itself, which is a worse
 * failure than a short history on the development path.
 *
 * KEEP_DAYS bounds the other end. Neither rule ever touches a pinned version: a version the
 * régisseur named is kept until they say otherwise, which is the whole point of naming it.
 */
const KEEP_EVERY_MS = 10 * 60 * 1000;
const KEEP_MAX = 5;
const KEEP_DAYS_MS = 60 * 24 * 60 * 60 * 1000;

const readLocal = (id: string): Envelope | null => {
  try {
    const raw = window.localStorage.getItem(KEY_PREFIX + id);
    return raw ? (JSON.parse(raw) as Envelope) : null;
  } catch {
    // A private window, or storage the browser refuses. Falling back to the pristine fixture is
    // the right answer: the régisseur loses local edits, never the scenario itself.
    return null;
  }
};

const writeLocal = (id: string, envelope: Envelope): void => {
  try {
    window.localStorage.setItem(KEY_PREFIX + id, JSON.stringify(envelope));
  } catch {
    // Out of quota or storage denied. The save is reported as accepted because the in-memory
    // plan is still the truth; the real store will not have this failure mode.
  }
};

const readVersions = (id: string): Archived[] => {
  try {
    const raw = window.localStorage.getItem(VERSIONS_PREFIX + id);
    return raw ? (JSON.parse(raw) as Archived[]) : [];
  } catch {
    return [];
  }
};

const writeVersions = (id: string, versions: Archived[]): void => {
  try {
    window.localStorage.setItem(VERSIONS_PREFIX + id, JSON.stringify(versions));
  } catch {
    // The history is the first thing to give up its space, never the plan. Losing a restore
    // point is a smaller failure than a save that cannot land.
  }
};

/**
 * Keeping the version about to be overwritten, under the two rules above.
 *
 * `force` is what a restore passes: restoring overwrites the live plan, so what it overwrites is
 * kept whatever the clock says.
 */
const archive = (
  id: string,
  outgoing: Envelope | null,
  force: boolean,
  pin?: { name: string },
): void => {
  if (!outgoing) return;
  const versions = readVersions(id);
  const newest = versions[versions.length - 1];
  if (!force && newest && Date.now() - Date.parse(newest.archivedAt) < KEEP_EVERY_MS) return;

  const already = versions.find((v) => v.version === outgoing.version);
  if (already) {
    // Naming a version already in the history is a request to NAME it, and answering with
    // silence would look exactly like a button that does nothing.
    if (!pin) return;
    already.label = pin.name;
    already.pinned = true;
    already.archivedAt = new Date().toISOString();
    writeVersions(id, versions);
    return;
  }

  versions.push({
    ...outgoing,
    label: pin ? pin.name : outgoing.label,
    pinned: pin !== undefined,
    archivedAt: new Date().toISOString(),
  });

  // Both rules count and cut only the automatic versions. Five automatic versions stay five
  // however many checkpoints sit among them.
  const pinned = versions.filter((v) => v.pinned);
  const automatic = versions
    .filter((v) => !v.pinned && Date.now() - Date.parse(v.archivedAt) < KEEP_DAYS_MS)
    .slice(-KEEP_MAX);
  writeVersions(
    id,
    [...pinned, ...automatic].sort((a, b) => a.version - b.version),
  );
};

export class FixtureStore implements PlanStore {
  /** One browser, one régisseur. Nothing here reaches anybody else. */
  readonly shared = false;

  private manifest: Manifest | null = null;
  private readonly pristine = new Map<string, Plan>();
  /** The answers given from the bénévole page, by `code|step`, kept in this tab only. */
  private readonly answers = new Map<string, { answer: 'oui' | 'non' | 'souci'; answeredAt: string; comment: string }>();

  private async loadManifest(): Promise<Manifest> {
    if (this.manifest) return this.manifest;
    const response = await fetch('fixtures/manifest.json');
    if (!response.ok) {
      throw new Error(
        'Aucun jeu de test trouvé. Lancez `npm run fixture -- --all` dans le dossier tools.',
      );
    }
    this.manifest = (await response.json()) as Manifest;
    return this.manifest;
  }

  async list(): Promise<PlanRef[]> {
    const manifest = await this.loadManifest();
    return manifest.scenarios.map((s) => ({
      id: s.id,
      label: s.label,
      detail: `${s.volunteers} bénévoles, ${s.shifts} créneaux`,
    }));
  }

  private async fetchPristine(id: string): Promise<Plan> {
    const cached = this.pristine.get(id);
    if (cached) return cached;
    const manifest = await this.loadManifest();
    const entry = manifest.scenarios.find((s) => s.id === id);
    if (!entry) throw new Error(`Jeu de test inconnu: ${id}`);
    const response = await fetch(`fixtures/${entry.file}`);
    if (!response.ok) throw new Error(`Jeu de test illisible: ${entry.file}`);
    const plan = normalisePlan(await response.json());
    this.pristine.set(id, plan);
    return plan;
  }

  async load(id: string): Promise<StoredPlan> {
    const local = readLocal(id);
    // Normalised on the way in, always. A plan in storage was written by an older version of
    // this code and can be missing a field the screens now read. See normalise.ts.
    if (local) {
      return {
        id,
        plan: normalisePlan(local.plan),
        version: local.version,
        savedAt: local.savedAt,
      };
    }
    return { id, plan: await this.fetchPristine(id), version: 0, savedAt: null };
  }

  async save(
    id: string,
    plan: Plan,
    baseVersion: number,
    label?: string | null,
  ): Promise<SaveResult> {
    const current = readLocal(id);
    const currentVersion = current?.version ?? 0;
    if (currentVersion !== baseVersion) {
      return {
        ok: false,
        conflict: {
          id,
          plan: current ? normalisePlan(current.plan) : await this.fetchPristine(id),
          version: currentVersion,
          savedAt: current?.savedAt ?? null,
        },
      };
    }
    // Before the overwrite, exactly as save_plan does. The pristine scenario is never archived
    // here, because it is not in storage in the first place: `reset` is the way back to it.
    archive(id, current, false);

    const envelope: Envelope = {
      plan,
      version: currentVersion + 1,
      savedAt: new Date().toISOString(),
      label: label ?? null,
    };
    writeLocal(id, envelope);
    return { ok: true, version: envelope.version, savedAt: envelope.savedAt };
  }

  async reset(id: string): Promise<StoredPlan> {
    try {
      window.localStorage.removeItem(KEY_PREFIX + id);
      // The history goes with the edits it describes. Keeping it would leave version numbers
      // that restart at zero pointing at bodies from a previous life.
      window.localStorage.removeItem(VERSIONS_PREFIX + id);
    } catch {
      // Nothing to undo if storage was never reachable.
    }
    return { id, plan: await this.fetchPristine(id), version: 0, savedAt: null };
  }

  async history(id: string): Promise<PlanVersionRef[]> {
    return readVersions(id)
      .map((version) => ({
        version: version.version,
        savedAt: version.savedAt,
        archivedAt: version.archivedAt,
        label: version.label ?? null,
        pinned: version.pinned === true,
        volunteers: version.plan.volunteers.length,
        shifts: version.plan.shifts.length,
        assignments: version.plan.assignments.length,
      }))
      .reverse();
  }

  /**
   * A volunteer's own schedule, rebuilt here from a scenario.
   *
   * Postgres does this in `get_volunteer_schedule`, filtered inside the database. There is no
   * database on this path, so the same shape is assembled from the plan, and every scenario is
   * searched because a code belongs to one of them and nothing says which. That is a development
   * convenience and would be a security hole against real data, which is exactly why the real
   * store does not work this way: there, the browser never sees a row it was not given.
   */
  async volunteerSchedule(code: string): Promise<VolunteerSchedule | ResponsableDoor | null> {
    const wanted = code.trim().toUpperCase();
    if (wanted === '') return null;

    const manifest = await this.loadManifest();
    for (const scenario of manifest.scenarios) {
      const stored = await this.load(scenario.id);
      const plan = stored.plan;
      const me = plan.volunteers.find((v) => v.accessCode.toUpperCase() === wanted);
      if (!me) {
        // The same door for a Staff or a Responsable, since 2026-10-26, as `get_volunteer_schedule`.
        const orga = plan.organisers.find((o) => o.accessCode !== '' && o.accessCode.toUpperCase() === wanted);
        if (!orga) continue;
        // A Responsable's page too, since migration 49: the browser goes on to the whole
        // planning and shows its questions above it.
        return staffPage(plan, orga, this.questionsFor(plan, wanted));
      }

      const index = new PlanIndex(plan);
      const start = new Date(plan.startISO).getTime();
      const at = (hours: number): string => new Date(start + hours * 3600_000).toISOString();
      const pathOf = (poleKey: string): string =>
        plan.poles.find((p) => p.key === poleKey)?.path ?? poleKey;

      const creneaux = plan.assignments
        .filter((a) => a.volunteerKey === me.key)
        .map((a) => plan.shifts.find((s) => s.key === a.shiftKey))
        .filter((shift): shift is NonNullable<typeof shift> => shift !== undefined)
        .sort((a, b) => a.start - b.start)
        .map((shift) => ({
          debut: at(shift.start),
          fin: at(shift.end),
          pole: pathOf(shift.poleKey),
          libelle: (shift.label ?? '').trim(),
          // One entry per person, not per role: a organiser running two windows on the pole above
          // this shift is still one name and one number to a volunteer reading their schedule.
          responsables: [
            ...new Map(
              plan.leaderRoles
                .filter((role) => pathOf(shift.poleKey).startsWith(pathOf(role.poleKey)))
                .flatMap((role) => {
                  const organiser = plan.organisers.find((l) => l.key === role.organiserKey);
                  return organiser ? [[organiser.key, organiser] as const] : [];
                }),
            ).values(),
          ].map((organiser) => ({
            nom: `${organiser.firstName} ${organiser.lastName}`.trim(),
            telephone: organiser.phone,
            email: organiser.email,
          })),
          // The short label and nothing else: a volunteer may know who they are working with,
          // never how to reach them. The database does it from `volunteer.display_name`, which
          // the browser computes with this same function and writes on every save, so the two
          // sides cannot drift into two different answers.
          avec: index
            .assigneesOf(shift.key)
            .filter((other) => other.key !== me.key)
            .map((other) => index.volunteerShortName(other.key))
            .sort((a, b) => a.localeCompare(b, 'fr')),
          equipe: teamOf(plan, index, shift.key, me.key),
        }));

      return {
        statut: 'benevole',
        benevole: {
          prenom: me.firstName,
          nom: me.lastName,
          heures_demandees: me.requestedHours,
        },
        creneaux,
        evenements: exploitEventsFor(stored.plan, 'benevole', me.key),
        // The same reading as `get_volunteer_schedule`: decisions only, both phases together,
        // in clock order. A phase that is off answers nothing at all.
        phases: (['montage', 'demontage'] as const).flatMap((id) => {
          const phase = id === 'montage' ? stored.plan.montage : stored.plan.demontage;
          if (!phase.enabled) return [];
          const at = (hours: number): string =>
            new Date(new Date(phase.startISO).getTime() + hours * 3600_000).toISOString();
          return phase.assignments
            .filter((a) => a.personKind === 'benevole' && a.personKey === me.key)
            .sort((a, b) => a.start - b.start)
            .map((a) => ({
              phase: id,
              debut: at(a.start),
              fin: at(a.end),
              pole: phase.poles.find((p) => p.key === a.poleKey)?.name ?? '',
              evenement: phase.events.find((e) => e.key === a.eventKey)?.label ?? '',
            }));
        }),
        // The same reading as `get_volunteer_schedule`: the exploit's repères, and a phase's only
        // for somebody placed on it.
        reperes: (plan.markers ?? [])
          .filter((m) => m.moment === 'exploit' || (plan[m.moment].enabled && plan[m.moment].assignments.some((a) => a.personKind === 'benevole' && a.personKey === me.key)))
          .map((m) => {
            const origin = new Date(m.moment === 'exploit' ? plan.startISO : plan[m.moment].startISO).getTime();
            const iso = (hours: number): string => new Date(origin + hours * 3600_000).toISOString();
            return { label: m.label, moment: m.moment, debut: iso(m.start), fin: m.end === null ? null : iso(m.end) };
          })
          .sort((a, b) => a.debut.localeCompare(b.debut)),
        questions: this.questionsFor(plan, wanted),
        // The same list as `private.whatsapp_links`, from the engine that fills the mails.
        whatsapp: {
          general: acceptsWhatsapp(plan, 'benevole', me.key) ? (plan.whatsappLink ?? '') : '',
          poles: whatsappPoleInvites(plan, 'benevole', me.key),
        },
        perso: {
          prenom: me.firstName,
          nom: me.lastName,
          surnom: me.nickname ?? '',
          email: me.email,
          telephone: me.phone,
          regime: me.diet,
          allergies: me.allergies,
          contact_urgence: me.emergencyContact ?? '',
          heures_demandees: me.requestedHours,
          choix: me.choices.map((c) => (c.poleKey ? pathOf(c.poleKey) : c.raw)),
          disponibilites: me.availabilityNote ?? '',
          montage: me.montage.present,
          demontage: me.demontage.present,
        },
        ...pageExtras(plan, 'benevole', me.key),
      };
    }
    return null;
  }

  /**
   * NOT THE DATABASE'S RULE: with no mail log here, every step asking for a reply counts as sent,
   * so the page can be worked on and photographed. Postgres only returns the questions whose mail
   * the server accepted.
   */
  private questionsFor(plan: Plan, wanted: string): VolunteerQuestion[] {
    return plan.applicationSteps.flatMap((step) => {
      const reply = step.mail?.reply;
      if (reply !== 'confirmer' && reply !== 'oui-non') return [];
      const given = this.answers.get(`${wanted}|${step.key}`) ?? null;
      return [{
        key: step.key,
        label: step.label,
        question: step.mail?.question ?? '',
        reply,
        sentAt: plan.startISO,
        answer: given?.answer ?? null,
        comment: given?.comment ?? '',
        answeredAt: given?.answeredAt ?? null,
      }];
    });
  }

  /**
   * The conduites a code may read, from the texts the régie kept in this browser (2026-11-17),
   * by the same rule as `get_conduite_index`: `conduiteScope`.
   */
  async conduiteIndex(code: string): Promise<ConduiteIndexEntry[] | null> {
    const found = await this.conduitePerson(code);
    if (!found) return null;
    const { plan, scenario, scope } = found;
    const start = new Date(plan.startISO).getTime();
    const at = (hours: number): string => new Date(start + hours * 3600_000).toISOString();
    const pathOf = (poleKey: string): string => plan.poles.find((p) => p.key === poleKey)?.path ?? (poleKey === 'general' ? 'Général' : poleKey);
    const byTarget = new Map<string, ConduiteIndexEntry>();
    for (const row of fixtureConduites(scenario)) {
      if (!scope.get(targetId(row.kind, row.key))?.has(row.audience)) continue;
      const id = targetId(row.kind, row.key);
      const known = byTarget.get(id);
      if (known) {
        known.parts = [...known.parts, row.audience].sort();
        if (row.updatedAt > known.maj) known.maj = row.updatedAt;
        continue;
      }
      const shift = row.kind === 'shift' ? plan.shifts.find((sh) => sh.key === row.key) : undefined;
      const [phase, eventKey] = row.kind === 'event' ? row.key.split(':') : [];
      const event = phase ? (phase === 'montage' ? plan.montage : plan.demontage).events.find((e) => e.key === eventKey) : undefined;
      byTarget.set(id, {
        type: row.kind,
        cle: row.key,
        parts: [row.audience],
        maj: row.updatedAt,
        titre: row.kind === 'pole' ? pathOf(row.key) : shift ? (shift.label ?? '').trim() || pathOf(shift.poleKey) : (event?.label ?? null),
        pole: shift ? pathOf(shift.poleKey) : null,
        debut: shift ? at(shift.start) : null,
        fin: shift ? at(shift.end) : null,
        phase: row.kind === 'event' ? (phase as 'montage' | 'demontage') : null,
      });
    }
    return [...byTarget.values()];
  }

  async conduite(code: string, kind: 'pole' | 'shift' | 'event', key: string): Promise<ConduiteReadable> {
    const found = await this.conduitePerson(code);
    if (!found) return {};
    const out: ConduiteReadable = {};
    for (const row of fixtureConduites(found.scenario)) {
      if (row.kind === kind && row.key === key && found.scope.get(targetId(kind, key))?.has(row.audience)) out[row.audience] = row.doc;
    }
    return out;
  }

  /**
   * The twin of `get_special_guests` (2026-11-18): the invented people of Accueil spécifique kept
   * in this browser, for a Responsable of a pole ticked there (or of its parent or a sub-pole).
   */
  async specialGuests(code: string): Promise<SpecialGuestReadable[] | null> {
    const wanted = code.trim().toUpperCase();
    if (wanted === '') return null;
    const manifest = await this.loadManifest();
    for (const scenario of manifest.scenarios) {
      const plan = (await this.load(scenario.id)).plan;
      const orga = plan.organisers.find((o) => o.accessCode !== '' && o.accessCode.toUpperCase() === wanted);
      if (!orga) continue;
      const { setting, guests } = fixtureSpecial(scenario.id);
      const parentOf = (key: string): string | null => plan.poles.find((p) => p.key === key)?.parentKey ?? null;
      const reads = plan.leaderRoles.some(
        (r) =>
          r.organiserKey === orga.key &&
          (setting.poles.includes(r.poleKey) ||
            setting.poles.includes(parentOf(r.poleKey) ?? '') ||
            setting.poles.some((k) => parentOf(k) === r.poleKey)),
      );
      if (!reads) return null;
      return guests
        .filter((g) => !g.cancelled && (g.proof || (g.access && !g.accessIgnored)))
        .sort((a, b) => `${a.lastName} ${a.firstName}`.localeCompare(`${b.lastName} ${b.firstName}`, 'fr'))
        .map((g) => ({
          prenom: g.firstName,
          nom: g.lastName,
          email: g.email,
          tarif: g.tariff,
          justificatif: g.proof ? g.proofState : null,
          besoins: g.access && !g.accessIgnored ? setting.categories.filter((c) => g.accessCategories.includes(c.key)).map((c) => c.label) : null,
          reponse: g.access && !g.accessIgnored ? g.accessAnswer : null,
          note: g.note,
        }));
    }
    return null;
  }

  private async conduitePerson(code: string) {
    const wanted = code.trim().toUpperCase();
    if (wanted === '') return null;
    const manifest = await this.loadManifest();
    for (const scenario of manifest.scenarios) {
      const plan = (await this.load(scenario.id)).plan;
      const me = plan.volunteers.find((v) => v.accessCode.toUpperCase() === wanted);
      const orga = me ? undefined : plan.organisers.find((o) => o.accessCode !== '' && o.accessCode.toUpperCase() === wanted);
      if (!me && !orga) continue;
      return { plan, scenario: scenario.id, scope: me ? conduiteScope(plan, 'benevole', me.key) : conduiteScope(plan, 'orga', orga!.key) };
    }
    return null;
  }

  /** The twin of `answer_step`, without its check that the question was sent: see above. */
  async answerStep(code: string, stepKey: string, answer: 'oui' | 'non' | 'souci', comment = ''): Promise<{ answeredAt: string } | null> {
    const wanted = code.trim().toUpperCase();
    // Any code since 2026-10-26: a Staff and a Responsable answer too.
    const found = wanted === '' ? null : await this.volunteerSchedule(wanted);
    if (!found) return null;
    const answeredAt = new Date().toISOString();
    this.answers.set(`${wanted}|${stepKey}`, { answer, answeredAt, comment });
    return { answeredAt };
  }

  /**
   * The development twin of `get_organiser_planning`.
   *
   * Same caveat as `volunteerSchedule` above and it matters more here, because what this returns
   * is the entire plan: every scenario is searched, in the browser, over data the browser already
   * holds. That is a development convenience and would be a security hole against real data. It
   * is precisely why the real store asks Postgres instead: there the filtering happens on the
   * far side of the boundary, and a wrong code is handed nothing rather than being handed
   * everything and asked not to look.
   *
   * The fixtures carry no organisers and no codes, so on the standard scenarios this always answers
   * null. It is here so the screen has a store method to call at all, and so a scenario edited
   * by hand to hold a organiser with a code opens the view without a database.
   */
  async organiserPlanning(code: string): Promise<OrganiserPlanning | null> {
    const wanted = code.trim().toUpperCase();
    if (wanted === '') return null;

    const manifest = await this.loadManifest();
    for (const scenario of manifest.scenarios) {
      const stored = await this.load(scenario.id);
      // A Responsable only, since 2026-10-26: a Staff's code opens their own page.
      const me = stored.plan.organisers.find(
        (l) => l.accessCode !== '' && l.accessCode.toUpperCase() === wanted && organiserRoleOf(l) === 'responsable',
      );
      if (!me) continue;

      return {
        responsable: {
          key: me.key,
          prenom: me.firstName,
          nom: me.lastName,
          poleKeys: [
            ...new Set(
              stored.plan.leaderRoles.filter((r) => r.organiserKey === me.key).map((r) => r.poleKey),
            ),
          ],
          ...(me.regieGenerale ? { regieGenerale: true } : {}),
        },
        eventId: stored.id,
        plan: stored.plan,
        version: stored.version,
      };
    }
    return null;
  }

  /**
   * Naming the stored version, which changes nothing about the plan itself.
   *
   * Version 0 is the pristine scenario, which lives in a file rather than in storage, so there
   * is nothing to name until something has been saved. The database never has that state.
   */
  async checkpoint(id: string, name: string, baseVersion: number): Promise<CheckpointResult> {
    const current = readLocal(id);
    const currentVersion = current?.version ?? 0;
    if (currentVersion !== baseVersion || !current) {
      return { ok: false, version: currentVersion };
    }
    archive(id, current, true, { name: name.trim() });
    return { ok: true, version: currentVersion };
  }

  /**
   * The journal, in this browser.
   *
   * It exists on this path for one reason: the code that reads and writes it has to be exercised
   * somewhere, and the fixtures are the only place the tests can reach. Nothing written here ever
   * leaves the browser, which is exactly why the real store keeps it in Postgres instead.
   */
  async appendLog(eventId: string | null, entries: readonly LogEntry[]): Promise<unknown> {
    const key = LOG_PREFIX + (eventId ?? '_');
    const existing = this.readLogRows(key);
    const nextId = (existing[0]?.id ?? 0) + 1;
    const added: LogRow[] = entries.map((entry, index) => ({
      id: nextId + index,
      at: entry.at,
      receivedAt: new Date().toISOString(),
      level: entry.level,
      kind: entry.kind,
      message: entry.message,
      detail: entry.detail ?? null,
      actor: entry.actor ?? null,
      session: entry.session,
    }));

    try {
      // Newest first in storage, which is the order everything reads it in.
      window.localStorage.setItem(key, JSON.stringify([...added.reverse(), ...existing].slice(0, LOG_MAX)));
    } catch {
      // Out of quota, or storage refused. The journal is the first thing to give up its space.
    }
    return added.length;
  }

  async readLog(eventId: string | null, limit = 200, before?: number): Promise<LogRow[]> {
    const rows = this.readLogRows(LOG_PREFIX + (eventId ?? '_'));
    return rows.filter((row) => before === undefined || row.id < before).slice(0, limit);
  }

  private readLogRows(key: string): LogRow[] {
    try {
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as LogRow[]) : [];
    } catch {
      return [];
    }
  }

  async forgetVersion(id: string, version: number): Promise<void> {
    const versions = readVersions(id);
    const kept = versions.filter((v) => v.version !== version);
    if (kept.length === versions.length) throw new Error(`Version ${version} introuvable.`);
    writeVersions(id, kept);
  }

  /** A restore is a save: the state it replaces is archived, and it lands as a new version. */
  async restore(id: string, version: number, baseVersion: number): Promise<RestoreResult> {
    const current = readLocal(id);
    const currentVersion = current?.version ?? 0;
    if (currentVersion !== baseVersion) {
      return {
        ok: false,
        conflict: {
          id,
          plan: current ? normalisePlan(current.plan) : await this.fetchPristine(id),
          version: currentVersion,
          savedAt: current?.savedAt ?? null,
        },
      };
    }

    const wanted = readVersions(id).find((v) => v.version === version);
    if (!wanted) throw new Error(`Version ${version} introuvable dans l'historique.`);

    archive(id, current, true);
    const envelope: Envelope = {
      plan: wanted.plan,
      version: currentVersion + 1,
      savedAt: new Date().toISOString(),
      label: `Retour à la version ${version}`,
    };
    writeLocal(id, envelope);
    return {
      ok: true,
      stored: {
        id,
        plan: normalisePlan(envelope.plan),
        version: envelope.version,
        savedAt: envelope.savedAt,
      },
    };
  }
}

/**
 * A Staff's own page, the development twin of `private.staff_schedule` (2026-10-26): their places on
 * the exploit, their boxes and their arrival and departure on the two phases, the repères of the
 * moments they are on, the questions of the follow-up. A Responsable's is the same page, marked so.
 */
function staffPage(plan: Plan, me: Organiser, questions: VolunteerQuestion[]): VolunteerSchedule {
  const index = new PlanIndex(plan);
  const start = new Date(plan.startISO).getTime();
  const at = (hours: number): string => new Date(start + hours * 3600_000).toISOString();
  const pathOf = (poleKey: string): string => plan.poles.find((p) => p.key === poleKey)?.path ?? poleKey;
  const phaseAt = (id: 'montage' | 'demontage', hours: number | null): string | null =>
    hours === null || !plan[id].enabled ? null : new Date(new Date(plan[id].startISO).getTime() + hours * 3600_000).toISOString();
  const onPhase = (id: 'montage' | 'demontage'): boolean =>
    plan[id].enabled &&
    (organiserEdge(me, plan[id]) !== null ||
      plan[id].assignments.some((a) => a.personKind === 'orga' && a.personKey === me.key));

  const creneaux = [...new Set(plan.organiserShifts.filter((s) => s.organiserKey === me.key).map((s) => s.shiftKey))]
    .map((key) => plan.shifts.find((s) => s.key === key))
    .filter((shift): shift is NonNullable<typeof shift> => shift !== undefined)
    .sort((a, b) => a.start - b.start)
    .map((shift) => ({
      debut: at(shift.start),
      fin: at(shift.end),
      pole: pathOf(shift.poleKey),
      libelle: (shift.label ?? '').trim(),
      responsables: [
        ...new Map(
          plan.leaderRoles
            .filter((role) => role.organiserKey !== me.key && pathOf(shift.poleKey).startsWith(pathOf(role.poleKey)))
            .flatMap((role) => {
              const organiser = plan.organisers.find((l) => l.key === role.organiserKey);
              return organiser ? [[organiser.key, organiser] as const] : [];
            }),
        ).values(),
      ].map((organiser) => ({
        nom: `${organiser.firstName} ${organiser.lastName}`.trim(),
        telephone: organiser.phone,
        email: organiser.email,
      })),
      avec: index
        .assigneesOf(shift.key)
        .map((other) => index.volunteerShortName(other.key))
        .sort((a, b) => a.localeCompare(b, 'fr')),
      equipe: teamOf(plan, index, shift.key, me.key),
    }));

  return {
    statut: organiserRoleOf(me),
    benevole: { prenom: me.firstName, nom: me.lastName, heures_demandees: 0 },
    creneaux,
    evenements: exploitEventsFor(plan, 'orga', me.key),
    phases: (['montage', 'demontage'] as const).flatMap((id) => {
      const phase = plan[id];
      if (!phase.enabled) return [];
      const at = (hours: number): string => new Date(new Date(phase.startISO).getTime() + hours * 3600_000).toISOString();
      return phase.assignments
        .filter((a) => a.personKind === 'orga' && a.personKey === me.key)
        .sort((a, b) => a.start - b.start)
        .map((a) => ({
          phase: id,
          debut: at(a.start),
          fin: at(a.end),
          pole: phase.poles.find((p) => p.key === a.poleKey)?.name ?? '',
          evenement: phase.events.find((e) => e.key === a.eventKey)?.label ?? '',
        }));
    }),
    // The rule of their kind included (`Phase.wholeRoles`), as `private.staff_schedule` reads it.
    presence: { montage: phaseAt('montage', organiserEdge(me, plan.montage)), demontage: phaseAt('demontage', organiserEdge(me, plan.demontage)) },
    reperes: (plan.markers ?? [])
      .filter((m) => m.moment === 'exploit' || onPhase(m.moment))
      .map((m) => {
        const origin = new Date(m.moment === 'exploit' ? plan.startISO : plan[m.moment].startISO).getTime();
        const iso = (hours: number): string => new Date(origin + hours * 3600_000).toISOString();
        return { label: m.label, moment: m.moment, debut: iso(m.start), fin: m.end === null ? null : iso(m.end) };
      })
      .sort((a, b) => a.debut.localeCompare(b.debut)),
    questions,
    whatsapp: {
      general: acceptsWhatsapp(plan, 'orga', me.key) ? (plan.whatsappLink ?? '') : '',
      poles: whatsappPoleInvites(plan, 'orga', me.key),
    },
    responsabilites: plan.leaderRoles
      .filter((r) => r.organiserKey === me.key)
      .map((r) => ({
        pole: pathOf(r.poleKey),
        debut: r.start === null || r.start === undefined ? null : at(r.start),
        fin: r.end === null || r.end === undefined ? null : at(r.end),
        equipe: leadTeam(plan, index, r, me.key),
      })),
    perso: {
      prenom: me.firstName,
      nom: me.lastName,
      surnom: me.nickname ?? '',
      email: me.email,
      telephone: me.phone,
      regime: me.diet,
      allergies: me.allergies,
      contact_urgence: me.emergencyContact ?? '',
    },
    ...pageExtras(plan, 'orga', me.key),
  };
}

/**
 * Who works a créneau beside somebody, as `private.volunteer_schedule` returns it since migration
 * 50: the bénévoles by their short label, the Staff by first name and initial. No photo hash on
 * this path, where there is no bucket.
 */
function teamOf(plan: Plan, index: PlanIndex, shiftKey: string, exceptKey: string): PageMate[] {
  const volunteers = index
    .assigneesOf(shiftKey)
    .filter((v) => v.key !== exceptKey)
    .map((v) => ({ nom: index.volunteerShortName(v.key), photo: '', staff: false }));
  const staff = [...new Set(plan.organiserShifts.filter((s) => s.shiftKey === shiftKey && s.organiserKey !== exceptKey).map((s) => s.organiserKey))]
    .map((key) => plan.organisers.find((o) => o.key === key))
    .filter((o): o is Organiser => o !== undefined)
    .map((o) => ({ nom: index.organiserShortName(o.key), photo: '', staff: true }));
  return [...volunteers, ...staff].sort((a, b) => a.nom.localeCompare(b.nom, 'fr'));
}

/** Who works a Responsable's pole and its sous-pôles in their window, as `private.staff_schedule` (2026-11-02). */
function leadTeam(plan: Plan, index: PlanIndex, role: Plan['leaderRoles'][number], meKey: string): LeadMate[] {
  const at = (hours: number): string => new Date(new Date(plan.startISO).getTime() + hours * 3600_000).toISOString();
  const inPole = (poleKey: string): boolean =>
    poleKey === role.poleKey || plan.poles.find((p) => p.key === poleKey)?.parentKey === role.poleKey;
  const inWindow = (start: number, end: number): boolean =>
    role.start === null || role.start === undefined || role.end === null || role.end === undefined || (end > role.start && start < role.end);
  const rows: LeadMate[] = [];
  for (const shift of plan.shifts) {
    if (!inPole(shift.poleKey) || !inWindow(shift.start, shift.end)) continue;
    const base = { pole: plan.poles.find((p) => p.key === shift.poleKey)?.path ?? shift.poleKey, debut: at(shift.start), fin: at(shift.end), photo: '' };
    for (const v of index.assigneesOf(shift.key)) rows.push({ ...base, nom: index.volunteerShortName(v.key), telephone: v.phone, staff: false });
    for (const key of new Set(plan.organiserShifts.filter((s) => s.shiftKey === shift.key && s.organiserKey !== meKey).map((s) => s.organiserKey))) {
      const o = plan.organisers.find((x) => x.key === key);
      if (o) rows.push({ ...base, nom: index.organiserShortName(o.key), telephone: o.phone, staff: true });
    }
  }
  return rows.sort((a, b) => a.debut.localeCompare(b.debut) || a.nom.localeCompare(b.nom, 'fr'));
}

/** The shared part of both pages, as `private.personal_extras`. */
function pageExtras(plan: Plan, kind: 'benevole' | 'orga', key: string): Partial<VolunteerSchedule> {
  const start = new Date(plan.startISO).getTime();
  const at = (hours: number): string => new Date(start + hours * 3600_000).toISOString();
  const mine = personalEntitlements(plan).find((e) => e.kind === kind && e.key === key);
  const practical = plan.practical;
  return {
    artistes: plan.artists
      .filter((a) => a.end > a.start)
      .sort((a, b) => a.start - b.start)
      .map((a) => ({ nom: a.name, debut: at(a.start), fin: at(a.end) })),
    pratique: {
      evenement: plan.name,
      debut: at(0),
      fin: at(plan.lengthHours),
      adresse: plan.address,
      lieu: practical?.venue ?? '',
      texte: practical?.text ?? '',
      faq: (practical?.faq ?? []).filter((q) => q.question.trim() !== '').map((q) => ({ question: q.question, reponse: q.answer })),
      urgence_nom: practical?.emergencyName ?? '',
      urgence_tel: practical?.emergencyPhone ?? '',
    },
    droits: mine
      ? { boissons: mine.drinks, repas: mine.meals, repas_detail: mine.mealLabels, repas_moments: mine.mealsByMoment, billet: mine.ticket, bracelets: mine.bracelets, vetements: mine.clothing }
      : null,
    remarques: [],
  };
}

/** The exploit's événements one person is on, as `private.volunteer_schedule` reads them (2026-10-29). */
function exploitEventsFor(plan: Plan, kind: 'benevole' | 'orga', key: string): Array<{ label: string; debut: string; fin: string }> {
  const at = (hours: number): string => new Date(new Date(plan.startISO).getTime() + hours * 3600_000).toISOString();
  return (plan.exploitEventAssignments ?? [])
    .filter((a) => a.personKind === kind && a.personKey === key)
    .sort((a, b) => a.start - b.start)
    .map((a) => ({
      label: (plan.exploitEvents ?? []).find((e) => e.key === a.eventKey)?.label ?? '',
      debut: at(a.start),
      fin: at(a.end),
    }));
}
