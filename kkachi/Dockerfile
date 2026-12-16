# syntax=docker/dockerfile:1
# Build from the repository root (the lockfile and workspaces live there):
#   docker build -f kkachi/Dockerfile -t kkachi-server .
FROM oven/bun:1.4.4

WORKDIR /app

# Install only the kkachi workspaces' deps first for layer caching. The root
# package.json lists the app as a workspace too, so stub it for the lockfile.
COPY package.json bun.lock ./
COPY kkachi/packages/push-client/package.json kkachi/packages/push-client/package.json
COPY kkachi/server/package.json kkachi/server/package.json
RUN bun install --frozen-lockfile --filter 'kkachi*'

COPY kkachi/packages kkachi/packages
COPY kkachi/server kkachi/server

ENV NODE_ENV=production
ENV PORT=8787
EXPOSE 8787

# Non-custodial, blind server: no npub, no IP logging. See architecture §5.
CMD ["bun", "run", "kkachi/server/src/server.ts"]
