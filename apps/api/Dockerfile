# No `# syntax=` directive on purpose. It makes BuildKit start one frontend
# container per image, and since compose delegates to bake all seven start at
# once — enough to kill one of them ("frontend grpc server closed
# unexpectedly"). The built-in frontend covers everything used here, including
# `RUN --mount=type=cache`.

# =============================================================================
# API + BullMQ worker — same image, different command.
# Workers need the same domain services as the HTTP layer; duplicating them into
# a separate application would guarantee divergence over time.
# =============================================================================

# Node 22 LTS pinned: the canonical runtime, independent of the developer's
# local Node version. Alpine keeps the image and the attack surface small.
FROM node:22.13-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"
# The corepack bundled in this image ships an outdated signing key and fails
# to verify package-manager downloads. Updating it is the correct fix; disabling
# signature verification would not be.
RUN npm install -g corepack@latest && corepack enable
WORKDIR /app

# -----------------------------------------------------------------------------
# Prune: keep only the workspace subtree this app actually needs, so unrelated
# package changes do not invalidate the dependency layer.
# -----------------------------------------------------------------------------
FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2 prune @aslivo/api --docker

# -----------------------------------------------------------------------------
# Install and build
# -----------------------------------------------------------------------------
FROM base AS compiled

# Manifests first: this layer is cached unless dependencies actually change.
COPY --from=pruner /app/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

COPY --from=pruner /app/out/full/ .
# turbo prune omits root-level files that are not package manifests, but every
# workspace tsconfig extends this one.
COPY --from=pruner /app/tsconfig.base.json ./
COPY packages/database/permissions.sql /app/packages/database/permissions.sql
RUN pnpm turbo run build --filter=@aslivo/api

# One-shot maintenance jobs use the workspace tools, including Argon2.
FROM compiled AS maintenance
COPY scripts ./scripts
ENV ASLIVO_ENV_FILE=/dev/null
USER node

FROM compiled AS builder
# Drop development dependencies from the tree that ships.
#
# `--no-optional` is deliberately **not** passed. sharp ships its libvips
# binaries as optional dependencies, one package per platform, and pruning them
# leaves an image whose worker throws "Could not load the sharp module" the
# first time an operator uploads a photograph — at runtime, in production, with
# a build that looked perfectly green.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm prune --prod

# -----------------------------------------------------------------------------
# Runtime
# -----------------------------------------------------------------------------
FROM node:22.13-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production

# dumb-init reaps zombies and forwards SIGTERM to Node, so in-flight jobs and
# requests get a chance to finish instead of being killed abruptly.
RUN apk add --no-cache dumb-init

# Never run as root. The `node` user (uid 1000) ships with the base image.
#
# pnpm stores real packages under /app/node_modules/.pnpm and symlinks each
# workspace's own dependencies into <workspace>/node_modules. Both trees must be
# copied, at the same relative paths, or the symlinks dangle at runtime.
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages ./packages
COPY --from=builder --chown=node:node /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=builder --chown=node:node /app/apps/api/dist ./apps/api/dist
COPY --from=builder --chown=node:node /app/apps/api/package.json ./apps/api/package.json

USER node
WORKDIR /app/apps/api

EXPOSE 3001

# Probes the process itself; compose adds the orchestration-level check.
HEALTHCHECK --interval=30s --timeout=3s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.API_PORT||3001)+'/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "dist/main.js"]
