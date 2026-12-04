/**
 * Contreparties > les repas: whether this event feeds anybody, when the services are, and what
 * somebody who is both artist and bénévole keeps. Who is owed what left for the rules on 2026-11-05
 * (`BenefitRulesCard`). It holds nobody's name and no plate count: who eats what is the Catering
 * screen, worked out from these every time it is drawn.
 */

import { useState } from 'react';

import {
  addService,
  deleteService,
  serviceRemovalCost,
  setCateringRules,
  setService,
} from '../store/cateringEdits.ts';
import { useLoadedPlan } from '../store/store.tsx';
import { PlainClockField } from '../components/ClockField.tsx';
import { SetupSection } from './SetupSection.tsx';

export function CateringCard() {
  const { plan, edit } = useLoadedPlan();
  const rules = plan.catering.rules;
  const [newService, setNewService] = useState('');

  return (
    <SetupSection
      className="setup-catering"
      title="Repas et tickets boisson"
      meta={
        rules.enabled
          ? `${rules.services.length} service(s) par jour · ${plan.catering.choices.length} case(s) cochées à la main`
          : 'désactivé'
      }
    >
      <p className="panel-sub import-note">
        Ce que le traiteur a besoin de savoir: combien de personnes mangent à chaque service, et ce
        qu'elles ne peuvent pas manger. L'écran Catering montre le résultat, personne par personne, et se
        coche à la main quand vous n'êtes pas d'accord.
      </p>

      <div className="rules-grid">
        <label className="rule">
          <span className="rule-label">Repas et boissons sur cet événement</span>
          <span className="rule-input">
            <input
              type="checkbox"
              name="catering-enabled"
              checked={rules.enabled}
              onChange={(event) =>
                edit(
                  (p) => setCateringRules(p, { enabled: event.target.checked }),
                  event.target.checked ? 'activation du catering' : 'catering désactivé',
                )
              }
            />
          </span>
          <span className="rule-hint">
            Tant que c'est décoché, rien n'est compté et l'écran Catering reste vide. Les règles sont
            conservées.
          </span>
        </label>
      </div>

      {rules.enabled && (
        <>
          <div className="setup-group-head">
            <span className="setup-group-title is-sub">Les services d'une journée</span>
            <span className="people-meta">
              heures de l'horloge, les mêmes tous les jours du montage, de l'exploit et du démontage
            </span>
          </div>

          <div className="setup-lineup">
            {rules.services.map((service) => (
              <ServiceRow key={service.key} serviceKey={service.key} />
            ))}

            <span className="setup-confirm">
              <input
                className="select"
                placeholder="Intitulé d'un service"
                name="new-service"
                autoComplete="off"
                value={newService}
                onChange={(event) => setNewService(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' || newService.trim() === '') return;
                  edit((p) => addService(p, newService, 12, 14), `service ${newService.trim()}`);
                  setNewService('');
                }}
              />
              <button
                className="btn"
                disabled={newService.trim() === ''}
                onClick={() => {
                  edit((p) => addService(p, newService, 12, 14), `service ${newService.trim()}`);
                  setNewService('');
                }}
              >
                Ajouter un service
              </button>
            </span>
          </div>

          <div className="rules-grid">
            <label className="rule">
              <span className="rule-label">Artiste et aussi bénévole ou Staff</span>
              <span className="rule-input">
                <input
                  type="checkbox"
                  name="artist-drinks-cumulative"
                  checked={rules.artistDrinksCumulative}
                  onChange={(event) =>
                    edit(
                      (p) => setCateringRules(p, { artistDrinksCumulative: event.target.checked }),
                      'cumul des tickets boisson',
                    )
                  }
                />
                <span>Les tickets boisson se cumulent</span>
              </span>
              <span className="rule-hint">
                Une personne qui joue dans un groupe et tient aussi un pôle a une seule ligne au catering et
                ne mange jamais deux fois. Pour les tickets, décoché: la règle des artistes décide; coché: on
                additionne les deux.
              </span>
            </label>
          </div>
        </>
      )}
    </SetupSection>
  );
}

function ServiceRow({ serviceKey }: { serviceKey: string }) {
  const { plan, edit } = useLoadedPlan();
  const [armed, setArmed] = useState(false);
  const service = plan.catering.rules.services.find((s) => s.key === serviceKey);
  if (!service) return null;

  const ticked = serviceRemovalCost(plan, service.key);
  const overnight = service.toHour <= service.fromHour;

  return (
    <div className="setup-organiser">
      <input
        className="setup-name"
        name={`service-label-${service.key}`}
        autoComplete="off"
        value={service.label}
        aria-label="Intitulé du service"
        onChange={(event) =>
          edit(
            (p) => setService(p, service.key, { label: event.target.value }),
            `service ${service.label}`,
          )
        }
      />

      <span className="clock-range">
        <PlainClockField
          value={service.fromHour}
          ariaLabel={`Début du service ${service.label}`}
          name={`service-from-${service.key}`}
          hint="Heure de l'horloge, la même tous les jours."
          onChange={(value) =>
            edit((p) => setService(p, service.key, { fromHour: value }), `horaires de ${service.label}`)
          }
        />
        <span className="clock-range-sep">→</span>
        <PlainClockField
          value={service.toHour}
          ariaLabel={`Fin du service ${service.label}`}
          name={`service-to-${service.key}`}
          hint="Une fin avant le début veut dire que le service passe minuit."
          onChange={(value) =>
            edit((p) => setService(p, service.key, { toHour: value }), `horaires de ${service.label}`)
          }
        />
        <span className="rule-suffix">{overnight ? 'passe minuit' : ''}</span>
      </span>

      {/*
        What the régisseur decided by hand about this service on the Catering tab: every box
        ticked or unticked against what the tool worked out. Reworded 2026-09-13 after "aucune
        case cochée à la main · id midi" was reported as unreadable; the key is not shown any
        more, nothing on screen needs it.
      */}
      <span className="people-meta">
        {ticked > 0
          ? `${ticked} repas décidé${ticked > 1 ? 's' : ''} à la main sur ce service dans l'onglet Catering`
          : "aucun repas décidé à la main sur ce service dans l'onglet Catering"}
      </span>

      {armed ? (
        <span className="setup-confirm">
          <span className="setup-confirm-text">
            {ticked > 0
              ? `${ticked} repas décidé${ticked > 1 ? 's' : ''} à la main sur ce service dans l'onglet Catering seront perdus: ils ne désignent plus rien une fois le service retiré.`
              : "Aucun repas décidé à la main sur ce service: rien n'est perdu."}
          </span>
          <button
            className="btn is-danger"
            onClick={() =>
              edit((p) => deleteService(p, service.key), `retrait du service ${service.label}`)
            }
          >
            Retirer
          </button>
          <button className="btn" onClick={() => setArmed(false)}>
            Annuler
          </button>
        </span>
      ) : (
        <button
          className="btn is-icon is-danger"
          title={`Retirer le service ${service.label}`}
          onClick={() => setArmed(true)}
        >
          ✕
        </button>
      )}
    </div>
  );
}
