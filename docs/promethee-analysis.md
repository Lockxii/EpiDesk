# Focus — observations Promethee

Analyse statique locale du 6 novembre 2026, sans exécution de code Promethee, lecture des données utilisateur, ni accès à un compte.

- Outil REA : repo local `Documents/Codex/2026-10-22/sal/work/rea`, documentation du workflow `analyze-javascript-application`; runtime REA déjà présent dans le cache npm.
- Artefact : `AppData/Local/Promethee/app-1.3.35/resources/app.asar`. Le raccourci 1.3.30 était ancien.
- Evidence REA initiale : `ev_733d9a1e9d90c2cc10eef327414c0f77e2b498f0bccf8880b2467eae4204eb0f` (4 fichiers JS analysés, aucune erreur de syntaxe).
- Evidence REA ciblée timer : `ev_756c54b093176802681a6e5c6c96ed4e1dc00d6260bfe3ae2f12ac8f521d5d5f` (2 fichiers JS, 3 200 octets, aucune erreur de syntaxe). Preuves JSON conservées dans le dossier de travail frère `promethee-inspection`.

## Observé dans les fichiers distribués

- `.vite/renderer/main_window/assets/sessionTicker-BimZQkfa.js` : état de session avec début et pauses cumulées; projection du temps écoulé depuis une ancre `performance.now()`; intervalle utilisé uniquement pour rafraîchir l’affichage.
- `.vite/renderer/main_window/assets/appBreakdown-D6oth5jg.js` : exclusion des processus shell; agrégation par nom d’application; calcul des proportions avec bornes explicites et valeurs non finies ignorées.
- `.vite/renderer/main_window/assets/appAliases-CcRX619Z.js` : normalisation des noms Windows et alias de Visual Studio Code.
- `.vite/build/index-BReDKkHL.js`, lu statiquement de manière ciblée : sonde de fenêtre au premier plan, temps d’inactivité, série d’échantillons; calcul des durées de session après soustraction des pauses. Promethee peut aussi lire titres/URL, ce qui n’est pas repris dans EpiDesk.

## Adaptation dans EpiDesk

Implémentation originale, sans redistribution des bundles Promethee : horloge monotone, reprise depuis un état toujours en pause, compteur ou Pomodoro, sauvegarde du temps réellement effectué, limite 180 minutes cohérente avec le modèle. Une interruption d’intervalle supérieure à 30 secondes met le timer en pause.

Suivi facultatif des applications pendant les sessions seulement, échantillon toutes les 5 secondes; abandon après 60 secondes d’inactivité ou trou supérieur à 15 secondes. Deux échantillons concordants sont nécessaires : les changements fréquents d’application peuvent être sous-comptés. Seuls nom et durée agrégée du jour sont conservés; aucune fenêtre, aucun titre, aucun historique URL. Windows : APIs Win32 natives. Linux : X11 avec `/usr/bin/xprop` et `/usr/bin/xprintidle`; Wayland explicitement indisponible. Aucune commande shell ni exécution arbitraire.

## Limites de preuve

REA signale des différences d’intégrité sur des modules natifs unpacked de l’installation. L’analyse a été relancée avec `record-and-continue` afin de conserver ce constat; ces modules n’ont pas été exécutés. La preuve concerne le contenu distribué et des comportements déduits du code, pas une reproduction de Promethee en fonctionnement. La couverture est volontairement limitée aux fichiers choisis.
