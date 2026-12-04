# Mettre Aya Régie en ligne pour votre association

Ce guide part de zéro et arrive à un outil en ligne, avec la régie connectée et un premier
événement créé. Comptez une demi-journée la première fois.

Chaque étape dit **ce qu'elle apporte**. Les étapes marquées *facultatif* peuvent être faites plus
tard : l'outil fonctionne sans elles, avec moins de confort.

## Vue d'ensemble

```
   Navigateur (régie, bénévoles)
          │
          ├──► Hébergement web ......... les fichiers de l'application (HTML, JS, CSS)
          │
          └──► Supabase
                ├── Base Postgres ...... les plannings, les personnes, le budget
                ├── Auth ............... les comptes de la régie, double authentification
                ├── Storage ............ photos, justificatifs
                ├── Realtime ........... travail à plusieurs en direct
                └── Edge Functions ──► boîte mail (SMTP)
                                    ├─► Google Sheets / Drive   (facultatif)
                                    └─► HelloAsso               (facultatif)
```

Le moteur de planning tourne entièrement dans le navigateur : le serveur ne fait que stocker et
protéger les données. C'est ce qui permet de tenir sur des offres gratuites.

| Étape | Obligatoire | Ce que ça apporte |
|---|---|---|
| [1. Préparer sa machine](#1-préparer-sa-machine) | oui | Les outils pour construire et installer |
| [2. Créer le projet Supabase](#2-créer-le-projet-supabase) | oui | La base de données et les comptes |
| [3. Installer le schéma](#3-installer-le-schéma-de-la-base) | oui | Les tables, les droits, les fonctions |
| [4. Régler l'authentification](#4-régler-lauthentification) | oui | Des connexions sûres et des mails qui arrivent |
| [5. Déployer les fonctions serveur](#5-déployer-les-fonctions-serveur) | presque | Invitations, mails, photos, HelloAsso |
| [6. Déclarer l'adresse de votre site](#6-déclarer-ladresse-de-votre-site) | oui | Que les fonctions répondent à votre site |
| [7. Construire et héberger l'application](#7-construire-et-héberger-lapplication) | oui | L'outil accessible à une adresse |
| [8. Premier compte, premier événement](#8-premier-compte-premier-événement) | oui | La régie au travail |
| [9. Formulaire d'inscription](#9-le-formulaire-dinscription) | oui | Les bénévoles dans l'outil |
| [10. Google Cloud](#10-facultatif--google-cloud) | non | Formulaire privé et photos automatiques |
| [11. HelloAsso, WhatsApp et autres](#11-facultatif--les-autres-branchements) | non | Ventes, accueil, liens de groupe |
| [12. Sauvegardes](#12-sauvegardes) | fortement conseillé | Pouvoir tout récupérer |

## 1. Préparer sa machine

Il faut :

- [Node.js](https://nodejs.org) 20 ou plus, et `git` ;
- un compte [Supabase](https://supabase.com) (gratuit) ;
- un nom de domaine ou un sous-domaine, et un hébergement web (voir l'étape 7) ;
- une boîte mail sur ce domaine, avec ses identifiants SMTP.

```bash
git clone https://github.com/ayaatma/aya-regie.git
cd aya-regie
cd tools && npm install && cd ../app && npm install && cd ..
```

Toutes les commandes `npm run ...` de ce guide se lancent dans `tools/`, sauf mention contraire.
Les commandes `npx supabase ...` se lancent à la racine du dépôt.

## 2. Créer le projet Supabase

Sur [supabase.com/dashboard](https://supabase.com/dashboard), **New project** :

- **Région** : choisissez l'Europe (Paris ou Francfort) si vos participants sont en Europe. Les
  données personnelles restent ainsi dans l'Union européenne, ce qui simplifie le RGPD.
- **Mot de passe de la base** : générez-le et gardez-le dans un gestionnaire de mots de passe. Il
  donne tous les droits sur la base.

Notez ensuite, dans **Project Settings** :

| Où | Quoi | Sert à |
|---|---|---|
| API (ou Connect) | **Project URL** (`https://<ref>.supabase.co`) | L'application, étape 7 |
| API | **anon public key** | L'application, étape 7. Elle est publique par conception : la sécurité vient des règles de la base, pas de cette clé |
| Database > Connect > **Session pooler** | la chaîne de connexion complète | Les migrations et sauvegardes, étape 3 |
| l'adresse du tableau de bord | le **project ref** (`<ref>`) | Le déploiement des fonctions, étape 5 |

**Ne mettez jamais la clé `service_role` dans l'application ni dans le dépôt.** Elle contourne
toutes les règles de sécurité. Les fonctions serveur la reçoivent de Supabase sans que vous ayez
à la copier.

> **Offre gratuite** : elle suffit largement pour un événement de plusieurs centaines de
> personnes. Deux limites à connaître (vérifiez les valeurs actuelles sur la page des tarifs de
> Supabase) : un projet gratuit sans aucune activité pendant une semaine est mis en pause et se
> relance depuis le tableau de bord, et l'offre gratuite n'a pas de restauration à un instant
> donné. D'où l'étape 12.

## 3. Installer le schéma de la base

**Ce que ça apporte** : toutes les tables, les règles d'accès (chaque membre de la régie ne voit
que ses événements, un code d'accès ne voit que sa propre page), les fonctions et la conservation
automatique des données.

Copiez le modèle de configuration à la racine du dépôt :

```bash
cp tools/.env.deploy.example .env.deploy.local
```

`.env.deploy.local` est ignoré par git. Remplissez-y **`SUPABASE_DB_URL`** avec la chaîne
« Session pooler » du projet neuf, en remplaçant `[YOUR-PASSWORD]` par le mot de passe de la base,
puis :

```bash
cd tools
npm run install-db   # installe le schéma sur la base neuve
npm run migrate      # doit dire qu'il n'y a rien à appliquer
npm run db-check     # compare la base réelle à db/schema.sql
```

`install-db` installe `db/schema.sql` en une seule transaction sur une base **vide**. Elle refuse
une base qui a déjà un schéma, donc elle ne peut pas abîmer une installation en service. Elle note
aussi toutes les migrations comme comprises dans ce schéma.

**Pourquoi pas le SQL Editor ?** Coller `db/schema.sql` dans l'éditeur SQL de Supabase installe
bien le schéma, mais le registre des migrations ne saurait pas que les migrations sont déjà
comprises, et la prochaine mise à jour essaierait de toutes les rejouer.

**Pièges de la chaîne de connexion** :

- recopiez-la entière depuis le tableau de bord : l'hôte a la forme
  `aws-<n>-<région>.pooler.supabase.com`, et ni le chiffre ni la région ne se devinent ;
- prenez **Session pooler** (port 5432), pas Transaction pooler (port 6543), que le script refuse :
  une migration doit tenir en une seule transaction.

## 4. Régler l'authentification

**Ce que ça apporte** : seules les personnes invitées entrent, les liens de connexion arrivent
vraiment, et chaque compte est protégé par une double authentification.

Dans **Authentication** :

1. **Sign In / Providers > Email** : activé. **« Allow new users to sign up » désactivé.**
   Sans ça, n'importe qui pourrait se créer un compte. Les membres de la régie sont invités.
2. **Mot de passe** : longueur minimale **12** (l'application exige aussi 12).
3. **Multi-Factor > TOTP** : activé. L'outil impose une application d'authentification (Google
   Authenticator, Aegis, 2FAS...) à chaque membre de la régie dès sa deuxième connexion.
4. **URL Configuration** :
   - **Site URL** : `https://regie.votre-domaine.fr`, **avec `https://` et sans `www.`** si
     votre site n'en a pas ;
   - **Redirect URLs** : `https://regie.votre-domaine.fr/**` et `http://localhost:5173/**`.

   Supabase vérifie l'adresse de retour d'un lien de connexion contre cette liste et, si elle n'y
   est pas, renvoie **silencieusement** vers la Site URL. Une Site URL fausse donne des liens qui
   répondent « requested path is invalid », sans que le code de l'application soit en cause.
5. **Emails > SMTP Settings** : branchez votre boîte mail (voir le tableau de
   [integrations.md](integrations.md#mails)). **Indispensable** : le service d'envoi intégré à
   Supabase est limité à quelques mails par heure pour tout le projet.
6. **Emails > Templates** : traduisez les modèles en français (invitation, lien magique,
   réinitialisation). Ils vivent dans le tableau de bord, pas dans le dépôt.

Le détail de chaque réglage : [supabase.md](supabase.md).

## 5. Déployer les fonctions serveur

**Ce que ça apporte** : ce que le navigateur ne peut pas faire seul, parce qu'il faudrait un
secret. Chaque fonction est indépendante : sans elle, seule la fonctionnalité correspondante
manque, et l'outil le dit.

| Fonction | Apporte | Prérequis |
|---|---|---|
| `invite-member` | Inviter un membre de la régie qui n'a pas encore de compte, depuis Réglages > Accès | aucun |
| `send-mail` | Mails de validation et de suivi, test de l'adresse d'envoi, numéro de jeu partenaire | une boîte SMTP |
| `person-photo` | Les photos sur les pages personnelles | aucun |
| `sheet-csv` | Lire un Google Sheet **privé** | Google Cloud (étape 10) |
| `drive-photo` | Récupérer les photos envoyées par le formulaire Google | Google Cloud (étape 10) |
| `helloasso` | Ventes et accueil spécifique depuis HelloAsso | un compte HelloAsso (étape 11) |

À la racine du dépôt :

```bash
npx supabase login
npx supabase functions deploy invite-member --remote=<ref>
npx supabase functions deploy send-mail     --remote=<ref>
npx supabase functions deploy person-photo  --remote=<ref>
# et, une fois l'étape 10 ou 11 faite :
npx supabase functions deploy sheet-csv     --remote=<ref>
npx supabase functions deploy drive-photo   --remote=<ref>
npx supabase functions deploy helloasso     --remote=<ref>
```

Les secrets à déclarer (Edge Functions > Secrets) sont listés dans
[supabase.md](supabase.md#secrets-des-fonctions). Chaque fonction a aussi son propre
`README.md` dans `supabase/functions/<nom>/`.

## 6. Déclarer l'adresse de votre site

**Ce que ça apporte** : le navigateur ne laisse lire les réponses des fonctions qu'aux pages de
votre site. Sans ce réglage, elles ne répondent qu'aux adresses d'Aya Atma, et invitations, mails
et photos échouent chez vous.

Dans Supabase, Edge Functions > Secrets, ajoutez `ALLOWED_ORIGINS` avec l'adresse de votre site,
sans chemin ni barre finale. Plusieurs adresses se séparent par des virgules :

```bash
npx supabase secrets set ALLOWED_ORIGINS=https://regie.votre-domaine.fr --remote=<ref>
```

Les serveurs locaux (`http://localhost:5173` et `4173`) sont toujours autorisés. Aucun fichier
à modifier, aucun redéploiement : le secret est lu à chaque appel.

Facultatif : dans `app/index.html`, le titre, `og:url`, `og:image` et les descriptions donnent
l'aperçu du lien quand on le partage.

## 7. Construire et héberger l'application

Créez `app/.env.local` à partir de `app/.env.example` :

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<la clé anon public>
```

Ces deux valeurs sont intégrées au JavaScript envoyé au navigateur : elles sont publiques.
**N'ajoutez jamais d'autre variable `VITE_`** contenant un secret.

### Option A : hébergement Apache par FTP/SFTP (OVH, o2switch, etc.), avec le script fourni

Remplissez la partie déploiement de `.env.deploy.local`
(`DEPLOY_FTP_HOST`, `DEPLOY_FTP_USER`, `DEPLOY_FTP_PASSWORD`, `DEPLOY_FTP_DIR`, `DEPLOY_URL`),
créez le sous-domaine chez votre hébergeur en le faisant pointer vers un dossier dédié, puis :

```bash
cd tools
npm run deploy -- --probe                    # quels protocoles l'hôte accepte, n'envoie rien
npm run deploy -- --dry-run                  # ce qui serait envoyé et supprimé
npm run deploy -- --create-dir               # premier envoi seulement
npm run deploy                               # les fois suivantes
```

Ce que le script apporte par rapport à un envoi à la main :

- il essaie SFTP puis FTPS, et **n'envoie jamais le mot de passe en clair** sans que vous l'ayez
  écrit (`DEPLOY_PROTOCOL=ftp`) ;
- il refuse un bundle construit sans `app/.env.local`, qui ouvrirait sur les données de test ;
- il ne supprime jamais un fichier qu'il n'a pas mis là, et s'arrête si le dossier n'existe pas
  (un mauvais dossier ne vide pas le site de votre association) ;
- il envoie `index.html` en dernier, pour que le site change d'un coup ;
- il vérifie à la fin que l'adresse publique sert bien les nouveaux fichiers ;
- il dépose un `.htaccess` avec les en-têtes de sécurité (CSP, HSTS, anti-iframe) et la
  redirection vers https.

Le détail : [exploitation.md](exploitation.md#déployer-une-nouvelle-version).

### Option B : un hébergeur statique (Netlify, Cloudflare Pages, Vercel, serveur nginx...)

```bash
cd app && npm run build      # produit app/dist/
```

Publiez le dossier `app/dist/` tel quel. Le `.htaccess` qu'il contient n'est lu que par Apache :
**recopiez ses en-têtes de sécurité** (Content-Security-Policy, Strict-Transport-Security,
X-Content-Type-Options, X-Frame-Options, Referrer-Policy, Permissions-Policy) dans la
configuration de votre hébergeur. Leur source est `app/security-headers.ts`. Retirez aussi les
jeux de test si votre build en contient (`dist/fixtures`).

L'application est une seule page : toute adresse inconnue doit servir `index.html`.

## 8. Premier compte, premier événement

1. Dans Supabase, **Authentication > Users > Invite user** : votre propre adresse. Comme les
   inscriptions sont fermées, ce premier compte se crée à la main.
2. Ouvrez le lien reçu par mail : vous arrivez dans l'outil.
3. **Mon compte** (en haut à droite) : choisissez un mot de passe (12 caractères ou plus).
4. À la connexion suivante, l'outil vous fait enregistrer une application d'authentification.
   **Ajoutez un deuxième appareil** depuis Mon compte si possible : sans appareil, il faudra
   supprimer le facteur depuis le tableau de bord Supabase.
5. **Créez un événement** depuis la liste des plannings. Vous en devenez `admin`.
6. **Réglages > Accès** : invitez les autres membres de la régie (rôle `admin` ou `regie`). Ceux
   qui n'ont pas de compte reçoivent une invitation par mail (fonction `invite-member`).

## 9. Le formulaire d'inscription

L'outil importe les réponses d'un formulaire, sans dépendre d'un outil précis :

- **Google Forms** : la feuille de réponses se lit par son lien (Réglages > Import). Avec
  l'étape 10, elle peut rester privée.
- **Tout autre formulaire** (Framaforms, Tally, HelloAsso...) : exportez un CSV et déposez-le dans
  l'onglet Import.

Les colonnes sont reconnues par mots-clés (« pôle », « disponible », « binôme », « régime »...),
et l'écran d'import montre comment chaque colonne a été comprise avant d'appliquer. Au premier
import, l'outil propose de régler l'événement d'après le formulaire (dates, pôles, tranches,
compétences). Vous pouvez partir du formulaire de démonstration produit par
`npm run generate` (voir [developpement.md](developpement.md#jeux-de-test)) pour voir les
questions attendues.

## 10. *Facultatif* : Google Cloud

**Ce que ça apporte** :

- la feuille de réponses du formulaire **reste privée** : sans Google Cloud, il faut la partager
  « à toute personne disposant du lien », alors qu'elle contient des contacts d'urgence et des
  informations de santé ;
- les **photos** envoyées par le formulaire arrivent seules dans le trombinoscope.

Gratuit, sans carte bancaire. Pas-à-pas : [google.md](google.md).

## 11. *Facultatif* : les autres branchements

HelloAsso (ventes, tarifs à justifier, accessibilité), adresse d'envoi propre à chaque événement,
liens WhatsApp par pôle, numéro de jeu partenaire, export de contacts :
[integrations.md](integrations.md).

## 12. Sauvegardes

**Ce que ça apporte** : l'offre gratuite de Supabase ne permet pas de revenir à hier. Une
sauvegarde chiffrée sur votre machine, si.

Dans `.env.deploy.local`, renseignez `BACKUP_DIR` (un dossier **hors du dépôt**) et
`BACKUP_PASSPHRASE` (16 caractères ou plus, gardée aussi dans un gestionnaire de mots de passe),
puis :

```bash
npm run backup
```

Le détail, et comment restaurer : [exploitation.md](exploitation.md#sauvegardes).

## Après l'installation

- [ ] Un membre de la régie se connecte, avec mot de passe et double authentification.
- [ ] Un événement existe, et un second membre invité le voit.
- [ ] Un import de test a fonctionné.
- [ ] Un mail de validation est arrivé (Réglages > Suivi et Mails > tester l'envoi).
- [ ] Une page personnelle s'ouvre avec un code, sur téléphone.
- [ ] `npm run anon-check` ne signale rien : la clé publique n'atteint que ce qu'elle doit.
- [ ] Une première sauvegarde est faite.
- [ ] Dans Supabase, **Advisors > Security** ne signale rien d'important.
