# Supabase

[Supabase](https://supabase.com) fournit tout le côté serveur d'Aya Régie : une base Postgres,
les comptes, le stockage des fichiers, le temps réel et les fonctions serveur. Ce document détaille
chaque réglage et ce qu'il apporte. Le parcours d'installation, dans l'ordre, est dans
[installation.md](installation.md).

## Pourquoi Supabase

- **Les règles d'accès vivent dans la base** (Row Level Security) : même quelqu'un qui appelle
  l'API directement, sans passer par l'interface, ne lit que ce que ses droits permettent. La clé
  publique intégrée à l'application ne donne accès à rien par elle-même.
- **Une offre gratuite suffisante** pour un événement de plusieurs centaines de personnes.
- **Pas de serveur à maintenir** : pas de mise à jour système, pas de certificat à renouveler.
- **Postgres standard** : les données peuvent être exportées et réinstallées ailleurs.

## Ce que contient la base

`db/schema.sql` est le schéma complet. `db/migrations/` contient chaque évolution depuis la
première version, numérotée par une ligne `-- migration-sequence: N` en tête de fichier.

Les règles que le schéma applique partout :

1. **Rien n'est lisible sans compte.** Une personne avec un code d'accès n'atteint que sa propre
   page, par des fonctions qui filtrent dans Postgres (`get_volunteer_schedule`,
   `get_organiser_planning`, `answer_step`, `report_fiche_error`).
2. **Droits par événement.** Chaque membre de la régie est inscrit sur un événement avec le rôle
   `admin` ou `regie` (table `event_member`). Toutes les règles passent par
   `private.readable_events()` et `private.writable_events()`.
3. **Double authentification exigée par la base**, pas seulement par l'interface : un compte qui a
   enregistré une application d'authentification doit l'avoir utilisée pour lire ou écrire
   (`private.mfa_ok()`).
4. **Les codes d'accès sont protégés contre le devinage** : 30 codes inconnus en 15 minutes depuis
   la même adresse bloquent cette adresse un moment.
5. **Aucune règle de planning n'est une contrainte de base** : la régie peut toujours enregistrer
   un planning imparfait, le moteur le signale en rouge.
6. **Un onglet resté ouvert sur une ancienne version ne peut pas écraser les données** : chaque
   enregistrement donne son numéro de format (`PLAN_FORMAT`), et la base refuse un format plus
   ancien que `min_plan_format`.
7. **La compta de l'association** a ses propres rôles (`tresorier`, `bureau`), au-dessus des
   événements.

## Réglages du projet

### Authentication

| Réglage | Valeur | Ce que ça apporte |
|---|---|---|
| Email provider | activé | La connexion par mail et mot de passe, et le lien magique |
| Allow new users to sign up | **désactivé** | Personne ne peut se créer un compte seul. Les membres de la régie sont invités |
| Minimum password length | **12** | Le même minimum que l'interface, même pour un mot de passe choisi ailleurs |
| MFA > TOTP | activé | L'interface impose une application d'authentification à chaque compte |
| Site URL | `https://regie.votre-domaine.fr` | L'adresse de repli des liens de connexion |
| Redirect URLs | `https://regie.votre-domaine.fr/**`, `http://localhost:5173/**` | Les adresses de retour autorisées |
| SMTP Settings | votre boîte mail | Des mails de connexion sans plafond (voir plus bas) |
| Email Templates | traduits en français | Des mails compréhensibles par la régie |

**La Site URL est le piège principal.** Supabase compare l'adresse de retour demandée par
l'application à la liste des Redirect URLs et, si elle n'y figure pas, la remplace sans prévenir
par la Site URL. Un `www.` en trop ou un `https://` manquant donne un lien qui répond
« requested path is invalid ». L'écran de connexion affiche l'adresse de retour qu'il a demandée,
pour comparer.

**Le SMTP est indispensable.** Le service d'envoi intégré est limité à quelques mails par heure
pour tout le projet : une invitation de trop et plus personne ne reçoit de lien. Avec une boîte
OVH : hôte `ssl0.ovh.net`, port 465, et l'identifiant **et** l'expéditeur égaux à l'adresse
complète de la boîte (OVH refuse d'envoyer pour une adresse qu'il ne gère pas).

**Un membre de la régie a perdu son téléphone** : Authentication > Users, ouvrir le compte,
supprimer son facteur MFA. Il en enregistrera un nouveau à la connexion suivante.

**Session qui expire trop souvent sur la même machine** : ce n'est pas le mot de passe. Regardez
Authentication > Sessions (durée de session, inactivité) ou un navigateur qui efface les données
du site.

### Storage

Le schéma crée trois espaces privés, avec leurs règles d'accès. Rien à faire à la main.

| Bucket | Contenu | Limite | Qui lit et écrit |
|---|---|---|---|
| `photos` | une photo carrée de 320 px par personne | 2 Mo, webp ou jpeg | la régie de l'événement ; les pages personnelles via la fonction `person-photo` |
| `budget` | justificatifs des dépenses d'un événement | 10 Mo, PDF et images | la régie de l'événement, les trésoriers |
| `compta` | justificatifs de la compta de l'association | 10 Mo | trésoriers en écriture, bureau en lecture |

Les photos ne sont pas dans les sauvegardes de `npm run backup` : ce sont des fichiers.

### Realtime

Le travail à plusieurs passe par un canal privé `plan:<id de l'événement>`, ouvert par le schéma
aux seuls membres de l'événement. Realtime est actif par défaut sur un projet Supabase : rien à
faire. S'il était refusé, l'outil fonctionne quand même, sans la présence en direct.

### pg_cron

Le schéma installe une tâche de nuit (`aya-conservation-rgpd`, 03h17 UTC) qui applique les durées
de conservation des données (voir [exploitation.md](exploitation.md#rgpd)). `pg_cron` est
disponible sur Supabase, offre gratuite comprise. S'il ne l'était pas, l'installation l'annonce et
la conservation se lance à la main : `select private.apply_retention();`.

### Advisors

Après chaque migration, **Advisors > Security** dans le tableau de bord signale une table sans
règle d'accès ou une fonction trop ouverte. À compléter par `npm run anon-check` (voir
[exploitation.md](exploitation.md#vérifications)).

## Les fonctions serveur (Edge Functions)

Elles vivent dans `supabase/functions/`, une par dossier, chacune avec son `README.md`. Le code
pur (testable) est dans `core.ts`, le code qui parle au réseau dans `index.ts`. Le dossier
`_shared/cors.ts` décide quelles pages peuvent lire leurs réponses, d'après le secret
`ALLOWED_ORIGINS`.

Toutes vérifient le jeton de l'appelant, puis demandent à la base si cette personne a le droit
d'agir sur cet événement. Aucune ne fait confiance au navigateur.

| Fonction | Appelée par | Ce qu'elle fait | Secrets |
|---|---|---|---|
| `invite-member` | Réglages > Accès | Crée le compte d'une personne invitée et lui envoie le lien, après que la base a confirmé que l'appelant est `admin` de l'événement | aucun |
| `send-mail` | Mails, fiches, Réglages > Suivi et Mails | Envoie un mail de validation ou de suivi par SMTP et l'inscrit au journal `mail_log` ; teste une adresse d'envoi et lit son SPF, DKIM et DMARC ; demande un numéro au jeu partenaire | `SMTP_*`, `GAME_API_*` |
| `person-photo` | page personnelle | Sert les photos qu'un code d'accès a le droit de voir, reçoit la photo qu'une personne envoie | aucun |
| `sheet-csv` | Import | Lit une feuille Google privée avec le compte de service | `GOOGLE_SERVICE_ACCOUNT` |
| `drive-photo` | après un import | Lit une photo déposée par le formulaire Google dans Drive | `GOOGLE_SERVICE_ACCOUNT` |
| `helloasso` | Suivi > Ventes, Accueil spécifique | Relie l'événement au compte HelloAsso de l'association, liste ses formulaires, recopie les ventes **sans donnée personnelle** | `HELLOASSO_RELAY_*` (facultatif) |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` et `SUPABASE_SERVICE_ROLE_KEY` sont fournis par Supabase à
chaque fonction : ne les déclarez pas.

### Déployer une fonction

```bash
npx supabase login                                              # une fois par machine
npx supabase functions deploy <nom> --remote=<ref>
```

La vérification du jeton (JWT) reste activée, c'est le réglage par défaut. Un test rapide : un
appel avec la clé `anon` comme jeton doit répondre 401.

### Secrets des fonctions

Edge Functions > Secrets, ou `npx supabase secrets set NOM=valeur --remote=<ref>`.

| Nom | Fonction | Obligatoire | Valeur |
|---|---|---|---|
| `ALLOWED_ORIGINS` | toutes | **oui** | l'adresse du site (`https://regie.votre-domaine.fr`), plusieurs séparées par des virgules ; localhost toujours autorisé |
| `SMTP_HOST` | send-mail | pour envoyer des mails | le serveur, `ssl0.ovh.net` pour OVH |
| `SMTP_USER` | send-mail | idem | l'adresse complète de la boîte |
| `SMTP_PASSWORD` | send-mail | idem | son mot de passe |
| `SMTP_PORT` | send-mail | non | `465` par défaut (Supabase bloque les ports 25 et 587 en sortie) |
| `SMTP_FROM` | send-mail | non | l'adresse d'expédition, la boîte par défaut |
| `SMTP_FROM_NAME` | send-mail | non | le nom affiché, celui de l'association |
| `SMTP_REPLY_TO` | send-mail | non | l'adresse qui reçoit les réponses |
| `GAME_API_URL` | send-mail | non | l'adresse d'un jeu partenaire (voir [integrations.md](integrations.md#jeu-partenaire)) |
| `GAME_API_KEY` | send-mail | non | la clé donnée par l'auteur du jeu |
| `GOOGLE_SERVICE_ACCOUNT` | sheet-csv, drive-photo | pour Google | le contenu **entier** du fichier JSON de la clé (voir [google.md](google.md)) |
| `HELLOASSO_RELAY_URL` | helloasso | non | l'adresse du relais (voir [integrations.md](integrations.md#helloasso)) |
| `HELLOASSO_RELAY_SECRET` | helloasso | non | le secret partagé avec le relais |

Les secrets `SMTP_*` sont l'adresse d'envoi par défaut. Chaque événement peut avoir la sienne
(Réglages > Suivi et Mails > Adresse d'envoi) : son mot de passe est alors chiffré par la fonction
avec une clé dérivée de `SUPABASE_SERVICE_ROLE_KEY`. Si cette clé change, l'outil demandera de
retaper le mot de passe.

**Les clés HelloAsso ne sont pas des secrets du projet** : chaque événement saisit celles de son
association dans Suivi > Ventes, et seule la fonction les lit.

## Changer de projet Supabase

Pour déménager vers un autre projet (autre région, autre compte) : sauvegarde, installation du
schéma sur le nouveau projet, restauration. Voir
[exploitation.md](exploitation.md#restaurer). Les comptes de la régie sont recréés par
invitation : la restauration rattache chaque membre à ses événements par son adresse mail.
