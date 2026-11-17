# EpiDesk 1.4.0

Application personnelle de bureau, en français, indépendante d’Epitech. Windows x64 et Kubuntu x64. Aucun compte requis pour l’organisation locale.

## Ouvrir

- **Windows :** double-cliquer `EpiDesk.exe`. Aucun terminal, Node.js ou Rust n’est nécessaire. WebView2 est requis et présent sur les Windows récents ; l’installateur Windows fourni sait installer le runtime s’il manque.
- **Kubuntu :** ouvrir le paquet `.deb` puis installer. EpiDesk apparaît dans le menu des applications. Si le gestionnaire de paquets ne s’ouvre pas : `sudo apt install ./EpiDesk_1.3.0_amd64.deb`.
- **AppImage :** alternative autonome plus volumineuse ; rendre le fichier exécutable, puis l’ouvrir. Voir `docs/LINUX.md`.

## Dans l’app

Accueil, profil modifiable, projets avec dossier et dépôt Git, calendrier jour/semaine/mois, import et export iCalendar, notes enrichies, liens, thèmes clair/sombre/système et sauvegardes exportables. Sidebar repliable, icône Epitech officielle, aucun bandeau marketing.

**Recherche et annulation :** Ctrl+K cherche dans les pages, projets, tickets, notes (titre, étiquettes et contenu), événements, liens et discussions. Supprimer un ticket, une note, un événement (ou sa série), un projet, un lien ou une discussion affiche un bouton « Annuler » pendant quelques secondes.

**Notifications :** fin d’une session Focus quand la fenêtre n’est pas au premier plan, événement qui commence dans les dix minutes, échéances du jour et du lendemain une fois par jour. Désactivables dans Paramètres → Interface. La taille et la position de la fenêtre sont mémorisées.

**Tickets :** fiche avec titre direct, contenu et propriétés séparés, actions fixes en bas ; palette intégrée avec code hexadécimal (sans sélecteur natif Windows). colonnes, priorités et palette personnalisables dans Paramètres → Tableau & couleurs. Ajouter, renommer, recolorer, supprimer ou déplacer les colonnes ; une suppression réaffecte les cartes. Les colonnes marquées terminées comptent pour la progression et les XP. Déplacement des cartes, ordre sauvegardé, commentaires modifiables, couleurs, étiquettes, checklists et filtres. Menus et réordonnancement utilisables au clavier.

**Agenda :** vues jour, semaine et mois, choix direct de date, déplacement et redimensionnement des événements. Glisser dans la grille pour créer un créneau ; zoom horaire, couleurs, répétition (chaque jour, semaine, deux semaines ou mois, un an au plus) et suppression d’une série entière. Import de fichiers `.ics` (événements simples et récurrents, heures UTC converties, doublons ignorés, annulable) et export iCalendar. Échap annule un déplacement en cours.

**Notes :** gras, italique, soulignement, surlignage, titres et listes ; images par collage ou sélection de fichier. Les images sont compressées localement et, dans l’app de bureau, enregistrées comme fichiers à côté des données. Étiquettes avec filtre, export Markdown ou page web autonome, impression/PDF. Sauvegarde automatique après une courte pause et avant fermeture. Les anciennes notes restent lisibles.

**Interface :** icônes de projets détectées dans le titre puis les technologies, avec choix manuel possible. Formulaires compacts, menus hors des zones de clipping, défilement sans barres visibles, transitions respectant la réduction des animations.

**Focus :** Pomodoro, chronomètre, pauses, durée personnalisée et reprise en pause après fermeture. Le temps fermé ou suspendu n’est pas crédité. Les principes du timer Prométhée ont été étudiés statiquement avec REA puis adaptés ; voir `docs/promethee-analysis.md`. Le suivi des applications est désactivé par défaut et fonctionne pendant les sessions : nom de l’application et durée locale du jour seulement, sans titre de fenêtre ni URL. Windows natif ; Linux X11 avec xprop/xprintidle. Le suivi n’est pas disponible sous Wayland, le reste de l’app fonctionne.

**Progression :** Activité, GPA & modules et Badges séparés. Classement personnel des projets par temps de focus, à la semaine, au mois ou depuis le début, inspiré de l’analyse REA de Prométhée (`docs/promethee-progression.md`). 20 XP par ticket terminé, 100 par projet terminé, 2 par minute de focus terminée, 25 pour un profil nommé. Un niveau tous les 250 XP, badges calculés sur les réalisations. Les XP reflètent l’état actuel ; rouvrir un ticket retire les XP correspondants. Aucun résultat scolaire n’est inventé.

**GPA :** saisie manuelle du GPA du relevé, de 0 à 4. Les modules, leurs notes et leurs crédits alimentent une **estimation locale distincte** : somme(note × crédits) / somme(crédits notés). Ce calcul ne prétend pas reproduire toutes les règles pédagogiques d’Epitech.

**Rentrée :** 1er février 2027 proposé par défaut, à modifier dans le profil selon ta date exacte. Le kit de départ est optionnel : il ajoute trois projets personnels à explorer, pas des cours officiels.

## Agents

1. Ouvrir **Agents → Ajouter un agent**.
2. Choisir OpenAI, Claude, Gemini, Ollama, Compatible (LM Studio, proxy compatible OpenAI…) ou **Local** (voir plus bas). Pour OpenAI, Claude et Gemini, **Mon compte** utilise ton abonnement via l’outil officiel installé sur l’ordinateur : Codex (compte ChatGPT), Claude Code (compte Claude Pro/Max) ou Gemini CLI (compte Google). « Se connecter » ouvre la connexion de l’outil ; EpiDesk ne voit ni mot de passe ni jeton. Les messages passent par l’entrée standard, l’outil tourne dans un dossier temporaire vide, sans outils de fichiers (Claude Code) ou en lecture seule (Codex), et les variables de clé API sont retirées pour que ce soit bien ton compte qui serve. Sinon, choisis **Clé API** et suis les étapes 3 et 4.
3. Renseigner l’adresse API, le modèle et, si nécessaire, une clé API. « Charger les modèles » permet de tester le serveur.
4. Discuter dans l’app. Un projet peut être choisi explicitement pour joindre son nom, sa description et jusqu’à 20 tickets au message.

Les abonnements web ChatGPT/Claude/Gemini ne fournissent pas automatiquement une clé API. Les raccourcis Codex, ChatGPT, Claude et Gemini ouvrent leurs sites ; les sessions web/CLI existantes ne sont pas importées. Aucun agent ne lance de programme ni ne supprime quoi que ce soit ; un agent qui a des outils peut lire et écrire des fichiers texte dans les dossiers qui lui sont ouverts (voir « Outils des agents »). Les conversations sont locales ; seuls les messages envoyés et leur contexte explicitement choisi partent au fournisseur sélectionné. Les réponses des agents à clé API et du modèle local s’écrivent en direct, avec un bouton **Arrêter** qui garde le texte déjà reçu ; les agents « Mon compte » répondent en une fois. Les réponses sont mises en forme (Markdown : titres, listes, tableaux, code copiable) sans jamais interpréter de HTML. Les modèles disponibles dépendent de ton fournisseur et de ton compte.

**Chat rapide :** Ctrl+J ou le bouton de la barre latérale ouvre un panneau de discussion par-dessus la page en cours, avec les mêmes agents et conversations. Le bouton **Agrandir** lui donne presque toute la fenêtre ; le choix est retenu.

**Outils des agents :** un agent peut agir, pas seulement répondre. Activé par défaut pour l’agent Local ; sur option pour OpenAI, Gemini, Ollama et les serveurs compatibles (les résultats des outils partent alors chez le fournisseur) ; indisponible pour Claude par clé API et pour les connexions « Mon compte ». Le bouton **Outils** sous la zone de saisie les coupe à tout moment.

- *Dans EpiDesk* : créer et modifier des projets, des tickets (statut, priorité, échéance, sous-tâches, commentaire), des notes (écrites en Markdown, converties et filtrées comme tout contenu de note) et des événements ; enregistrer un lien ; chercher dans tout l’espace.
- *Fichiers* : lister, chercher par nom puis dans le contenu, lire, créer et modifier des fichiers texte, dans les seuls dossiers ouverts à l’agent : le dossier Artefacts, le dossier de chaque projet qui en a un, et ceux ajoutés dans sa configuration (dix au plus). Les dossiers système, les données des applications, un disque entier et le dossier personnel entier sont refusés ; un chemin ne peut pas sortir de son dossier ; les programmes et scripts système (`.exe`, `.bat`, `.ps1`…) ne peuvent pas être écrits ; un fichier fait 400 Ko au plus.
- *Artefacts* : un document ou un script demandé est enregistré dans `Documents/EpiDesk` sous un nom libre, sans jamais remplacer un fichier existant, et s’ouvre depuis la réponse. L’agent annonce d’abord le fichier (son nom seulement), puis écrit son contenu comme une réponse ordinaire, affichée au fur et à mesure : c’est ce texte qui est enregistré (le bloc de code pour un fichier de code, le document sans sa phrase d’introduction pour un texte). Il en va de même pour créer ou remplacer un fichier entier dans un dossier de projet. Un fichier de ce type par réponse. **Ouvrir** ne lance l’application par défaut que pour les documents, images et fichiers source qui s’ouvrent dans un éditeur ; un script (`.js`, `.py`, `.sh`…), que Windows ou un interpréteur pourrait exécuter à l’ouverture, est seulement affiché dans son dossier.
- *Confirmation* : toute écriture hors du dossier Artefacts affiche le fichier et le changement, avec **Autoriser** et **Refuser**, sauf si « Modifier les fichiers sans demander » est activé pour cet agent. Avant chaque remplacement, l’ancienne version est copiée dans `file-history/` du dossier de données (les 60 dernières).
- *Dates* : l’agent transmet les mots de la demande (« demain », « vendredi », « lundi prochain », « dans 3 jours », « 5 décembre », `24/12`) et EpiDesk calcule le jour ; un nom de jour désigne sa prochaine occurrence après aujourd’hui.
- Aucun outil ne supprime, ne déplace ni n’exécute quoi que ce soit.

Les actions d’une réponse sont listées sous celle-ci, réussies ou non. Avec **Réflexion**, le raisonnement du modèle s’affiche pendant qu’il s’écrit, puis reste repliable au-dessus de la réponse. Une réponse enchaîne au plus huit séries d’actions.

**Contexte de l’espace :** l’agent Local reçoit avec chaque message un résumé en lecture seule de l’espace (projets, tickets ouverts, événements des 14 prochains jours, titre et début des notes, scolarité, temps de focus), ajouté à ses instructions et jamais enregistré dans la conversation. Il peut donc répondre à « qu’est-ce qui est en retard ? » sans rien recopier. Les dates y sont déjà interprétées (« demain », « en retard de 2 jours ») parce qu’un petit modèle compte mal les jours ; il peut malgré tout se tromper sur un détail. Pour les autres agents, l’interrupteur « Connaît mon espace EpiDesk » de la configuration est désactivé au départ, car ces informations partiraient chez le fournisseur à chaque message.

### Modèle local (Bonsai)

L’agent **Local** fait tourner [Bonsai 2 · 9B](https://huggingface.co/prism-ml/Ternary-Bonsai-2-9B-gguf) sur l’ordinateur avec `llama-server` (llama.cpp). Rien ne quitte la machine.

1. Installer llama.cpp : sous Windows `winget install ggml.llamacpp` (le fichier `Q2_0` fonctionne à partir de la version b11556), ou l’archive de la [version PrismML](https://github.com/PrismML-Eng/llama.cpp/releases/latest) pour les fichiers `PQ2_0`/`PTQ1_0` et les meilleures performances (avec une carte NVIDIA, prendre l’archive `cuda` et son `cudart`). EpiDesk trouve `llama-server` dans le PATH, dans l’installation winget, dans `runtime/` de son dossier de données, ou via « Choisir le fichier… ». EpiDesk ne télécharge jamais de programme.
2. Dans la configuration de l’agent, cliquer sur **Télécharger** : le modèle (2,6 Go) arrive dans `models/` du dossier de données, avec reprise si le téléchargement est interrompu. Tout fichier `.gguf` déposé dans ce dossier est proposé aussi.
3. Écrire : le serveur démarre au premier message (quelques secondes), n’écoute que sur 127.0.0.1, reste chargé tant qu’il sert et s’arrête après dix minutes d’inactivité ou à la fermeture d’EpiDesk. « Réfléchir avant de répondre » active la phase de raisonnement du modèle (plus lent).

Ollama ne sait pas charger ces fichiers ternaires : utiliser l’agent Local pour Bonsai, et l’agent Ollama pour les modèles Ollama.

Repères de vitesse, même fichier `Q2_0`, portable RTX 5070 8 Go :

| Moteur | Génération | Premier mot (modèle chargé) | Premier message |
| :--- | ---: | ---: | ---: |
| Version PrismML, CUDA 13.3 (build 12128) | 52 à 64 jetons/s | 0,4 s | environ 4 s |
| llama.cpp de winget, Vulkan (b12395) | 5,8 jetons/s | 1,4 s | environ 16 s |

Avec une carte NVIDIA, prendre la version PrismML : décompresser l’archive `…-bin-win-cuda-13.3-x64.zip` et `cudart-llama-bin-win-cuda-13.3-x64.zip` dans un même sous-dossier de `runtime/` (dossier de données), où EpiDesk la trouve avant toute autre. Elle occupe environ 3,3 Go de mémoire vidéo avec ce modèle.

Les clés sont conservées dans le Gestionnaire d’identification Windows ou un coffre Linux compatible Secret Service. Elles ne figurent jamais dans le JSON exporté. En changeant de PC, renseigner à nouveau les clés. Un échec de coffre est affiché, sans repli vers du stockage en clair.

## My Epitech

Le raccourci ouvre <https://my.epitech.eu/>. La synchronisation authentifiée des notes, projets et emplois du temps n’est **pas encore implémentée** : aucun compte n’était disponible à la création. La future connexion devra utiliser une méthode d’accès officiellement autorisée et documentée. Aucun mot de passe d’école n’est collecté.

## Données et sauvegardes

- Windows : `%APPDATA%\fr.epidesk.desktop\workspace.json`.
- Linux : `${XDG_DATA_HOME:-~/.local/share}/fr.epidesk.desktop/workspace.json`.
- L’écriture principale est atomique et ne bloque pas la fenêtre. `workspace.previous.json` garde l’état d’avant la session (renouvelé au plus toutes les dix minutes) et `backups/workspace-AAAA-MM-JJ.json` une copie par jour pendant dix jours ; Paramètres → Données les liste et permet de les restaurer.
- À côté de `workspace.json` : `attachments/` (pièces jointes des tickets), `media/` (images des notes), `models/` (modèles locaux), `local-ai.json` (emplacement de llama-server, propre à chaque ordinateur). Les fichiers que plus rien ne référence attendent 30 jours dans un sous-dossier `.bin` avant d’être effacés.
- Paramètres → Exporter permet de transférer l’espace Windows ↔ Kubuntu : les images des notes sont remises dans le fichier exporté (les pièces jointes des tickets et les modèles restent sur l’ordinateur). Importer valide le fichier, affiche son contenu résumé puis demande confirmation avant remplacement.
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

Tests UI : `npm exec playwright -- test --config=playwright.prod.config.ts`. Vérification de l’app de bureau elle-même (images en fichiers, sauvegardes, moteur local simulé, arrêt du moteur) : voir l’en-tête de `scripts/native-check.mjs`. Ils utilisent Edge headless sous Windows et des profils isolés. Adapter le champ `channel` pour un autre navigateur. Les connecteurs sont testés avec un serveur HTTP local simulé ; les fournisseurs payants nécessitent tes propres identifiants pour être vérifiés en direct.

## Identité et crédits

Palette vérifiée sur le site d’Epitech le 6 novembre 2026 : bleu `#013AFB`, vert `#00ff97`, corail `#ff5a3a`, rose `#ff1ef7`. Anton et IBM Plex Sans identifiées dans ses styles, associées ici à Poppins. Polices embarquées pour fonctionner hors connexion.

Sources : [Epitech](https://www.epitech.eu/), [icône officielle utilisée](https://www.epitech.eu/wp-content/uploads/Favicon-512.png), [campus de Lille](https://www.epitech.eu/ecole-informatique-lille/), [theSVG](https://thesvg.org/), [Tauri](https://v2.tauri.app/). Logos de fournisseurs téléchargés depuis theSVG. Voir `THIRD_PARTY.md` et `licenses/`.
