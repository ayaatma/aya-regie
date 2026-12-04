# Sécurité

Aya Régie garde des données personnelles réelles : contacts, contacts d'urgence, régimes
alimentaires, remarques de santé, photos, comptes de l'association. Merci de nous aider à les
protéger.

## Signaler une faille

**Ne la décrivez pas dans une *issue* publique.** Utilisez le signalement privé de GitHub :
onglet **Security** du dépôt, puis **Report a vulnerability**.

Décrivez ce que la faille permet, comment la reproduire, et sur quelle version. N'accédez pas aux
données d'autres personnes au-delà de ce qu'il faut pour démontrer le problème, et ne testez pas
sur une installation qui n'est pas la vôtre.

L'outil est maintenu par une association bénévole : nous répondons dès que possible, et nous vous
tiendrons au courant de la correction.

## Versions concernées

Seule la dernière version de la branche `main` reçoit des corrections. Si vous hébergez votre
propre installation, mettez-la à jour régulièrement (voir
[docs/exploitation.md](docs/exploitation.md)).

## Ce que l'outil fait déjà

Les mesures en place sont décrites dans [docs/supabase.md](docs/supabase.md) et
[docs/exploitation.md](docs/exploitation.md) : droits par événement vérifiés par la base, double
authentification obligatoire pour la régie, limite de tentatives sur les codes d'accès, en-têtes
de sécurité, sauvegardes chiffrées, conservation limitée des données.
