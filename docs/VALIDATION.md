# EpiDesk 1.3.0 — validation

Livraison du 16 novembre 2026. Les données réelles n’ont pas été touchées : tous les essais de l’app de bureau utilisent l’identifiant `fr.epidesk.dev` (dossier de données séparé).

- TypeScript strict et Vite production réussis. Le code principal passe de 664 Ko à 433 Ko, les pages étant chargées à la demande ; toutes les feuilles de style restent dans le fichier principal, dans l’ordre d’origine.
- **47 tests UI réussis** sur Edge headless, sur le dist final : les 39 parcours existants et 8 nouveaux (réglage du contexte par agent, recherche étendue, annulations, import `.ics` et répétitions, étiquettes, Markdown sans HTML, chat rapide et agent local, absence de redessin du tableau pendant le minuteur). Ce dernier test échoue sur la version 1.2.1 et passe sur la 1.3.0.
- **30 tests unitaires TypeScript** (modèle, minuteur, technologies, Markdown, iCalendar, rappels, résumé de l’espace pour les agents) et **24 tests Rust** (sauvegarde légère et copies datées, noms de fichiers, corbeille des fichiers orphelins, flux de réponse et arrêt en cours, modèle local, objet job Windows).
- **App de bureau Windows pilotée par `scripts/native-check.mjs`** (build debug, WebView2, moteur simulé `scripts/fake-llama-server.rs`) : image collée enregistrée en fichier et affichée par le protocole `asset`, `workspace.json` sans image ; copies datées listées et relues ; moteur détecté, démarré au premier message, réponse écrite en direct, arrêt qui garde le texte reçu, chat rapide, déchargement ; notification ; fermeture propre et arrêt forcé d’EpiDesk qui terminent tous deux le moteur ; données, image et taille de fenêtre retrouvées au redémarrage. Aucune erreur de console.

- **Vrai modèle, vrai moteur** (`scripts/real-model-check.mjs`, même build de test) : llama.cpp b12395 installé par `winget install ggml.llamacpp` (version Vulkan, 103 Mo) et trouvé par EpiDesk sans redémarrage ; `Ternary-Bonsai-2-9B-Q2_0.gguf` (2,56 Go) téléchargé par l’app en 118 s avec progression ; réponses correctes en français et code C valide, affichées au fil de l’eau (94 mises à jour pour une réponse), arrêt en cours de réponse conservant le texte reçu. Sur un portable RTX 5070 (8 Go) : premier mot 1,4 s après l’envoi modèle chargé, environ 16 s au premier message (démarrage et chargement compris), **5,8 jetons par seconde**, carte graphique à 99 %, environ 7,2 Go de mémoire vidéo occupés au total. Le journal signale que ce moteur Vulkan ne prend pas en charge une partie des opérations du modèle sur la carte.
- **Moteur PrismML (CUDA 13.3, build 12128)**, archives vérifiées par leur empreinte SHA-256 publiée par GitHub, décompressées dans `runtime/prism/` : trouvé par EpiDesk sans réglage, **52 à 64 jetons par seconde** (822 jetons en 12,9 s sur une réponse longue), premier mot 0,4 s après l’envoi modèle chargé et environ 4 s au premier message, environ 3,3 Go de mémoire vidéo. Même parcours de vérification que ci-dessus, puis contrôle avec l’exécutable 1.3.0 livré et le dossier de données réel (réponse générée sans agent enregistré, `workspace.json` inchangé).
- **Contexte de l’espace** (`node scripts/native-check.mjs context`, moteur simulé) : le moteur reçoit les instructions de l’agent suivies du résumé, un ticket ajouté apparaît au message suivant, l’interrupteur le retire, rien n’est stocké dans la conversation. Avec le vrai modèle et un espace d’exemple : il répond qu’il voit projets et tickets, cite le ticket en retard avec « en retard de 2 jours », liste l’agenda, compte les tickets ouverts d’un projet et continue d’écrire du code. Limites observées d’un modèle de cette taille : un jour mal nommé avant le passage aux jours en toutes lettres, et parfois une phrase incohérente sur une date ; le résumé ne remplace pas la lecture de l’app.
- **Mise en place sur le bureau** : l’exécutable 1.3.0 (8 035 840 octets, SHA-256 `1b6e7a754d6d11253e46ba7cdba17bb30c9f7df1a763a721a20ee7852e4d8951`, identique au build `target/release`) remplace `EpiDesk.exe`, que le raccourci du bureau ouvre. L’exécutable 1.2.1 et une copie des données d’avant la mise à jour sont dans `Ancienne version 1.2.1`.

Non vérifié dans cette livraison : les fichiers `PQ2_0`/`PTQ1_0` et le décodage spéculatif du moteur PrismML ; les paquets Linux 1.3.0 (non reconstruits) et la gestion du moteur local sous Linux ; l’impression/PDF des notes ; les notifications au-delà de l’appel réussi.

# EpiDesk 1.2.1 — validation

Livraison des 6–7 novembre 2026. Données natives conservées : l’empreinte du fichier utilisateur était identique avant le remplacement et avant le premier lancement de la nouvelle version. Les tests utilisent des espaces isolés.

## Correctif 1.2.1

**20 tests UI ciblés réussis ensemble sur le dist final** : nouvelle fiche de ticket, formulaire compact, création, checklist, commentaires, DnD, colonnes/priorités, XP personnalisés, palette avec code hex invalide/valide, Échap, conservation des couleurs, zéro sélecteur natif, intégration projets/agenda/paramètres dans les deux thèmes et réduction des animations. Le code natif métier est inchangé depuis les tests Windows 1.2 ; le build Linux 1.2.1 rejoue les 7 tests Rust.

Les contrôles ci-dessous couvrent aussi la refonte 1.2 précédemment validée. Les parcours touchés par ce correctif sont rejoués dans les 20 tests ci-dessus.

## Résultats

- TypeScript strict et Vite production réussis. Front identique Windows/Linux : index-C4YtmwVQ.js et index-BoZSfl8L.css. Aucun ajout de dépendance de production pour cette mise à jour.
- **34 tests UI réussis** sur Edge headless : projets et icônes automatiques, menus, recherche, thèmes, formulaires compacts ; colonnes et priorités personnalisées, suppression avec réaffectation, couleurs, commentaires, glisser-déposer et XP des états personnalisés ; agenda jour/semaine/mois, calendrier, création par sélection, déplacement, redimensionnement, annulation, récurrence et export ICS ; notes enrichies, images collées, filtrage HTML hostile, conservation du texte ancien et sauvegarde immédiate à la fermeture ; progression/GPA, agents, focus, profil et import/export.
- La suite finale de 29 parcours a donné 27 succès et deux échecs de chargement HTTP pendant une reconstruction concurrente du dist. Ces deux parcours agenda ont ensuite passé sur le dist stabilisé. Les cinq parcours de contrôle visuel/compact ont également passé sur ce même dist. Aucun échec fonctionnel restant.
- **9 tests unitaires TypeScript réussis** : modèle, migration du tableau, états terminés personnalisés, détection des technologies et horloge monotone.
- **7 tests Rust réussis sur Windows et Linux** : garde-fous des URL, API simulée de conversation et modèles, sauvegarde atomique, validation des sauvegardes et normalisation des noms d’application.
- Windows : exécutable et installateur NSIS 1.2.1 compilés. Copie du bureau vérifiée par SHA-256 ; processus du nouvel exécutable observé avec fenêtre EpiDesk et état répondant. Aucun contrôle de l’écran Windows après l’interruption précédente avec Échap.
- Linux : .deb et AppImage 1.2.1 construits sur Ubuntu 22.04 ; démarrages natif et AppImage vérifiés sous Xvfb/WebKitGTK. Captures inspectées et empreintes recoupées. Pas de session KDE/Kubuntu réelle testée ; détails dans docs/VALIDATION-LINUX.md.
- Inspections visuelles : projets, notes, progression, agenda clair/sombre et paramètres. Formulaire projet à 1024×700 ; calendrier et menus à 1024×500 avec défilement interne. Les options restent visibles et cliquables ; la réduction des animations est respectée.

## Limites

Les fournisseurs cloud nécessitent les clés personnelles de l’utilisateur ; aucun compte payant utilisé. My Epitech reste un lien sans synchronisation authentifiée. Les classements concernent uniquement les projets personnels, sans inventer de données d’autres étudiants.

Le suivi des applications est facultatif et désactivé au départ. Windows : sonde Win32 ; Linux X11 : xprop/xprintidle. Indisponibilité explicite sous Wayland. Pas de test prolongé du suivi réel ; changements très fréquents éventuellement sous-comptés. Une session restaurée revient en pause ; le temps fermé ou suspendu n’est pas attribué.

Les clés API restent dans le coffre système. Les images des notes sont compressées localement ; le contenu HTML collé est filtré et les images distantes ne sont pas chargées. Les sauvegardes JSON sont validées avant import. L’intégration KWallet/Discover nécessite encore une vérification sur le Kubuntu de destination.

Tailles et empreintes : EpiDesk-fichiers.json dans les livrables et Fichiers.json sur le bureau. Source durable : dossier Code source sur le bureau, sans node_modules ni cache Rust.
