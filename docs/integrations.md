# Services externes

Aya Régie se branche sur quelques services, tous facultatifs sauf la boîte mail. Chaque section
dit ce que le branchement apporte, ce qu'il faut préparer, et ce qui se passe sans lui.

| Service | Apporte | Obligatoire |
|---|---|---|
| [Boîte mail (SMTP)](#mails) | Connexion de la régie, validations, mails de suivi | oui |
| [Google](google.md) | Formulaire privé, photos automatiques | non |
| [HelloAsso](#helloasso) | Ventes de billets, tarifs à justifier, accessibilité | non |
| [WhatsApp](#whatsapp) | Liens d'invitation aux groupes par pôle dans les mails | non |
| [Jeu partenaire](#jeu-partenaire) | Un numéro de jeu personnel dans un mail | non |
| [OpenStreetMap](#openstreetmap) | Distance d'un trajet en voiture à défrayer | non, sans réglage |
| [Brevo ou autre outil d'emailing](#export-de-contacts) | Envoi en masse des codes d'accès | non |
| [Relevés bancaires](#relevés-bancaires) | Rapprochement bancaire automatique | non |

## Mails

Deux envois différents passent par une boîte SMTP :

1. **Les mails de connexion** (invitation, lien magique, mot de passe oublié), envoyés par
   Supabase Auth. Réglage : Authentication > Emails > SMTP Settings.
2. **Les mails de l'outil** (validation d'une inscription, étapes de suivi, mails libres),
   envoyés par la fonction `send-mail`. Réglage : les secrets `SMTP_*`, ou une adresse propre à
   chaque événement dans Réglages > Suivi et Mails > Adresse d'envoi.

La même boîte peut servir aux deux.

**Ce que ça apporte** : sans SMTP, Supabase n'envoie que quelques mails par heure pour tout le
projet, et l'outil ne peut ni valider ni relancer personne par mail. La validation reste possible :
le mail est noté comme échoué, avec sa raison, et « Renvoyer le mail » le retente.

| Fournisseur | Serveur | Port | Identifiant |
|---|---|---|---|
| OVH (MX Plan, Email Pro) | `ssl0.ovh.net` | 465 | l'adresse complète, qui doit aussi être l'expéditeur |
| Gmail, Google Workspace | `smtp.gmail.com` | 465 | l'adresse, avec un mot de passe d'application |
| Autre | celui du fournisseur | **465** | selon le fournisseur |

Supabase bloque les ports 25 et 587 en sortie : seul le port 465 (SSL direct) fonctionne pour
les fonctions.

**Pour que les mails n'arrivent pas en indésirables**, le domaine d'envoi doit publier SPF, DKIM
et DMARC. Réglages > Suivi et Mails > Adresse d'envoi lit ces trois enregistrements, envoie un
vrai mail de test et dit quoi corriger.

Les modèles de mails s'écrivent dans l'outil, avec des champs à remplacer (`{prenom}`,
`{whatsapp}`, `{numero_jeu}`...) et des blocs conditionnels `{si ...}...{fin si}`.

## HelloAsso

**Ce que ça apporte** :

- **Suivi > Ventes** : la courbe des ventes des formulaires choisis, comparée aux éditions
  passées, et une carte de provenance des participants ;
- **Personnes > Accueil spécifique** : les tarifs qui demandent un justificatif à l'entrée, et les
  besoins d'accessibilité déclarés à l'achat.

Les ventes sont recopiées **sans donnée personnelle** dans la table `sale_item`.

**Préparer** : dans l'espace HelloAsso de l'association, **Mon compte > Intégrations et API**,
créez un client API et notez son identifiant et son secret. Dans l'outil, Suivi > Ventes, collez-
les : ils sont gardés par événement dans une table que seule la fonction `helloasso` lit. Aucun
secret à déclarer dans Supabase.

### Le relais, si HelloAsso refuse Supabase

Le pare-feu de HelloAsso (Cloudflare) refuse parfois les appels venant des centres de données de
Supabase (une erreur 403 « Attention Required! », alors que les clés sont bonnes). Dans ce cas, la
fonction passe par un petit relais PHP posé sur votre hébergement web : `server/helloasso-relay.php`.

- Il n'accepte que deux appels vers HelloAsso (obtenir un jeton, lire en `GET`), avec un secret
  partagé, et ne garde ni n'écrit rien.
- `npm run relay-deploy` (dans `tools/`) génère un nouveau secret, envoie le relais à côté de
  l'application, vérifie qu'il répond, puis déclare `HELLOASSO_RELAY_URL` et
  `HELLOASSO_RELAY_SECRET` dans Supabase.
- Sans ces deux secrets, la fonction appelle HelloAsso directement.

Il faut un hébergement qui exécute du PHP avec cURL (c'est le cas des mutualisés OVH).

## WhatsApp

Dans Réglages > Suivi et Mails, chaque pôle peut avoir le lien d'invitation de son groupe
WhatsApp. Les champs `{whatsapp}` et `{whatsapp_poles}` d'un modèle de mail les insèrent selon les
pôles de la personne, et la page personnelle les affiche. L'outil importe aussi la réponse à « As-
tu WhatsApp ? » si le formulaire la pose.

Aucune API, aucun compte : ce ne sont que des liens.

## Jeu partenaire

Une étape de suivi peut contenir `{numero_jeu}` ou `{lien_jeu}` : au moment de l'envoi, la
fonction `send-mail` demande à un jeu partenaire un numéro pour cette personne, le garde (table
`game_code`) et l'insère dans le mail.

Il faut les secrets `GAME_API_URL` et `GAME_API_KEY` (la clé est envoyée dans l'en-tête
`X-QR-Cle`). Le contrat attendu est dans `supabase/functions/send-mail/game.ts`. Sans ces
secrets, une étape qui demande un numéro est refusée, et tous les autres mails partent.

## OpenStreetMap

Le bouton « Calculer automatiquement » d'un trajet en voiture à défrayer obtient la distance
routière entre deux adresses avec [Nominatim](https://nominatim.openstreetmap.org) (adresse vers
coordonnées) et [OSRM](https://project-osrm.org) (itinéraire). Ce sont des services publics
gratuits, appelés directement depuis le navigateur, sans clé. Le prix du litre et le péage, eux,
sont les chiffres de l'association, saisis dans les réglages. Ces deux services sont autorisés
dans la politique de sécurité du site (`app/security-headers.ts`).

Leurs règles d'utilisation interdisent un usage automatique massif : une régie qui calcule
quelques dizaines de trajets en est loin.

## Export de contacts

Export > « Exporter N contacts » produit un CSV prêt pour [Brevo](https://www.brevo.com) ou tout
autre outil d'emailing : `EMAIL,PRENOM,NOM,CODE_ACCES,CRENEAUX`. Les en-têtes sont des noms
d'attributs, pour que l'import les associe seul. La colonne `CRENEAUX` permet de ne pas écrire
« voici ton planning » à quelqu'un qui n'a pas de créneau.

Avec la fonction `send-mail` en place, les mails de suivi intégrés à l'outil remplacent le plus
souvent cet export.

## Relevés bancaires

La compta de l'association lit les relevés PDF de la banque pour le rapprochement. Le lecteur
vérifie que chaque relevé s'additionne (solde d'ouverture, crédits, débits, solde de clôture) et
refuse un relevé qu'il aurait mal lu. **Seul le format du Crédit Mutuel est connu aujourd'hui** :
le code est dans `app/src/compta/statementPdf.ts`, et un lecteur pour une autre banque est une
belle contribution.

## Classeur de budget

`npm run budget-sync` (dans `tools/`) lit un classeur `.xlsx` tenu par une équipe compta et le
recopie dans le budget en ligne, avec un aperçu avant d'appliquer. Il attend une forme de classeur
précise : à adapter si vous en tenez un autre.

Ce que le sync respecte :

- Après un premier passage, une ligne que la feuille n'a jamais donnée appartient à l'outil (la
  ligne « Lots du loto » reliée au catalogue, une ligne par artiste et par frais, une ligne saisie
  dans le Budget) : il ne la retire jamais.
- Les lignes de billetterie de la feuille ne deviennent pas des lignes là où l'outil lit ses tarifs
  HelloAsso, ni ses totaux de transport ou d'hébergement des artistes là où l'outil tient une ligne
  par artiste : l'aperçu les compare, et un fichier de correspondances peut les rattacher comme
  référence d'une ligne existante.
- Les lignes d'un journal d'achats qui portent le même n° de facture font une seule pièce. Les
  lots donnent une pièce par n° de facture sur la ligne « Lots du loto » ; une commande annulée
  (« Commande annulée » en colonne A) après paiement reçoit un avoir de son coût.
- Avant de remplacer la référence des lignes, il garde l'ancienne sous son nom : l'onglet
  **Prévisionnels** du Budget compare les références gardées.
