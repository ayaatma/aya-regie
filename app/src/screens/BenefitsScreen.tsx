/**
 * Réglages > Contreparties, since 2026-11-05: what people are handed. The rules first, then the lists
 * they pick from. Before this, the same question was spread over four cards of Réglages, one per
 * thing handed out, and each kind of person was answered differently on each.
 */

import { BenefitRulesCard } from './BenefitRulesCard.tsx';
import { SettingsLayout } from './SettingsLayout.tsx';
import { CateringCard } from './CateringCard.tsx';
import { ClothingCard } from './ClothingCard.tsx';
import { TicketingCard } from './TicketingCard.tsx';

export function BenefitsScreen() {
  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <SettingsLayout
          id="contreparties"
          sections={[
            { id: 'regles', label: 'Règles', content: <BenefitRulesCard /> },
            { id: 'repas', label: 'Repas et tickets boisson', content: <CateringCard /> },
            { id: 'billetterie', label: 'Billetterie', content: <TicketingCard /> },
            { id: 'vetements', label: 'Vêtements', content: <ClothingCard /> },
          ]}
        />
      </div>
    </div>
  );
}
