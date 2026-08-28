# =============================================================================
# Alias Unix pour les scripts pnpm.
#
# L'interface canonique du projet est `pnpm run <tâche>`, identique sur Windows,
# macOS et Linux. `make` n'étant pas disponible nativement sous Windows —
# l'environnement de développement principal — il ne peut pas être l'interface
# principale. Ce fichier n'ajoute aucune logique propre : il délègue.
# =============================================================================

.PHONY: setup dev down build test test-integration lint typecheck format \
        logs ps clean help

help: ## Affiche cette aide
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-18s\033[0m %s\n", $$1, $$2}'

setup: ## Installe les dépendances et génère le fichier .env local
	pnpm run setup

dev: ## Démarre la pile Docker complète
	pnpm run dev

down: ## Arrête la pile et libère les ports
	pnpm run down

build: ## Compile tous les paquets
	pnpm run build

test: ## Exécute les tests unitaires
	pnpm run test

test-integration: ## Exécute les tests d'intégration contre un vrai PostgreSQL
	pnpm run test:integration

lint: ## Analyse statique
	pnpm run lint

typecheck: ## Vérification des types
	pnpm run typecheck

format: ## Formate le code
	pnpm run format

logs: ## Suit les journaux de la pile
	pnpm run docker:logs

ps: ## État des services
	pnpm run docker:ps

clean: ## Supprime les artefacts de compilation
	pnpm run clean
