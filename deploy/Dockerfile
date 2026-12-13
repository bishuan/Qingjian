# syntax=docker/dockerfile:1.7
# Multi-stage build of the single Qingjian binary (Web UI embedded).
# Multi-arch: docker buildx build --platform linux/amd64,linux/arm64 -f deploy/Dockerfile .
# Build context is the repository root; its ignore file is deploy/Dockerfile.dockerignore.
# The Go stage cross-compiles natively (CGO disabled), so no emulation is needed.

ARG GO_VERSION=1.27
ARG NODE_VERSION=22

# ---- Web UI ----
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS web
WORKDIR /src
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
# pnpm checks every patch named in pnpm-workspace.yaml against the lockfile.
COPY patches patches
COPY apps/web/package.json apps/web/
COPY apps/mobile/package.json apps/mobile/
COPY packages/api/package.json packages/api/
COPY packages/comic/package.json packages/comic/
COPY packages/core/package.json packages/core/
COPY packages/i18n/package.json packages/i18n/
COPY packages/reader/package.json packages/reader/
COPY packages/tokens/package.json packages/tokens/
# Only the Web UI and the packages it uses (not the Android app's toolchain).
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter "@qingjian/web..."
COPY apps apps
COPY packages packages
RUN pnpm turbo run build --filter "@qingjian/web..."


# ---- Go binary ----
FROM --platform=$BUILDPLATFORM golang:${GO_VERSION}-alpine AS server
ARG TARGETOS TARGETARCH VERSION=0.1.0
WORKDIR /src
COPY server/go.mod server/go.sum server/
RUN --mount=type=cache,target=/go/pkg/mod cd server && go mod download
COPY server server
COPY --from=web /src/apps/web/dist server/internal/webui/dist
WORKDIR /src/server
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH \
    go build -trimpath -ldflags "-s -w -X github.com/bishuan/Qingjian/server/pkg/engine.Version=${VERSION}" \
      -o /out/qingjian ./cmd/qingjian

# ---- runtime ----
FROM alpine:3.22
RUN apk add --no-cache ca-certificates tzdata && \
    addgroup -S qingjian && adduser -S -G qingjian -h /data qingjian && \
    mkdir -p /data /books && chown qingjian:qingjian /data
COPY --from=server /out/qingjian /usr/local/bin/qingjian
ENV QJ_DATA_DIR=/data QJ_LISTEN=:8080 QJ_LIBRARIES=/books
VOLUME ["/data"]
EXPOSE 8080
USER qingjian
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/api/health >/dev/null || exit 1
ENTRYPOINT ["/usr/local/bin/qingjian"]
LABEL org.opencontainers.image.title="Qingjian 青简" \
      org.opencontainers.image.description="Self-hosted reader for novels and comics" \
      org.opencontainers.image.source="https://github.com/bishuan/Qingjian" \
      org.opencontainers.image.licenses="GPL-3.0-only"
