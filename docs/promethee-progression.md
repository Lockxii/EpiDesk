# Progression — inspiration Prométhée

Analyse statique locale du 6 novembre 2026 avec REA, sans ouverture de compte, lecture des données utilisateur ou exécution des bundles.

Artefact : Promethee 1.3.35 `resources/app.asar`. REA installé en cache npm, repo de référence `Documents/Codex/2026-10-22/sal/work/rea`. Evidence `ev_26c6aa9eaf29780ae225e8c6fd427b390526ead0ebcdafbf1674b999bd245128`, trois fichiers sélectionnés :

- `leaderboardChrome-iucQsZpr.js` : lignes avec rang, identité, information secondaire et métrique alignée ; navigation de période ; animations de variation respectant la réduction des mouvements.
- `leaderboardPeriods-C4LnB-A7.js` : périodes de semaine et de mois, changement de période avec transition.
- `SessionRankScreen-DJo5cyrG.js` : score et paliers, position propre à l’utilisateur, voisins de classement et catégories. Ces règles communautaires ne sont pas reprises comme des résultats scolaires.

EpiDesk adapte la lisibilité et les périodes : trois onglets Activité, GPA & modules, Badges ; classement personnel des projets par temps de focus, filtre semaine/mois/tout, rang et métrique alignés. Aucun autre étudiant, classement de campus ou score communautaire n’est inventé. Le GPA officiel saisi reste séparé de l’estimation locale pondérée par crédits.

REA a conservé les contradictions d’intégrité des modules natifs unpacked déjà signalées lors de l’analyse Focus ; ces modules ne sont ni exécutés ni redistribués. Cette preuve est statique et limitée aux trois fichiers sélectionnés. Le résumé JSON est conservé dans le dossier de travail `promethee-inspection/rea-progression-summary.json`.

Notes enrichies : éditeur natif sans bibliothèque supplémentaire. Les commandes d’édition préservent l’historique d’annulation ; l’API execCommand est ancienne mais conserve ce comportement dans les moteurs ciblés. [Documentation MDN](https://developer.mozilla.org/en-US/docs/Web/API/Document/execCommand). Le HTML collé est filtré par liste blanche, les images distantes sont retirées, les images locales sont compressées avant sauvegarde.
