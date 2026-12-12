# 青简 Qingjian — developer entry points. Run `make help`.
SHELL := /bin/bash
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo 0.1.0-dev)
LDFLAGS := -s -w -X github.com/bishuan/Qingjian/server/pkg/engine.Version=$(VERSION)
EMBED_DIR := server/internal/webui/dist
BIN := bin/qingjian
IMAGE ?= ghcr.io/bishuan/qingjian

.PHONY: help deps dev web server build test test-go test-web test-desktop lint lint-go lint-web lint-desktop sqlc openapi examples docker up down run e2e e2e-import e2e-fixtures desktop desktop-run desktop-package e2e-desktop clean

help: ## Show this help
	@grep -E '^[a-zA-Z0-9_-]+:.*?## ' $(MAKEFILE_LIST) | awk 'BEGIN{FS=":.*?## "}{printf "  \033[36m%-10s\033[0m %s\n",$$1,$$2}'

deps: ## Fetch the foliate-js submodule and install JS dependencies
	git submodule update --init --recursive
	pnpm install

dev: ## Run the Go server (:8080) and the Vite dev server (:5173) together
	./scripts/dev.sh

web: ## Build the Web UI and copy it into the Go embed directory
	pnpm build
	find $(EMBED_DIR) -mindepth 1 ! -name .gitkeep -delete
	cp -R apps/web/dist/. $(EMBED_DIR)/

server: ## Build the single binary (embeds whatever is in the embed directory)
	cd server && CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o $(CURDIR)/$(BIN) ./cmd/qingjian

build: web server ## Build Web UI + single binary into bin/qingjian

DESKTOP_BIN := apps/desktop/bin/qingjian-desktop

desktop: web ## Build the desktop app (Wails v3; Linux needs libgtk-4-dev libwebkitgtk-6.0-dev) into apps/desktop/bin
	cd apps/desktop && CGO_ENABLED=1 CGO_CFLAGS="-O2 -Wno-deprecated-declarations" go build -trimpath -ldflags "$(LDFLAGS)" -o $(CURDIR)/$(DESKTOP_BIN) .

desktop-run: desktop ## Build and open the desktop app with a throwaway data directory (./data-desktop)
	./$(DESKTOP_BIN) --data ./data-desktop

desktop-package: web ## Package the desktop app for this OS into apps/desktop/dist (tar.gz / zip / .app zip)
	apps/desktop/scripts/package.sh

e2e-desktop: ## Desktop smoke test: Playwright on the headless desktop server, then the real window under Xvfb (output in screenshots/m4-desktop)
	python3 e2e/desktop.py --bin $(DESKTOP_BIN) --out screenshots/m4-desktop --trace
	xvfb-run -a -s "-screen 0 1440x960x24" dbus-run-session apps/desktop/scripts/gui-smoke.sh $(DESKTOP_BIN) screenshots/m4-desktop

test: test-go test-web test-desktop ## Run all unit tests

test-go:
	cd server && { go test -race ./... 2>/dev/null || go test ./...; }

test-web:
	pnpm test

test-desktop:
	cd apps/desktop && go test ./internal/...

lint: lint-go lint-web ## Run linters

lint-go:
	cd server && golangci-lint run ./...

lint-desktop:
	cd apps/desktop && golangci-lint run --config ../../server/.golangci.yml ./...

lint-web:
	pnpm lint

sqlc: ## Regenerate server/internal/store/sqlcdb from queries/*.sql (sqlc v1.31.1)
	cd server && sqlc generate

openapi: ## Regenerate packages/api/openapi.json and its TypeScript types from the Go handlers
	pnpm --filter @qingjian/api generate

examples: ## Rebuild examples/library (needs network + the design prototype)
	python3 examples/tools/build_examples.py

run: build ## Build and run with ./data and the example library
	QJ_DATA_DIR=./data QJ_LIBRARIES=$(CURDIR)/examples/library ./$(BIN)

e2e: ## All Playwright walkthroughs, each on a fresh server from bin/ (what CI runs; output in screenshots/e2e)
	scripts/e2e.sh

e2e-import: ## Only the import walkthrough (drag & drop, duplicates, cancel, reload, directory browser)
	scripts/e2e.sh import

e2e-fixtures: ## Regenerate e2e/fixtures/library (text + scanned PDF, CBR)
	python3 e2e/fixtures/make_fixtures.py

docker: ## Build the multi-arch image locally (current platform)
	docker build -f deploy/Dockerfile -t $(IMAGE):dev --build-arg VERSION=$(VERSION) .

up: ## Start the published image with docker compose (deploy/docker-compose.yml, example library)
	docker compose -f deploy/docker-compose.yml up -d

down: ## Stop the docker compose stack
	docker compose -f deploy/docker-compose.yml down

clean:
	rm -rf bin apps/web/dist packages/*/dist .turbo apps/desktop/bin apps/desktop/dist
	find $(EMBED_DIR) -mindepth 1 ! -name .gitkeep -delete
