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
