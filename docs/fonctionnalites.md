# Fonctionnalités

Ce document fait le tour de l'outil tel que la régie le voit. Pour l'installer, voir
[installation.md](installation.md).

## Les idées de base

**Un événement se joue en trois moments**, et l'outil aussi : le **montage** les jours d'avant,
l'**exploitation** (l'événement ouvert au public) et le **démontage** les jours d'après. Chaque
moment a sa grille et ses pôles. Le montage et le démontage n'apparaissent nulle part tant qu'ils
ne sont pas activés dans les réglages.

**Trois sortes de personnes travaillent sur l'événement** :

- les **bénévoles**, qui s'inscrivent par le formulaire et que le solveur peut répartir en
  respectant leurs contraintes ;
- le **Staff**, placé à la main et soumis à aucune règle d'heures ;
- les **Responsables**, membres du Staff à qui un pôle est confié. Une case « Régisseur Général »
  leur donne une vue sur tout l'événement.

S'y ajoutent les artistes, les invités et les prestataires, chacun avec sa fiche.

**La régie** désigne les personnes qui ont un compte et pilotent l'outil. Tous les autres
n'ont pas de compte : ils ouvrent leur page avec un **code d'accès personnel**.

**L'outil ne refuse jamais une modification.** Une règle enfreinte se voit en rouge, avec sa
raison en français, mais la régie peut toujours enregistrer un planning provisoirement imparfait.
Aucune règle de planning n'est une contrainte de base de données.

**Rien ne bouge sans la régie.** Le remplissage automatique produit des propositions, que la
régie accepte ou refuse. Un ré-import du formulaire ne réécrit jamais une correction faite à la
main.

## L'écran, groupe par groupe

L'interface est organisée en six groupes d'onglets.

### Planning

**Grille.** Un pôle par ligne, les heures en abscisse. Sur l'exploitation, chaque créneau dessine
une case par personne nécessaire : un créneau de cinq personnes montre cinq cases, pointillées
tant qu'elles sont à pourvoir. On glisse une personne depuis la liste des disponibles, on tire
le bord d'un créneau pour l'allonger, on verrouille ce qui ne doit plus bouger (cadenas).

- Au début d'un glisser, le moteur grise les cibles qui enfreindraient une règle. Le dépôt reste
  possible, et la raison s'affiche.
- **Le rouge désigne une case, jamais une personne** : ce bénévole, sur ce créneau, enfreint une
  règle. Un problème qui touche tout le créneau (que des débutants, par exemple) marque son bord.
- Le nom court d'une case désigne toujours une seule personne : le début du nom s'allonge juste
  assez pour distinguer deux homonymes. Un surnom donné au formulaire remplace le prénom.
- Sur le montage et le démontage, une barre est une personne sur ses propres heures, et les
  nuits non travaillées ne sont pas dessinées. Le Staff qui a déclaré ses dates d'arrivée est
  placé en un clic ; les bénévoles restent dans « Disponibles » jusqu'à ce qu'on les place.
- Au clavier : les flèches circulent de case en case, Suppr retire la personne, Échap
  désélectionne.
- Un mode édition (🖍️) permet de créer, étirer et supprimer des créneaux directement sur la
  grille.

**Remplissage Auto.** Le solveur tourne dans le navigateur (deux secondes environ pour un
événement de cent cinquante personnes). Il propose un lot de décisions : chaque décision est
autonome, et accepter un échange emporte ses deux moitiés. « Jusqu'à stabilité » enchaîne les
tours jusqu'à ce qu'aucune amélioration ne reste. Les places verrouillées ne bougent jamais. Un
même planning donne toujours le même résultat.

Ce que le solveur prend en compte, chaque critère pouvant être bloquant, pondéré ou ignoré dans
les réglages avancés : disponibilités jour par jour, tranches horaires préférées ou à éviter,
pôles choisis et leur rang, pôles refusés, binômes demandés et refusés, compétences requises,
niveau d'expérience, temps de repos, volume d'heures par personne, équipes à garder ensemble,
énergie (créneaux de nuit) et stabilité par rapport au planning existant.

### Personnes

**Personnes.** La liste de tout le monde, avec une fiche par personne : statut (inscription,
validée, annulée, liste d'attente), réponses au formulaire, photo, contacts d'urgence, régime
alimentaire, vêtements, code d'accès. La fiche se lit par défaut et s'édite avec 🖍️.
« Effacer cette personne » supprime réellement ses données (voir [exploitation.md](exploitation.md)).

**Invités.** Les types d'invitation et les personnes invitées, pour l'accueil.

**Accueil spécifique.** Tarifs à justifier et besoins d'accessibilité, lus depuis HelloAsso.

**Mails.** La validation des inscriptions et les mails de suivi groupés, avec leur journal
d'envoi (envoyé, échoué et pourquoi, renvoyer).

### Logistique

- **Artistes** : une fiche par artiste ou groupe (taille, changement de plateau, besoins,
  hébergement, frais de déplacement), qui définit aussi les fenêtres de programmation.
- **Catering** : combien de personnes mangent à chaque service, et ce qu'elles ne peuvent pas
  manger. Les repas se gagnent aux heures travaillées sur l'exploitation (paliers réglables) et se
  lisent sur les présences au montage et au démontage. La régie coche et décoche personne par
  personne, et seules ses corrections sont enregistrées. Export CSV pour le traiteur.
- **Billetterie** : ce que l'accueil remet à chacun (bracelets, tickets boisson).
- **Vêtements** : tailles lues du formulaire, choix par statut, commande en CSV.
- **Magasin** : le matériel prêté ou possédé, attendu, en stock, sorti ou rendu.
- **Équipes** : les groupes que le solveur garde ensemble.
- **Activités annexes** : pré-montage, week-ends de préparation, listes sans grille.

### Suivi

- **Ventes** : les ventes HelloAsso des formulaires choisis, comparées aux éditions passées,
  avec une carte de provenance des participants (sans aucune donnée personnelle).
- **Tableau de bord** : besoin, offre et écart par pôle et par tranche, créneaux incomplets,
  alertes.
- **Types de personnes** : ce qui distingue bénévoles, Staff et Responsables selon les règles de
  l'événement.
- **Historique** : chaque enregistrement est une version. On peut nommer une version, la
  comparer et revenir en arrière. Un journal dit qui a fait quoi.

### Compta

- **Budget** : prévisionnel et réalisé par poste, scénarios de recettes, pièces justificatives
  (factures, tickets) déposées dans l'outil, notes de frais exportées en tableur, bons de caisse
  pour les dépenses en espèces sans justificatif.
  Par défaut le tableau montre la référence, l'atterrissage et le payé ; « Vue avancée » ajoute
  le calcul, l'incertitude, le statut, l'écart et le facturé. Les compteurs de pièces (justificatifs,
  remboursements, factures à payer) sont dans la Synthèse : un clic ouvre le Budget filtré.
  La note d'une ligne s'affiche sur la ligne. **Prévisionnels** : la référence peut être enregistrée
  sous un nom à tout moment (et l'est à chaque mise à jour depuis le tableur de la compta) ; l'onglet
  compare les références enregistrées, ligne par ligne, et le Budget peut lire l'une d'elles.
  **Contrats artistes** : cession ou cachet, négociation, contrat, acompte, et les coûts autour
  (transport, logement, location technique, accommodations spéciales) saisis sur la fiche de l'acte.
  Chaque coût a une seule ligne dans le Budget pour tous les actes (« Transport des artistes »,
  « Hébergement des artistes »…), liée aux contrats. Une pièce posée sur cette ligne indique son
  acte ; la fiche de la ligne montre, acte par acte, le prévu du contrat et le facturé. Les lignes
  par acte d'une version précédente sont proposées au regroupement (leurs pièces suivent avec leur
  acte, leurs références s'ajoutent).
  En mode Loto Tekno, **Lots du loto** : parties, manches (quine, double quine, carton plein) avec
  leur budget en valeur de lots, articles achetés ou donnés, démarches auprès des donateurs.
  Un don se relie à sa démarche depuis la fiche de l'article (ou « + Créer la démarche ») ou par
  « Lier un article » sur la démarche ; une démarche peut donner plusieurs articles. Un don sans
  démarche et une démarche accordée sans article sont signalés. « Rapprocher dons et démarches »
  propose les paires par le nom du donateur (aussi après un import CSV) : rien n'est relié avant
  validation. Un achat à prix réduit se saisit avec sa valeur et son coût réel : l'écart n'est pas
  un don et ne compte pas dans les contributions en nature.
- **Compta de l'association**, au-dessus des événements : comptes bancaires, import des relevés
  PDF, rapprochement bancaire avec les pièces des budgets, projets analytiques. Rôles trésorier
  (écrit) et bureau (lit). Le lecteur de relevés ne connaît aujourd'hui que le format du Crédit
  Mutuel : une contribution pour d'autres banques est bienvenue.

### Réglages

- **Réglages** : dates et heures de l'événement, pôles et sous-pôles, créneaux, compétences,
  tranches horaires, règles avancées du solveur, accès des membres de la régie, informations
  pratiques, données personnelles et conservation.
  **Mode Loto Tekno** : pour un événement en deux parties, un loto puis une soirée. Il affiche
  dans le Budget les cartons compris dans les places et achetés sur place, les lots de chaque
  partie, la jauge et le panier bar du loto. Désactivé par défaut pour un nouvel événement : le
  Budget n'en montre et n'en compte rien.
- **Suivi et Mails** : les étapes de suivi après inscription (une question oui / non, une
  confirmation), les modèles de mails, l'adresse d'envoi propre à l'événement, les liens WhatsApp
  par pôle.
- **Contreparties** : ce que chaque type de personne reçoit (repas, tickets, entrées).
- **Montage / Démontage** : dates, heures non travaillées, pôles et événements ponctuels de
  chaque phase.
- **Import** : lecture du formulaire (Google Sheets ou CSV). Les colonnes sont reconnues par
  mots-clés, les réponses en texte libre sont interprétées et ce qui est incertain est montré
  avant d'appliquer, « À régler ». Rien n'est jamais écarté : une ligne incohérente est importée
  **et** signalée. Le premier import propose de régler l'événement d'après le formulaire.
- **Export** : feuilles imprimables, trombinoscope, contacts et codes d'accès en CSV.

## Ce que voient les personnes sans compte

**La page personnelle** (`/?code=...`) s'ouvre avec le code d'accès, sur téléphone. Elle
montre :

- ses créneaux sur une frise, et le résumé de ce qui l'attend ;
- ses responsables et les personnes de ses créneaux, avec leur photo ;
- sa propre photo, qu'elle envoie et cadre elle-même ;
- les étapes de suivi auxquelles répondre (« Viens-tu au montage ? ») ;
- un bouton pour signaler une erreur sur sa fiche.

Le code disparaît de la barre d'adresse dès l'ouverture et reste mémorisé sur l'appareil.

**La page Responsable** montre en plus le détail des pôles dont la personne a la charge, et
seulement ceux-là. Personne dans cette vue ne lit les codes d'accès des autres.

## Le travail à plusieurs

Plusieurs membres de la régie peuvent travailler en même temps : chacun voit qui est connecté et
sur quel onglet, et les modifications des autres arrivent en direct. Si deux personnes modifient
la même chose, les modifications non enregistrées sont rejouées sur la version la plus récente
plutôt que perdues.

Chaque membre de la régie est invité sur un événement précis, avec le rôle `admin` (gère les
accès) ou `regie`. Personne ne voit un événement auquel il n'a pas été invité.
