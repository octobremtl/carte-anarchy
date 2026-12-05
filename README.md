# Carte de scène — Anarchy 2.0

Carte partagée en direct : le MJ téléverse une image de carte, chacun ajoute et déplace des jetons, les mouvements apparaissent chez tout le monde.

- **Joueurs** : ajoutent et déplacent les jetons PJ.
- **MJ** (bouton MJ + code dans `config.js`) : change la carte, ajoute des PNJ, les masque/révèle, change leur taille, supprime.
- Toucher un jeton ouvre sa fiche. Glisser le fond pour se déplacer, pincer ou molette pour zoomer.
- Plusieurs salles : ajouter `#nom-de-salle` à la fin de l'adresse.

## Mise en place de Firebase (une fois)

1. Va sur https://console.firebase.google.com, crée un projet (Google Analytics : non).
2. Menu **Build > Realtime Database > Créer une base de données**, choisis une région, démarre en **mode verrouillé**.
3. Onglet **Règles** : colle le contenu de `database.rules.json`, puis **Publier**.
4. **Paramètres du projet** (roue dentée) > **Tes applications** > icône **Web `</>`**, donne un nom, pas besoin d'hébergement.
5. Copie l'objet `firebaseConfig` affiché et colle ses valeurs dans `config.js` (vérifie que `databaseURL` est présent).

Les images sont compressées et stockées dans la base elle-même : aucun forfait payant n'est nécessaire.

## Remarque sur la sécurité

Le code MJ n'est pas un vrai verrou : quelqu'un qui lit le code source peut le trouver, et toute personne qui connaît l'adresse peut modifier la salle. C'est suffisant pour une table d'amis, pas pour des données sensibles.
