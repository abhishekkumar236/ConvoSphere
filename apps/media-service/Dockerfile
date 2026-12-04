# Image for media-service. Build it from the REPO ROOT, because media-service imports
# packages/helpers and packages/types:
#   docker compose up -d --build media-service                      (root docker-compose.yml)
#   docker build -f apps/media-service/Dockerfile -t convosphere/media-service .
# Same two stages as apps/room-service/Dockerfile, with one difference: the final image is Debian,
# not Alpine. mediasoup's worker is a C++ program that npm downloads prebuilt for Linux with glibc;
# on Alpine (musl) the prebuilt doesn't run, and mediasoup falls back to compiling itself (needs
# Python, a C++ toolchain and several minutes).

# Stage 1: cut the monorepo down to media-service and the workspace packages it imports.
FROM node:24.22.1-alpine AS prepare
WORKDIR /app
RUN npm install --global turbo@2.11.11
COPY . .
RUN turbo prune media-service --docker

# Stage 2: production dependencies + source, nothing else.
FROM node:24.22.1-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production

# Dependencies first, so a code-only change doesn't re-run npm ci. mediasoup's install step
# downloads the prebuilt worker from GitHub and checks it runs here.
COPY --from=prepare /app/out/json/ .
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=prepare /app/out/full/ .

USER node
WORKDIR /app/apps/media-service

# Media ports: one UDP + one TCP per worker, from MEDIA_RTC_PORT_BASE (here for the defaults:
# 2 workers from 40000). Published in docker-compose.yml.
EXPOSE 40000-40001/udp 40000-40001/tcp
# Signaling WebSocket (MEDIA_SIGNALING_PORT).
EXPOSE 4443
CMD ["node", "--import", "tsx", "src/index.ts"]
