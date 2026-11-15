# Validation Linux — 7 novembre 2026

Version **1.2.1**, architecture x86_64. Compilation et démarrage dans des conteneurs Ubuntu 22.04.5 LTS, glibc 2.35, WebKitGTK 2.50.4, Rust 1.99.1 et tauri-cli 2.12.4.

- **7 tests Rust réussis** en release avec `cargo test --locked` : validation des adresses API et sauvegardes, chemins API, requêtes modèle/chat sur serveur HTTP local, écriture atomique et normalisation des applications suivies.
- **Démarrage graphique réussi** du binaire natif et de l’AppImage sous Xvfb/DBus. Les deux captures de 1 440 × 950 pixels montrent le même dashboard complet, contrôlé visuellement. Aucune bibliothèque partagée manquante pour le binaire natif. Sandbox WebKit actif ; rendu logiciel et extraction de l’AppImage utilisés pour ce test en conteneur.
- **Paquets 1.2.1 produits et vérifiés** : `.deb` de 3 336 988 octets (taille installée déclarée : 7 012 Kio), AppImage de 81 775 096 octets. Les SHA-256 calculés sous Linux sont identiques à ceux relus sous Windows. Le manifeste des 97 fichiers de compilation correspond au dist et aux sources finalisés.

Le paquet Debian déclare les dépendances `x11-utils`, `xprintidle`, `libwebkit2gtk-4.1-0` et `libgtk-3-0`.

| Fichier | SHA-256 |
| --- | --- |
| `EpiDesk_1.2.1_amd64.deb` | `2204730ab5f8ed449614e16ab2b64954059e7bd8d566c8077beddf0714c5ca9f` |
| `EpiDesk_1.2.1_amd64.AppImage` | `56dae315ada8a5a7616710fecd47799ef1d64fe607fbb4c95c643870cc85dd68` |

Preuves conservées dans le dossier de fabrication `work/linux-delivery` : `build-v4.log`, `source-v4.sha256`, `SHA256SUMS-v4.txt`, `package-v4-metadata.txt`, journaux `Linux-native-v4-*` / `Linux-AppImage-v4-*` et captures correspondantes. Les tests émettent uniquement un avertissement AT-SPI dû à l’absence du bus d’accessibilité dans le conteneur ; l’affichage fonctionne.

Cette validation vérifie la compilation, les tests Rust et le démarrage graphique sous Ubuntu/Xvfb. Elle ne remplace pas une session KDE/Kubuntu réelle : KWallet, les dialogues KDE, Wayland, le suivi d’applications réelles, l’installation Debian et le montage FUSE de l’AppImage restent à vérifier sur l’ordinateur d’utilisation. Les appels API sont testés avec un serveur local simulé, sans clé réelle.

Les conteneurs sont supprimés automatiquement à leur sortie. Les caches Docker de compilation restent distincts de l’application et ne font pas partie des paquets.
