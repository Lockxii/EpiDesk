FROM lockxiiii/epidesk@sha256:49d7f538597ae6f72172a00ea5f41753d75a13c5ff50f90b9a7c2f8021421b91 AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY index.html tsconfig.json vite.config.ts ./
COPY src/ src/
COPY public/ public/
COPY src-tauri/ src-tauri/
RUN --mount=type=cache,target=/opt/cargo/registry \
    --mount=type=cache,target=/build-target \
    CARGO_BUILD_JOBS=6 /opt/tauri/node_modules/.bin/tauri build --no-bundle -- --locked \
    && install -m 0755 /build-target/release/epidesk /usr/local/bin/epidesk

FROM jlesage/baseimage-gui:ubuntu-22.04-v4@sha256:3fc40178c8b1b1e5baa2e54c9355d396a1d641c725d704423d469944d03e9c59
RUN add-pkg libwebkit2gtk-4.1-0 libxdo3 dbus-daemon gnome-keyring x11-utils xprintidle fonts-dejavu-core \
    gstreamer1.0-libav ca-certificates \
    && set-cont-env APP_NAME EpiDesk
ENV DISPLAY_WIDTH=1440 DISPLAY_HEIGHT=950 WEB_AUDIO=1 VNC_LISTENING_PORT=-1 LANG=C.UTF-8
COPY --from=build /usr/local/bin/epidesk /usr/local/bin/epidesk
COPY --chmod=0755 docker/startapp.sh /startapp.sh
LABEL org.opencontainers.image.title="EpiDesk" \
      org.opencontainers.image.version="1.9.2" \
      org.opencontainers.image.source="https://github.com/Lockxii/EpiDesk"
