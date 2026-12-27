FROM oven/bun:1.5.0
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/cats/package.json apps/cats/
COPY libs/names/package.json libs/names/
RUN bun install --frozen-lockfile --production

COPY tsconfig.base.json ./
COPY libs/names libs/names
COPY apps/cats apps/cats

USER bun
ENV NODE_ENV=production
EXPOSE 3000
WORKDIR /app/apps/cats
CMD ["bun", "src/main.ts"]
