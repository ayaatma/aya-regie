# Aya Régie, l'outil libre de régie événementielle

[![Soutenir Aya Atma : faire un don sur HelloAsso](https://img.shields.io/badge/Soutenir%20le%20projet-Faire%20un%20don%20sur%20HelloAsso-49D38A?style=for-the-badge&logo=heart&logoColor=white)](https://www.helloasso.com/associations/association-aya-atma/formulaires/2)
[![Licence AGPL v3](https://img.shields.io/badge/licence-AGPL%20v3-blue?style=for-the-badge)](LICENSE)

> ### 💚 Cet outil vous sert ? Soutenez l'association qui le développe
>
> Aya Régie est développé bénévolement par **l'association Aya Atma** et offert à toutes les
> associations et à tous les collectifs qui organisent des événements. Un don, même petit, paie
> l'hébergement et le temps passé à l'améliorer.
>
> **👉 [Faire un don sur HelloAsso](https://www.helloasso.com/associations/association-aya-atma/formulaires/2)**
>
> Le paiement passe par HelloAsso, la plateforme de paiement des associations.

Aya Régie organise un événement de bout en bout : le recrutement et le planning des bénévoles, le
montage et le démontage, le Staff et les responsables de pôle, les repas, les artistes, la
billetterie, les mails de suivi, le matériel et le budget. Il est né pour le Loto Tekno d'Aya Atma
et sert aujourd'hui à n'importe quel événement : festival, soirée, salon, tournoi.

L'outil est en français, s'utilise dans un navigateur, et tient sur une offre gratuite de Supabase
plus un hébergement web ordinaire.

## Ce qu'il fait

- **Planning des bénévoles avec remplissage automatique.** Les réponses au formulaire
  d'inscription sont importées, puis un solveur propose une répartition qui respecte les
  disponibilités, les pôles choisis, les binômes, les compétences et les temps de repos. La régie
  valide chaque proposition, rien n'est jamais déplacé sans elle.
- **Trois moments** : le montage, l'exploitation (l'événement lui-même) et le démontage, chacun
  avec sa grille.
- **Une page personnelle par personne**, ouverte par un code d'accès, sans compte : ses
  créneaux, ses responsables, sa photo, ses réponses aux mails de suivi.
- **Logistique** : repas et tickets boisson, artistes et fiches techniques, billetterie et
  invitations, vêtements, matériel prêté ou possédé, équipes, activités annexes.
- **Suivi** : tableau de bord du recrutement, ventes HelloAsso comparées aux éditions passées,
  historique complet des versions avec retour en arrière.
- **Compta** : budget prévisionnel et réalisé, notes de frais, pièces justificatives,
  rapprochement bancaire au niveau de l'association.
- **Travail à plusieurs en direct** : présence des autres membres de la régie, mises à jour en
  temps réel, fusion des modifications.
- **Sécurité et RGPD** : un compte par membre de la régie avec double authentification, droits par
  événement, effacement d'une personne sur demande, durée de conservation appliquée chaque nuit.

Le détail, onglet par onglet : [docs/fonctionnalites.md](docs/fonctionnalites.md).

## Documentation

| Je veux... | Lire |
|---|---|
| Comprendre ce que fait l'outil, écran par écran | [Fonctionnalités](docs/fonctionnalites.md) |
| **Mettre l'outil en ligne pour mon association** | [Installation](docs/installation.md) |
| Configurer la base de données, les comptes et les fonctions | [Supabase](docs/supabase.md) |
| Lire un formulaire Google privé et ses photos | [Google Cloud et Google Workspace](docs/google.md) |
| Brancher HelloAsso, une boîte mail, WhatsApp... | [Services externes](docs/integrations.md) |
| Mettre à jour, sauvegarder, appliquer le RGPD | [Exploitation](docs/exploitation.md) |
| Modifier le code, lancer les tests | [Développement](docs/developpement.md) |
| Proposer une amélioration | [Contribuer](CONTRIBUTING.md) |
| Signaler une faille de sécurité | [Sécurité](SECURITY.md) |

## Essayer en cinq minutes, sans rien installer en ligne

Il faut [Node.js](https://nodejs.org) 20 ou plus.

```bash
git clone https://github.com/ayaatma/aya-regie.git
cd aya-regie/tools && npm install && npm run fixture -- --all   # jeux de test fictifs
cd ../app && npm install && npm run dev
```

Ouvrez l'adresse affichée (http://localhost:5173), choisissez un scénario : la grille s'ouvre sur
une centaine de bénévoles inventés. Sans base de données, les modifications restent dans le
navigateur.

## Ce dont une installation réelle a besoin

| Brique | Rôle | Coût |
|---|---|---|
| [Supabase](https://supabase.com) | Base de données, comptes de la régie, photos, fonctions serveur, temps réel | Offre gratuite suffisante pour un événement d’environ 300 bénévoles et Staff (le public, lui, n’est pas compté : il n’a pas de fiche) |
| Un hébergement web statique | Sert l'application (des fichiers HTML et JavaScript) | Un hébergement mutualisé (OVH ou autre) ou un hébergeur statique gratuit |
| Une boîte mail avec accès SMTP | Liens de connexion, mails de validation et de suivi | Souvent déjà incluse avec le nom de domaine |
| *Facultatif* : Google Cloud | Lire un formulaire Google privé et les photos envoyées | Gratuit |
| *Facultatif* : HelloAsso | Suivre les ventes de billets et afficher leur évolution en la comparant aux éditions précédentes | Gratuit |

Le pas-à-pas complet : [docs/installation.md](docs/installation.md).

## Licence

Aya Régie est un logiciel libre sous **licence GNU Affero General Public License v3.0 ou
ultérieure** ([AGPL-3.0-or-later](LICENSE)).

En clair :

- vous pouvez l'utiliser, l'étudier, le modifier et l'héberger pour votre association, y compris
  pour un usage commercial ;
- **si vous modifiez l'outil et le mettez à disposition d'autres personnes, même seulement en
  ligne, vous devez publier le code source de votre version sous la même licence.** C'est ce qui
  permet à chaque amélioration de revenir à tout le monde ;
- l'outil est fourni sans garantie.

Le texte de la licence fait foi : [LICENSE](LICENSE).

## Qui le fait

Aya Régie est développé par [l'association Aya Atma](https://www.helloasso.com/associations/association-aya-atma).
Les contributions sont les bienvenues : lisez [CONTRIBUTING.md](CONTRIBUTING.md).

Et si l'outil vous fait gagner des heures de tableur :
**[un don sur HelloAsso](https://www.helloasso.com/associations/association-aya-atma/formulaires/2)** aide à le faire vivre. 💚
