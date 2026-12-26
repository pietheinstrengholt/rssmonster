# =========================
# 1. Build Vue client
# =========================
FROM --platform=$BUILDPLATFORM node:22-alpine AS client-build

WORKDIR /build/client

COPY client/package*.json ./
RUN npm ci

COPY client .
RUN npm run build


# =========================
# 2. Install server deps
# =========================
FROM node:22-alpine AS server-deps

WORKDIR /build/server

COPY server/package*.json ./
COPY server/compat/domutils ./compat/domutils
RUN npm ci --omit=dev


# =========================
# 3. Final runtime image
# =========================
FROM node:22-alpine

ENV NODE_ENV=production

WORKDIR /app/server

# Copy server source.
COPY server .
RUN chmod -R a+rX .

# Copy production server dependencies.
COPY --from=server-deps /build/server/node_modules ./node_modules

# Copy built Vue client into the directory served by Express.
COPY --from=client-build /build/client/dist ./dist

# Create the non-root runtime user and writable persistent-volume mount points.
# Docker copies this ownership into newly created named volumes.
RUN addgroup -S rssmonster \
    && adduser -S rssmonster -G rssmonster \
    && mkdir -p /app/worker-health \
    && chown rssmonster:rssmonster /app/worker-health

USER rssmonster

EXPOSE 3000

# Compose runs the migration service once before the API and workers.
CMD ["node", "bootstrap.js"]
