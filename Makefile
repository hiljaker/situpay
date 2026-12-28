SHELL := /bin/sh

.PHONY: install db-up db-down dev build format format-check lint typecheck test-unit test-integration test-web test-browser test-load benchmark smoke openapi-lint security verify prisma-migrate prisma-dev

install:
	pnpm install
	pnpm --filter @situpay/api prisma:generate

db-up:
	docker compose up -d postgres s3mock

db-down:
	docker compose down

dev:
	pnpm dev

build:
	pnpm build

format:
	pnpm format

format-check:
	pnpm format:check

lint:
	pnpm lint

typecheck:
	pnpm typecheck

test-unit:
	pnpm test:unit

test-web:
	pnpm test:web

test-browser:
	pnpm test:browser

test-load:
	pnpm test:load

benchmark:
	pnpm benchmark

smoke:
	pnpm smoke

test-integration:
	pnpm test:integration

openapi-lint:
	pnpm openapi:lint

security:
	pnpm audit --audit-level high

prisma-migrate:
	pnpm --filter @situpay/api prisma:migrate

prisma-dev:
	pnpm --filter @situpay/api prisma:dev

verify: format-check lint typecheck test-unit openapi-lint build
