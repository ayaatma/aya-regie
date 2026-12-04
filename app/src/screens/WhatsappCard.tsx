/**
 * Réglages > Discussions WhatsApp, since 2026-10-26: the invitation link of the event's general
 * discussion and of each pole's, in one place, since they are pasted in one sitting once the
 * community exists. The mails hand them out through `{whatsapp}` and `{whatsapp_poles}`, and the
 * personal page shows them. See `tools/src/whatsapp.ts` for who gets which.
 */

import { useEffect, useState } from 'react';

import { poleWhatsappLink, type Plan } from '../engine.ts';
import { looksLikeWhatsappInvite, setWhatsappLink, type WhatsappTarget } from '../store/whatsappEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { SetupSection } from './SetupSection.tsx';

const countLinks = (plan: Plan): number =>
  [
    plan.whatsappLink,
    ...plan.poles.map((p) => p.whatsappLink),
    ...[plan.montage, plan.demontage].flatMap((phase) => (phase?.enabled ? phase.poles.map((p) => p.whatsappLink) : [])),
  ].filter((link) => (link ?? '').trim() !== '').length;

export function WhatsappCard() {
  const { plan } = useLoadedPlan();
  const refusing = plan.volunteers.filter((v) => v.whatsapp === false).length;
  const links = countLinks(plan);
  const paths = new Map(plan.poles.map((p) => [p.key, p.path]));

  return (
    <SetupSection className="setup-whatsapp" title="Discussions WhatsApp" meta={links === 0 ? 'aucun lien' : `${links} lien${links > 1 ? 's' : ''}`}>
      <p className="people-meta">
        Crée la communauté et ses discussions dans WhatsApp, puis colle ici leurs liens d'invitation (dans WhatsApp : infos
        de la discussion, Inviter via un lien). Les mails les donnent avec {'{whatsapp}'} et {'{whatsapp_poles}'}, et la
        page personnelle des bénévoles les affiche. Un pôle sans lien n'a pas de discussion ; un sous-pôle sans lien
        donne celui de son pôle.
      </p>
      {refusing > 0 && (
        <p className="people-meta">
          {refusing} bénévole{refusing > 1 ? 's ont' : ' a'} répondu non à WhatsApp : aucun lien ne leur est donné.
        </p>
      )}
      <div className="whatsapp-links">
        <LinkField label="Discussion générale" target={{ kind: 'event' }} value={plan.whatsappLink ?? ''} placeholder="Pas de discussion générale" />
      </div>

      <h4 className="field-label">Pôles</h4>
      <div className="whatsapp-links">
      {plan.poles.map((pole) => {
        const parent = pole.parentKey ? poleWhatsappLink(plan, pole.parentKey) : { link: '', via: '' };
        return (
          <LinkField
            key={pole.key}
            label={pole.path}
            target={{ kind: 'pole', poleKey: pole.key }}
            value={pole.whatsappLink ?? ''}
            placeholder={parent.link !== '' ? `Celui de ${paths.get(parent.via) ?? parent.via}` : 'Pas de discussion'}
          />
        );
      })}
      </div>

      {(['montage', 'demontage'] as const).map((id) => {
        const phase = plan[id];
        if (!phase?.enabled) return null;
        return (
          <div key={id}>
            <h4 className="field-label">{phase.label === '' ? id : phase.label}</h4>
            <div className="whatsapp-links">
            {phase.poles.map((pole) => (
              <LinkField
                key={pole.key}
                label={pole.name}
                target={{ kind: 'phase', phase: id, poleKey: pole.key }}
                value={pole.whatsappLink ?? ''}
                placeholder="Pas de discussion"
              />
            ))}
            </div>
          </div>
        );
      })}
    </SetupSection>
  );
}

/** One link, kept as a draft while typed and written on blur: one undo step per link pasted. */
function LinkField({ label, target, value, placeholder }: { label: string; target: WhatsappTarget; value: string; placeholder: string }) {
  const { edit } = useLoadedPlan();
  const [draft, setDraft] = useState(value);
  // An undo, or another tab's save, changes the stored link: the draft follows.
  useEffect(() => setDraft(value), [value]);
  const name = target.kind === 'event' ? 'whatsapp-general' : `whatsapp-${target.kind === 'phase' ? `${target.phase}-` : ''}${target.poleKey}`;
  return (
    <label className="whatsapp-link">
      <span>{label}</span>
      <input
        className="select"
        name={name}
        type="url"
        autoComplete="off"
        value={draft}
        placeholder={placeholder}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft.trim() !== value.trim()) edit((p) => setWhatsappLink(p, target, draft), `lien WhatsApp : ${label}`);
        }}
      />
      {draft.trim() !== '' && !looksLikeWhatsappInvite(draft) && (
        <span className="people-meta is-bad">Ce lien ne ressemble pas à une invitation WhatsApp (https://chat.whatsapp.com/…).</span>
      )}
    </label>
  );
}
