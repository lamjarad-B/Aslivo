# No `# syntax=` directive on purpose. It makes BuildKit start one frontend
# container per image, and since compose delegates to bake all seven start at
# once — enough to kill one of them ("frontend grpc server closed
# unexpectedly"). The built-in frontend covers everything used here, including
# `RUN --mount=type=cache`.

# =============================================================================
# Operator space (Vite + React) — static bundle behind nginx.
#
# Nothing is rendered on a server: this is a private tool, never a search
# result, and the whole point of a separate bundle is that an operator's session
# is not reachable from any page a stranger can visit.
# =============================================================================

FROM node:22.13-alpine AS base
ENV PNPM_HOME=/pnpm
ENV PATH="$PNPM_HOME:$PATH"
# The corepack bundled in this image ships an outdated signing key and fails
# to verify package-manager downloads. Updating it is the correct fix; disabling
# signature verification would not be.
RUN npm install -g corepack@latest && corepack enable
WORKDIR /app

# -----------------------------------------------------------------------------
# Prune
# -----------------------------------------------------------------------------
FROM base AS pruner
COPY . .
RUN pnpm dlx turbo@2 prune @aslivo/conc --docker

# -----------------------------------------------------------------------------
# Install and build
# -----------------------------------------------------------------------------
FROM base AS builder

COPY --from=pruner /app/out/json/ .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store \
    pnpm install --frozen-lockfile

COPY --from=pruner /app/out/full/ .
# turbo prune omits root-level files that are not package manifests, but every
# workspace tsconfig extends this one.
COPY --from=pruner /app/tsconfig.base.json ./

RUN pnpm turbo run build --filter=@aslivo/conc

# -----------------------------------------------------------------------------
# Runtime — static files only. No Node, no application code, no dependencies.
# -----------------------------------------------------------------------------
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runner

# The unprivileged image already runs as uid 101 and binds 8080. Using it rather
# than dropping privileges by hand means there is no root stage to get wrong.
COPY --chown=nginx:nginx apps/conc/nginx.conf /etc/nginx/conf.d/default.conf
COPY --chown=nginx:nginx apps/conc/security-headers.conf /etc/nginx/security-headers.conf
COPY --from=builder --chown=nginx:nginx /app/apps/conc/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["/bin/sh", "-c", "wget -q --spider http://127.0.0.1:8080/healthz || exit 1"]
