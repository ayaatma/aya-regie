# Développement

Ce document s'adresse aux personnes qui veulent modifier le code. Pour proposer une modification,
lire aussi [CONTRIBUTING.md](../CONTRIBUTING.md).

## Architecture

```
tools/               Le moteur de planning (TypeScript pur), les jeux de test et les commandes
  src/model.ts       Le modèle : personnes, pôles, créneaux, réglages
  src/plan.ts        Le document Plan et son numéro de format PLAN_FORMAT
  src/validate.ts    Les règles : chaque problème, son niveau, sa raison en français
  src/solver.ts      Le remplissage automatique
  src/import.ts      La lecture du formulaire
  src/*-cli.ts       Une commande npm par fichier (migrate, deploy, backup, generate...)
app/                 L'interface, React + Vite. Elle importe le moteur depuis tools/src, sans copie
  src/engine.ts      La seule porte d'entrée de l'interface vers le moteur
  src/screens/       Un fichier par écran ou carte de réglages
  src/store/         L'état du planning, les modifications, l'annuler / refaire
  src/persistence/   Le dialogue avec Supabase, la normalisation des plans anciens
  src/budget/, compta/, conduite/, sales/ ...   Les modules plus récents, chacun son dossier
db/
  schema.sql         Le schéma complet, pour une installation neuve
  migrations/        Chaque évolution du schéma, numérotée
  checks/            Requêtes de vérification
supabase/functions/  Les fonctions serveur (Deno), une par dossier
server/              Le relais HelloAsso en PHP
.claude/memory/      Les notes de conception : le pourquoi de chaque décision
```

**Le moteur tourne entièrement dans le navigateur.** La validation coûte quelques millisecondes,
donc les couleurs sont recalculées à chaque modification, sans délai. Le solveur tourne dans un
Web Worker : la grille reste utilisable pendant le calcul.

**Un planning s'enregistre en entier.** `write_plan_body` (dans la base) efface le contenu de
l'événement et le réécrit depuis le document JSON, et `load_plan` reconstruit ce document. C'est
simple et sûr, avec une conséquence : un champ oublié dans l'une des deux fonctions disparaît au
prochain enregistrement, sans erreur. D'où `schema-check` et la procédure plus bas.

Le budget et la compta, plus sensibles, s'écrivent ligne par ligne avec un journal, et non en
entier.

**Les notes de conception** sont dans `.claude/memory/`. Elles expliquent pourquoi chaque
fonctionnalité est faite ainsi, ce qui a été essayé et abandonné. Commencez par
`.claude/memory/MEMORY.md`, puis `project_engine_api.md` pour coder l'interface contre le moteur.
Elles sont écrites en anglais.

## Lancer en local

```bash
cd tools && npm install && npm run fixture -- --all   # écrit app/public/fixtures/
cd ../app && npm install && npm run dev
```

Sans `app/.env.local`, l'interface s'ouvre sur les jeux de test, et les modifications restent
dans le navigateur. Avec, elle se connecte au projet Supabase indiqué. Ajoutez
`http://localhost:5173/**` aux Redirect URLs du projet pour que les liens de connexion reviennent
sur votre machine.

## Tests

```bash
cd tools && npm test && npm run typecheck    # le moteur, l'import, les commandes, les fonctions
cd app   && npm test && npm run typecheck    # les modifications, le journal, les écrans
```

Les tests utilisent le lanceur intégré de Node (`node --test`), sans dépendance. Un test qui
échoue sans message peut figer le lanceur : lancez alors le fichier seul, avec un `timeout`.

Vérifications sur le schéma, sans base :

```bash
cd tools
npm run sql-check      # db/schema.sql et les migrations passent la grammaire de Postgres 17
npm run schema-check   # chaque champ du Plan fait l'aller-retour load_plan / write_plan_body
```

`sql-check` attrape la syntaxe, jamais les noms de colonnes : seule une exécution réelle les
vérifie. Les vérifications contre une vraie base sont dans
[exploitation.md](exploitation.md#vérifications).

**Captures d'écran** : `npm run shots` (dans `app/`) parcourt chaque onglet sur les jeux de test,
en thème clair et sombre, avec Chrome sans fenêtre, et écrit les images dans `app/shots/`.

## Ajouter un champ au planning

Dans cet ordre, et le point 2 est celui qu'on oublie :

1. Le champ dans `tools/src/model.ts` ou `plan.ts`.
2. **`PLAN_FORMAT` dans `tools/src/plan.ts` : +1, dans le même commit.** C'est ce numéro qui
   empêche un onglet resté ouvert sur l'ancienne version d'écraser le nouveau champ pour tout le
   monde.
3. La valeur par défaut dans `app/src/persistence/normalise.ts`, sinon un plan enregistré avant le
   champ fait planter l'écran qui le lit.
4. `db/schema.sql` : la colonne, `load_plan` et `write_plan_body`.
5. Une migration qui fait la même chose sur une base existante, ouverte par
   `-- migration-sequence: N` (le suivant), **plus**
   `update app_setting set number = <le nouveau PLAN_FORMAT> where name = 'min_plan_format';`.
6. Si l'information vient du formulaire : `tools/src/import.ts`. `reconcile.ts` refusera de
   compiler tant que le champ n'est pas déclaré comparable ou explicitement exclu.
7. `npm run schema-check`, `npm run sql-check`, les tests des deux paquets.
8. `npm run migrate -- --apply`, **puis** `npm run deploy`.

Un ré-import du formulaire met à jour les personnes déjà présentes sans toucher à leurs
affectations, à leur code d'accès ni aux corrections faites à la main : c'est la façon prévue de
remplir un nouveau champ.

**Toute migration doit aussi être recopiée dans `db/schema.sql`**, qui reste le miroir de toutes
les migrations : c'est lui qu'installe une base neuve.

## Jeux de test

```bash
cd tools
npm run generate                 # les scénarios de volume, dans tools/out/<scénario>/
npm run generate -- --list       # la liste des scénarios
npm run generate -- --volume=balanced --stress=headliner,debutants
npm run generate -- --seed=7     # une autre graine, résultats reproductibles
npm run orgas                    # out/orgas.csv, du Staff avec ses dates d'arrivée
npm run fixture -- --all         # les jeux que l'interface ouvre sans base
```

Chaque scénario produit les réponses au formulaire (`benevoles.csv`, dans la forme d'un export
Google Forms, colonnes pièges comprises), les pôles, les créneaux, la programmation, les codes
d'accès et un `resume.txt` qui dit si le scénario est aussi tendu qu'il le prétend.

**Ces fichiers s'importent par l'interface, ils ne s'écrivent pas dans la base** : le chemin testé
est celui des vraies réponses, liaison des colonnes comprise.

Toutes les données de test sont inventées (`@example.org`, `06 00 00 00 00`). N'utilisez jamais
de vraies données personnelles dans un test ou une capture.

## Règles du code

- **Le temps se compte en heures décimales depuis le début de l'événement.** 0 vaut l'heure
  d'ouverture, 18 vaut dix-huit heures plus tard. Les dates réelles n'apparaissent qu'à
  l'affichage et à l'export : les règles de planning échappent aux fuseaux et au passage de
  minuit.
- **Aucune règle de planning dans l'interface.** L'interface demande au moteur ce qui est permis
  (`blockersFor`) et affiche sa réponse.
- **Aucune règle de planning dans la base**, pour qu'un planning imparfait s'enregistre toujours.
- **Rien n'est écarté en silence.** Une ligne d'import incohérente est importée et signalée.
- **Rien n'est déplacé sans la régie.** Toute modification d'une affectation existante est une
  proposition à valider.
- **L'outil sert n'importe quel événement.** Un chiffre propre à un événement devient un réglage
  par événement, avec ce chiffre comme valeur par défaut.
- **Le texte affiché est en français, le code en anglais** (identifiants, commentaires, notes).
- **Pas de tiret cadratin (caractère U+2014) dans un texte affiché** : reformulez la phrase. Et un
  français neutre quand une phrase
  désigne une personne.
- **Aucun secret, aucune donnée personnelle réelle dans un fichier suivi par git.** Les fichiers
  `.env.local` et `.env.deploy.local` sont ignorés.

## Licence des contributions

Le projet est sous [AGPL-3.0-or-later](../LICENSE) : une contribution est publiée sous cette même
licence. Les composants tiers gardent la leur : notamment React, Vite et le client Supabase (MIT),
pdf.js (Apache 2.0), et le fond de carte des départements issu de
[france-geojson](https://github.com/gregoiredavid/france-geojson) (Licence Ouverte, données IGN et
INSEE).
