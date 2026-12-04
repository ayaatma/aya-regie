# Contribuer à Aya Régie

Merci de vouloir améliorer l'outil ! Il sert des associations qui organisent des événements avec
de vraies personnes : chaque contribution compte, et chaque bug évité aussi.

## Les façons d'aider

- **Signaler un problème** : ouvrez une *issue* en décrivant ce que vous faisiez, ce que vous
  attendiez et ce qui s'est passé. Une capture d'écran aide, **à condition de masquer les noms,
  téléphones et adresses** des personnes réelles.
- **Proposer une idée** : une *issue* qui raconte le besoin de votre événement, plutôt que la
  solution. L'outil sert n'importe quel événement : une idée qui se règle par événement a plus de
  chances d'entrer.
- **Améliorer la documentation** : une explication qui vous a manqué en installant manquera aux
  suivants.
- **Écrire du code** : voir plus bas.
- **Soutenir l'association** :
  [un don sur HelloAsso](https://www.helloasso.com/associations/association-aya-atma/formulaires/2).

Vous avez modifié l'outil pour votre association ? La licence AGPL vous demande de publier votre
version si d'autres personnes l'utilisent. Le plus simple pour tout le monde est de proposer vos
modifications ici.

## Proposer du code : la pull request

Toute modification passe par une *pull request* (PR), relue avant d'entrer dans `main`. Si vous
travaillez avec Claude Code ou une autre IA, elle peut faire chaque étape pour vous : le fichier
[CLAUDE.md](CLAUDE.md) lui donne ces règles.

### 1. Avant de coder

- Pour un changement important, ouvrez d'abord une *issue* pour en parler : cela évite de coder
  dans une direction que le projet ne peut pas suivre.
- Lisez [docs/developpement.md](docs/developpement.md) (règles du code, procédure « ajouter un
  champ au planning ») et `.claude/memory/MEMORY.md` (notes de conception).

### 2. Préparer sa copie

```bash
# sans droit d'écriture sur le dépôt : faites d'abord un fork sur GitHub
gh repo fork ayaatma/aya-regie --clone
cd aya-regie
git config core.hooksPath .githooks      # active la vérification avant chaque commit
git checkout -b ma-modification          # une branche par sujet
```

### 3. Vérifier avant d'ouvrir la PR

Tout doit passer :

```bash
cd tools
npm run fixture -- --all                 # régénère les jeux de test de l'interface
npm test && npm run typecheck && npm run sql-check && npm run schema-check
cd ../app
npm test && npm run typecheck
```

Et si l'interface change, un coup d'œil sur les captures : `npm run shots` dans `app/`.

### 4. Mettre à jour la documentation

Dans la même PR, et non « plus tard » :

- `docs/` si un comportement, un réglage, un secret, une commande ou une étape d'installation
  change ;
- `README.md` si c'est visible par les utilisateurs ;
- `.claude/memory/` si un choix de conception ou une limite est découvert.

### 5. Ouvrir la PR

```bash
git push -u origin ma-modification
gh pr create --base main --title "Titre court en français" --body-file description.md
```

La description dit :

- **ce qui change pour la régie**, en une ou deux phrases ;
- **migration** : oui ou non (quel fichier) ;
- **déploiement** : le front, et quelles fonctions serveur ;
- **tests** : ce qui a été ajouté, et que les deux suites passent ;
- **docs** : ce qui a été mis à jour.

### 6. Ensuite

Une personne qui maintient le projet relit la PR, pose des questions ou propose des changements.
Poussez vos corrections sur la même branche : la PR se met à jour toute seule.

### Ce qui fait accepter une contribution

- Les textes affichés sont en français, clairs pour une personne bénévole non technicienne.
- Aucune modification d'une affectation existante sans validation par la régie.
- Aucune donnée silencieusement écartée : ce qui ne se lit pas est signalé.
- Une migration recopiée dans `db/schema.sql`, numérotée par `-- migration-sequence: N`.
- Des tests pour la logique (le moteur et les parties pures sont faits pour ça).
- Aucun secret, aucune donnée personnelle réelle dans le code, les tests ou les captures. Et
  rien de propre à votre organisation : ni le formulaire réel, ni vos chiffres, ni vos
  événements, ni votre façon de fonctionner en interne. Gardez ces notes dans un dépôt privé à
  côté (voir [CLAUDE.md](CLAUDE.md)).

## Licence

En proposant une contribution, vous acceptez qu'elle soit publiée sous la licence du projet,
[GNU AGPL v3.0 ou ultérieure](LICENSE).

## Sécurité

Une faille de sécurité ne se signale pas dans une *issue* publique : voir [SECURITY.md](SECURITY.md).
