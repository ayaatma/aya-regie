/**
 * Réglages: the shape of the event, as opposed to who works when.
 *
 * The poles and their créneaux left on 2026-11-05: they are shaped in the pane of the grid, in
 * mode édition (`PolePane.tsx`).
 */

import { useLoadedPlan } from '../store/store.tsx';
import { SettingsLayout } from './SettingsLayout.tsx';
import { EventCard } from './EventCard.tsx';
import { AccessCard } from './AccessCard.tsx';
import { RetentionCard } from './RetentionCard.tsx';
import { SlotsCard } from './SlotsCard.tsx';
import { PhaseCard, PhasesSharedCard } from './PhaseCard.tsx';
import { TravelCard } from './TicketingCard.tsx';
import { PracticalCard } from './PracticalCard.tsx';
import { SkillsCard } from './SkillsCard.tsx';
import { AdvancedSettingsCard } from './AdvancedSettingsCard.tsx';

/**
 * Which of the three Réglages tabs this is, since 2026-10-22. The régisseur asked for the poles
 * to have a tab of their own, and the montage and démontage another: the general settings were
 * one long page where the poles of the exploit came after the billetterie.
 */
export type SetupPart = 'reglages' | 'phases';

export function SetupScreen({ part = 'reglages' }: { part?: SetupPart }) {
  const { plan } = useLoadedPlan();
  return (
    <div className="screen is-wide">
      <div className="screen-main">
        {part === 'phases' ? (
          <SettingsLayout
            id="phases"
            sections={[
              { id: 'commun', label: 'Commun aux phases', content: <PhasesSharedCard /> },
              { id: 'montage', label: plan.montage.label || 'Montage', content: <PhaseCard id="montage" /> },
              { id: 'demontage', label: plan.demontage.label || 'Démontage', content: <PhaseCard id="demontage" /> },
            ]}
          />
        ) : (
          <SettingsLayout
            id="reglages"
            sections={[
              { id: 'evenement', label: "L'événement", content: <EventCard /> },
              // Since 2026-11-17: who may open this event (migration 66).
              { id: 'acces', label: 'Accès', content: <AccessCard /> },
              // Since 2026-11-17: the retention (RGPD, migration 70).
              { id: 'donnees', label: 'Données personnelles', content: <RetentionCard /> },
              { id: 'tranches', label: 'Tranches horaires', content: <SlotsCard /> },
              { id: 'pratique', label: 'Infos pratiques', content: <PracticalCard /> },
              { id: 'competences', label: 'Compétences', content: <SkillsCard /> },
              { id: 'deplacements', label: 'Frais de déplacement', content: <TravelCard /> },
              // Last, as the régisseur asked: read rarely and changed more rarely still.
              { id: 'avances', label: 'Réglages avancés', content: <AdvancedSettingsCard /> },
            ]}
          />
        )}
      </div>
    </div>
  );
}
