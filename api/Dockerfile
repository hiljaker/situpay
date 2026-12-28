FROM node:24-bookworm-slim AS runtime

# Prisma membutuhkan OpenSSL terdeteksi untuk memilih engine yang tepat.
RUN apt-get update -y \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm@10.14.0

WORKDIR /app

COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY api/package.json ./api/package.json
COPY web/package.json ./web/package.json

RUN pnpm install --frozen-lockfile --filter @situpay/api...

COPY api ./api

RUN pnpm --filter @situpay/api exec prisma generate \
  && pnpm --filter @situpay/api build

WORKDIR /app/api

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

CMD ["node", "dist/main.js"]
