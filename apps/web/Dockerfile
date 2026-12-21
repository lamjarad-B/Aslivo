# No `# syntax=` directive on purpose. It makes BuildKit start one frontend
# container per image, and since compose delegates to bake all seven start at
# once — enough to kill one of them ("frontend grpc server closed
# unexpectedly"). The built-in frontend covers everything used here, including
# `RUN --mount=type=cache`.

# =============================================================================
# Traveller site (Next.js 15) — server-rendered, SEO-critical.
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
RUN pnpm dlx turbo@2 prune @aslivo/web --docker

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

# Standalone output is enabled only here: it emits symlinks, which Windows
# refuses without Developer Mode, so local builds keep the default output.
ENV NEXT_OUTPUT_STANDALONE=1
ENV NEXT_TELEMETRY_DISABLED=1

# A build argument, not a runtime variable, because Next compiles the response
# headers into its route manifest at build time. The Content-Security-Policy
# names the API origin the browser is allowed to reach, so a value supplied only
# at runtime would bake the default into the image and the policy would block
# every call the deployment actually makes.
ARG NEXT_PUBLIC_SITE_URL=http://localhost:3100
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL}
ARG NEXT_PUBLIC_PRO_URL
ENV NEXT_PUBLIC_PRO_URL=${NEXT_PUBLIC_PRO_URL}
ARG NEXT_PUBLIC_API_URL=http://localhost:3001
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}

# Where the browser fetches photographs. A build argument, not a runtime
# variable, for the same reason as the API origin above: it is compiled into
# the Content-Security-Policy. Supplied only at runtime, the image would ship a
# policy naming the wrong bucket and every photograph would be blocked by the
# browser with nothing in any server log to say why.
ARG NEXT_PUBLIC_MEDIA_URL=http://localhost:9002
ENV NEXT_PUBLIC_MEDIA_URL=${NEXT_PUBLIC_MEDIA_URL}

# The support channels (module 9), with no defaults on purpose.
#
# Build arguments because the contact page and the guarantee strip are rendered
# into HTML here: supplied only at runtime they would be undefined when the
# pages are produced, and the site would ship a support promise with no number
# behind it. Empty is a valid value — the pages that read these check first and
# say nothing rather than offering a channel that does not answer.
ARG NEXT_PUBLIC_SUPPORT_WHATSAPP=
ENV NEXT_PUBLIC_SUPPORT_WHATSAPP=${NEXT_PUBLIC_SUPPORT_WHATSAPP}
ARG NEXT_PUBLIC_SUPPORT_PHONE=
ENV NEXT_PUBLIC_SUPPORT_PHONE=${NEXT_PUBLIC_SUPPORT_PHONE}
ARG NEXT_PUBLIC_SUPPORT_EMAIL=
ENV NEXT_PUBLIC_SUPPORT_EMAIL=${NEXT_PUBLIC_SUPPORT_EMAIL}
ARG CHECK_PUBLIC_URLS=0
RUN if [ "$CHECK_PUBLIC_URLS" = "1" ]; then node -e "for(const k of ['NEXT_PUBLIC_SITE_URL','NEXT_PUBLIC_API_URL','NEXT_PUBLIC_MEDIA_URL','NEXT_PUBLIC_PRO_URL']){const u=new URL(process.env[k]);if(u.protocol!=='https:'||['localhost','127.0.0.1','[::1]','0.0.0.0'].includes(u.hostname))throw Error(k)}"; fi
RUN pnpm turbo run build --filter=@aslivo/web

# -----------------------------------------------------------------------------
# Runtime — standalone bundle, no node_modules needed
# -----------------------------------------------------------------------------
FROM node:22.13-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

RUN apk add --no-cache dumb-init

# The standalone server, its traced dependencies and the static assets.
COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=3s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "apps/web/server.js"]
