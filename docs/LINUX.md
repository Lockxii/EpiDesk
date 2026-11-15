# EpiDesk sur Kubuntu

La version Linux cible x86_64 (Intel/AMD 64 bits), Kubuntu 22.04 ou plus récent.

## Installer

Ouvrir le fichier `.deb` avec Discover, ou lancer depuis son dossier :

```bash
sudo apt install ./EpiDesk_1.2.1_amd64.deb
```

Lancer ensuite **EpiDesk** depuis le menu des applications.

L’AppImage fournit une autre option : rendre le fichier exécutable dans ses propriétés, puis l’ouvrir. Si FUSE n’est pas disponible, lancer :

```bash
APPIMAGE_EXTRACT_AND_RUN=1 ./EpiDesk_1.2.1_amd64.AppImage
```

Les clés API sont stockées dans le coffre système via Secret Service. Sous KDE, activer et déverrouiller KWallet avec son interface Secret Service. Si aucun coffre compatible n’est disponible, EpiDesk affiche une erreur à la connexion plutôt que d’écrire les clés dans le fichier de données. Les agents locaux sans clé restent utilisables.

KWallet prend en charge cette interface depuis [KDE Frameworks 5.97](https://kde.org/announcements/frameworks/5/5.97.0/). Sur une installation plus ancienne sans fournisseur Secret Service, installer `gnome-keyring`, puis ouvrir une nouvelle session. Si un coffre compatible est déjà actif, conserver celui-ci.

## Suivi des applications

Le suivi facultatif de Focus fonctionne sous X11 avec `xprop` et `xprintidle`. Le .deb déclare les paquets `x11-utils` et `xprintidle` comme dépendances. Pour l’AppImage, installer ces deux paquets si nécessaire : `sudo apt install x11-utils xprintidle`.

Sous Wayland, le suivi reste indisponible et l’app l’indique. Le timer, les projets, les agents et les autres fonctions restent utilisables. Le suivi ne conserve que le nom de l’application et sa durée agrégée du jour, jamais les titres de fenêtres ou les URL.

## Recompiler

Installer Node.js, Rust et les prérequis Tauri pour Linux, puis :

```bash
npm ci
npm run package -- --bundles deb,appimage
```

Le projet fournit également `Dockerfile.linux`, basé sur Ubuntu 22.04 pour conserver une base glibc 2.35. Compiler le frontend sur l’hôte avec `npm run build`, puis monter le projet dans `/app`, un cache de compilation dans `/build-target` et le dossier de sortie dans `/delivery`. Exécuter `scripts/build-linux.sh` dans le conteneur.

Référence : https://v2.tauri.app/start/prerequisites/#linux
