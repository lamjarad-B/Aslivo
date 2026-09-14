# No `# syntax=` directive on purpose. It makes BuildKit start one frontend
# container per image, and since compose delegates to bake all seven start at
# once — enough to kill one of them ("frontend grpc server closed
# unexpectedly"). The built-in frontend covers everything used here, including
# `RUN --mount=type=cache`.

# =============================================================================
# Booking widget (EF-239) — one JavaScript file behind nginx.
#
# The only bundle on this platform that is served *into somebody else's page*.
# Everything about this image follows from that.
#
# It has no origin of its own to protect: the script runs on the hotel's
# domain, under the hotel's own policy, and the API authenticates every request
# by the browser-reported `Origin` against the establishment's allow-list. So
# there is no session here, no cookie, and nothing for a `frame-ancestors` rule
# to defend — the widget is not framed, it is included.
#
# What it does need, and what the other three bundles must never have, is
# permission to be fetched cross-origin. A `Access-Control-Allow-Origin: *` on
# a static script is not a hole: it is what a script tag on a third-party site
# requires, and the file it exposes is public code with no secrets in it.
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
RUN pnpm dlx turbo@2 prune @aslivo/widget --docker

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

# The API origin the widget calls, baked in at build time. It is a Vite
# variable, so it is substituted into the bundle rather than read at runtime —
# supplying it only under `environment` would ship an image pointing at
# localhost to every hotel that embeds it.
ARG VITE_API_URL=http://localhost:3101
ENV VITE_API_URL=$VITE_API_URL
# Where the widget sends a guest to finish their booking. It completes on the
# traveller site, carrying the establishment's slug, because a payment redirect
# cannot come back into somebody else's page.
ARG VITE_WEB_URL=http://localhost:3100
ENV VITE_WEB_URL=$VITE_WEB_URL

RUN pnpm turbo run build --filter=@aslivo/widget

# -----------------------------------------------------------------------------
# Runtime — one static file. No Node, no application code, no dependencies.
# -----------------------------------------------------------------------------
FROM nginxinc/nginx-unprivileged:1.27-alpine AS runner

# The unprivileged image already runs as uid 101 and binds 8080. Using it rather
# than dropping privileges by hand means there is no root stage to get wrong.
COPY --chown=nginx:nginx apps/widget/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder --chown=nginx:nginx /app/apps/widget/dist /usr/share/nginx/html

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["/bin/sh", "-c", "wget -q --spider http://127.0.0.1:8080/healthz || exit 1"]
