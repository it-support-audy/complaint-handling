# ---- Stage 1: build ----
FROM node:22-alpine AS builder
WORKDIR /app

ENV NEXT_TELEMETRY_DISABLED=1

# Build-time placeholder saja: AUTH_SECRET asli disuplai saat runtime lewat
# env_file docker-compose (file .env.local, sudah masuk .dockerignore).
# Nilai ini hanya untuk durasi perintah build, jadi TIDAK tersimpan sebagai ENV
# di image akhir (sekaligus menghindari peringatan SecretsUsedInArgOrEnv).
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN AUTH_SECRET=build-placeholder-not-for-runtime npm run build

# ---- Stage 2: runtime ----
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    HOSTNAME=0.0.0.0 \
    PORT=3001 \
    NEXT_TELEMETRY_DISABLED=1

COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/node_modules ./node_modules
# .next dimiliki user `node` supaya cache image Next (next/image) bisa menulis.
COPY --chown=node:node --from=builder /app/.next ./.next
COPY --from=builder /app/next.config.ts ./next.config.ts
COPY --from=builder /app/public ./public

# Jalankan sebagai user non-root (node, uid/gid 1000)
USER node

EXPOSE 3001
CMD ["npm", "start"]
