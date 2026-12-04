# Google Cloud et Google Workspace

Tout ce qui touche à Google est **facultatif**. Ce document dit ce que chaque branchement apporte,
puis comment le faire.

## Ce que ça apporte

| Sans Google Cloud | Avec Google Cloud |
|---|---|
| La feuille de réponses du formulaire doit être partagée « à toute personne disposant du lien » pour que l'outil la lise. Quiconque obtient le lien lit les téléphones, les contacts d'urgence et les remarques de santé | La feuille reste **privée**. Seul un compte technique (le « compte de service ») la lit, et seule la fonction `sheet-csv` utilise ce compte, après avoir vérifié que l'appelant est membre de la régie |
| Les photos envoyées par le formulaire se déposent une par une sur les fiches | Les photos arrivent **seules** dans le trombinoscope après chaque import |
| On peut aussi exporter un CSV à la main et le déposer dans l'onglet Import | L'import se relance en un clic, avec les dernières réponses |

Le coût est nul : les deux API utilisées (Sheets et Drive) sont gratuites et ne demandent aucun
moyen de paiement.

## 1. Créer le compte de service (une fois)

1. Sur [console.cloud.google.com](https://console.cloud.google.com), créez un projet
   (« Aya Régie », par exemple). Utilisez de préférence un compte Google de l'association plutôt
   qu'un compte personnel, pour que le projet survive au départ d'un bénévole.
2. **APIs & Services > Library** : activez **Google Sheets API**, et **Google Drive API** si
   vous voulez les photos.
3. **IAM & Admin > Service Accounts > Create service account** : un nom (« lecture-formulaire »),
   **aucun rôle**. Il n'a besoin d'aucun droit sur le projet : il ne lira que ce qu'on partagera
   avec lui.
4. Ouvrez ce compte, **Keys > Add key > Create new key > JSON**. Un fichier se télécharge.
   **Ce fichier est un mot de passe** : ne le mettez jamais dans le dépôt, ni dans un mail.
5. Notez l'adresse du compte de service, de la forme
   `lecture-formulaire@<projet>.iam.gserviceaccount.com`.

> Si votre organisation Google interdit la création de clés de compte de service (règle
> `iam.disableServiceAccountKeyCreation`, active par défaut sur certains comptes Workspace
> récents), un administrateur doit lever cette règle pour ce projet.

## 2. Donner la clé à Supabase

Edge Functions > Secrets, ajoutez `GOOGLE_SERVICE_ACCOUNT` avec, pour valeur, **le contenu
entier** du fichier JSON. Ou en ligne de commande :

```bash
npx supabase secrets set GOOGLE_SERVICE_ACCOUNT="$(cat chemin/vers/la-cle.json)" --remote=<ref>
```

Puis déployez les deux fonctions :

```bash
npx supabase functions deploy sheet-csv   --remote=<ref>
npx supabase functions deploy drive-photo --remote=<ref>
```

Vous pouvez ensuite supprimer le fichier JSON de votre machine : Supabase le garde.

## 3. Pour chaque formulaire

**La feuille de réponses** : dans Google Sheets, **Partager**, ajoutez l'adresse du compte de
service en **Lecteur**, décochez « Envoyer une notification ». Vous pouvez alors retirer le
partage par lien. Dans l'outil, Réglages > Import, collez l'adresse de la feuille.

**Les photos** (si le formulaire a une question « Importer un fichier ») : Google Forms range les
fichiers reçus dans un dossier Drive au nom du formulaire, avec un sous-dossier par question.
Partagez **ce dossier** avec le compte de service, en Lecteur, sans notification. Les fichiers
déjà dedans héritent du partage.

Tant que ce n'est pas fait, rien ne casse : l'import passe par le lien public s'il existe, et les
photos se déposent à la main.

## 4. Vérifier

- Réglages > Import : l'import lit la feuille alors que son partage par lien est désactivé.
- Après un import appliqué, les photos apparaissent sur les fiches et dans Export >
  Trombinoscope.

## Google Workspace

L'outil n'a **pas besoin** de Google Workspace : un compte Google gratuit suffit pour tout ce qui
précède. Workspace (gratuit pour les associations via
[Google pour les associations](https://www.google.com/intl/fr/nonprofits/)) apporte surtout :

- **des drives partagés**, qui appartiennent à l'association et non à une personne : le
  formulaire, ses réponses et ses photos ne disparaissent pas avec le compte d'un bénévole qui
  part ;
- **des boîtes mail sur votre domaine**, utilisables comme adresse d'envoi de l'outil (voir
  [integrations.md](integrations.md#mails)).

*Prévu, pas encore construit* : recopier les justificatifs du budget dans un drive partagé de
l'association, avec la même arborescence que dans l'outil, en réutilisant le compte de service.

## Utiliser Gmail comme adresse d'envoi

Pour l'adresse d'envoi d'un événement (Réglages > Suivi et Mails > Adresse d'envoi) avec une
boîte Gmail ou Workspace : serveur `smtp.gmail.com`, port 465, et un **mot de passe
d'application** (le compte doit avoir la validation en deux étapes activée). Le mot de passe
habituel du compte est refusé par Google.
