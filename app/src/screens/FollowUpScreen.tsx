/**
 * Réglages > Suivi et Mails, since 2026-11-05: what happens to somebody from their validation on, and
 * everything the mails need to leave: the sending address, the test address, the WhatsApp links they
 * hand out. Four parts of Réglages brought together, on the régisseur's request.
 */

import { ApplicationStepsCard } from './ApplicationStepsCard.tsx';
import { SettingsLayout } from './SettingsLayout.tsx';
import { MailAccountCard } from './MailAccountCard.tsx';
import { TestMailCard } from './TestMailCard.tsx';
import { WhatsappCard } from './WhatsappCard.tsx';

export function FollowUpScreen() {
  return (
    <div className="screen is-wide">
      <div className="screen-main">
        <SettingsLayout
          id="suivi-mails"
          sections={[
            { id: 'etapes', label: 'Étapes et mails', content: <ApplicationStepsCard /> },
            { id: 'adresse', label: "Adresse d'envoi", content: <MailAccountCard /> },
            { id: 'test', label: 'Mails de test', content: <TestMailCard /> },
            { id: 'whatsapp', label: 'Discussions WhatsApp', content: <WhatsappCard /> },
          ]}
        />
      </div>
    </div>
  );
}
