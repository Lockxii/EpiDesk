# EpiDesk 1.2.1

Application personnelle de bureau, en français, indépendante d’Epitech. Windows x64 et Kubuntu x64. Aucun compte requis pour l’organisation locale.

## Ouvrir

- **Windows :** double-cliquer `EpiDesk.exe`. Aucun terminal, Node.js ou Rust n’est nécessaire. WebView2 est requis et présent sur les Windows récents ; l’installateur Windows fourni sait installer le runtime s’il manque.
- **Kubuntu :** ouvrir le paquet `.deb` puis installer. EpiDesk apparaît dans le menu des applications. Si le gestionnaire de paquets ne s’ouvre pas : `sudo apt install ./EpiDesk_1.2.1_amd64.deb`.
- **AppImage :** alternative autonome plus volumineuse ; rendre le fichier exécutable, puis l’ouvrir. Voir `docs/LINUX.md`.

## Dans l’app

Accueil, profil modifiable, projets avec dossier et dépôt Git, calendrier jour/semaine/mois, export iCalendar, notes enrichies, liens, recherche Ctrl+K, thèmes clair/sombre/système et sauvegardes exportables. Sidebar repliable, icône Epitech officielle, aucun bandeau marketing.

**Tickets :** fiche avec titre direct, contenu et propriétés séparés, actions fixes en bas ; palette intégrée avec code hexadécimal (sans sélecteur natif Windows). colonnes, priorités et palette personnalisables dans Paramètres → Tableau & couleurs. Ajouter, renommer, recolorer, supprimer ou déplacer les colonnes ; une suppression réaffecte les cartes. Les colonnes marquées terminées comptent pour la progression et les XP. Déplacement des cartes, ordre sauvegardé, commentaires modifiables, couleurs, étiquettes, checklists et filtres. Menus et réordonnancement utilisables au clavier.

**Agenda :** vues jour, semaine et mois, choix direct de date, déplacement et redimensionnement des événements. Glisser dans la grille pour créer un créneau ; zoom horaire, couleurs, récurrence hebdomadaire et export iCalendar. Échap annule un déplacement en cours.

**Notes :** gras, italique, soulignement, surlignage, titres et listes ; images par collage ou sélection de fichier. Les images sont compressées localement. Sauvegarde automatique après une courte pause et avant fermeture. Les anciennes notes restent lisibles.

**Interface :** icônes de projets détectées dans le titre puis les technologies, avec choix manuel possible. Formulaires compacts, menus hors des zones de clipping, défilement sans barres visibles, transitions respectant la réduction des animations.

**Focus :** Pomodoro, chronomètre, pauses, durée personnalisée et reprise en pause après fermeture. Le temps fermé ou suspendu n’est pas crédité. Les principes du timer Prométhée ont été étudiés statiquement avec REA puis adaptés ; voir `docs/promethee-analysis.md`. Le suivi des applications est désactivé par défaut et fonctionne pendant les sessions : nom de l’application et durée locale du jour seulement, sans titre de fenêtre ni URL. Windows natif ; Linux X11 avec xprop/xprintidle. Le suivi n’est pas disponible sous Wayland, le reste de l’app fonctionne.

**Progression :** Activité, GPA & modules et Badges séparés. Classement personnel des projets par temps de focus, à la semaine, au mois ou depuis le début, inspiré de l’analyse REA de Prométhée (`docs/promethee-progression.md`). 20 XP par ticket terminé, 100 par projet terminé, 2 par minute de focus terminée, 25 pour un profil nommé. Un niveau tous les 250 XP, badges calculés sur les réalisations. Les XP reflètent l’état actuel ; rouvrir un ticket retire les XP correspondants. Aucun résultat scolaire n’est inventé.

**GPA :** saisie manuelle du GPA du relevé, de 0 à 4. Les modules, leurs notes et leurs crédits alimentent une **estimation locale distincte** : somme(note × crédits) / somme(crédits notés). Ce calcul ne prétend pas reproduire toutes les règles pédagogiques d’Epitech.

**Rentrée :** 1er février 2027 proposé par défaut, à modifier dans le profil selon ta date exacte. Le kit de départ est optionnel : il ajoute trois projets personnels à explorer, pas des cours officiels.

## Agents

1. Ouvrir **Agents → Ajouter un agent**.
2. Choisir OpenAI, Claude, Gemini, Ollama ou Compatible (LM Studio, proxy compatible OpenAI…). Pour OpenAI, Claude et Gemini, **Mon compte** utilise ton abonnement via l’outil officiel installé sur l’ordinateur : Codex (compte ChatGPT), Claude Code (compte Claude Pro/Max) ou Gemini CLI (compte Google). « Se connecter » ouvre la connexion de l’outil ; EpiDesk ne voit ni mot de passe ni jeton. Les messages passent par l’entrée standard, l’outil tourne dans un dossier temporaire vide, sans outils de fichiers (Claude Code) ou en lecture seule (Codex), et les variables de clé API sont retirées pour que ce soit bien ton compte qui serve. Sinon, choisis **Clé API** et suis les étapes 3 et 4.
3. Renseigner l’adresse API, le modèle et, si nécessaire, une clé API. « Charger les modèles » permet de tester le serveur.
4. Discuter dans l’app. Un projet peut être choisi explicitement pour joindre son nom, sa description et jusqu’à 20 tickets au message.

Les abonnements web ChatGPT/Claude/Gemini ne fournissent pas automatiquement une clé API. Les raccourcis Codex, ChatGPT, Claude et Gemini ouvrent leurs sites ; les sessions web/CLI existantes ne sont pas importées. Aucun agent n’exécute de commandes sur tes fichiers. Les conversations sont locales ; seuls les messages envoyés et leur contexte explicitement choisi partent au fournisseur sélectionné. Les réponses arrivent complètes, sans streaming, avec un délai maximal de 120 secondes. Les modèles disponibles dépendent de ton fournisseur et de ton compte.

Les clés sont conservées dans le Gestionnaire d’identification Windows ou un coffre Linux compatible Secret Service. Elles ne figurent jamais dans le JSON exporté. En changeant de PC, renseigner à nouveau les clés. Un échec de coffre est affiché, sans repli vers du stockage en clair.

## My Epitech

Le raccourci ouvre <https://my.epitech.eu/>. La synchronisation authentifiée des notes, projets et emplois du temps n’est **pas encore implémentée** : aucun compte n’était disponible à la création. La future connexion devra utiliser une méthode d’accès officiellement autorisée et documentée. Aucun mot de passe d’école n’est collecté.

## Données et sauvegardes

- Windows : `%APPDATA%\fr.epidesk.desktop\workspace.json`.
- Linux : `${XDG_DATA_HOME:-~/.local/share}/fr.epidesk.desktop/workspace.json`.
- Une copie de la version précédente est écrite dans `workspace.previous.json` avant chaque sauvegarde, puis l’écriture principale est atomique. Il s’agit d’un filet de sécurité, pas d’un historique illimité.
- Paramètres → Exporter permet de transférer l’espace Windows ↔ Kubuntu. Importer valide le fichier, affiche son contenu résumé puis demande confirmation avant remplacement.
- Données de projets, notes, GPA et conversations non chiffrées dans le profil local de l’OS. Les clés API sont séparées dans le coffre système.
- Un seul processus EpiDesk peut ouvrir cet espace à la fois. La fermeture attend la sauvegarde ; une erreur d’écriture reste affichée.

## Développer

Node.js 22+ (testé avec 24), Rust stable ≥1.90, prérequis Tauri2. Windows : outils C++ Visual Studio et WebView2 ; Linux : voir le script et Dockerfile.

```sh
npm ci
npm run desktop
```

```sh
npm run build
npm test
cargo test --release --manifest-path src-tauri/Cargo.toml
npm run package -- --bundles nsis
```

Tests UI : `npm exec playwright -- test --config=playwright.prod.config.ts --workers=1`. Ils utilisent Edge headless sous Windows et des profils isolés. Adapter le champ `channel` pour un autre navigateur. Les connecteurs sont testés avec un serveur HTTP local simulé ; les fournisseurs payants nécessitent tes propres identifiants pour être vérifiés en direct.

## Identité et crédits

Palette vérifiée sur le site d’Epitech le 6 novembre 2026 : bleu `#013AFB`, vert `#00ff97`, corail `#ff5a3a`, rose `#ff1ef7`. Anton et IBM Plex Sans identifiées dans ses styles, associées ici à Poppins. Polices embarquées pour fonctionner hors connexion.

Sources : [Epitech](https://www.epitech.eu/), [icône officielle utilisée](https://www.epitech.eu/wp-content/uploads/Favicon-512.png), [campus de Lille](https://www.epitech.eu/ecole-informatique-lille/), [theSVG](https://thesvg.org/), [Tauri](https://v2.tauri.app/). Logos de fournisseurs téléchargés depuis theSVG. Voir `THIRD_PARTY.md` et `licenses/`.
