#!/usr/bin/env bash
# AGY Standard Verification Hook — Quiet-on-Pass
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

FAIL=0
CHECKS=0
WARNINGS=()

fail() {
  echo "[FAIL] $1" >&2
  FAIL=1
}

warn() {
  WARNINGS+=("$1")
}

NPM_BIN="npm"
if command -v npm.cmd >/dev/null 2>&1; then
  NPM_BIN="npm.cmd"
fi

# 1. Unit tests & TypeScript / Vite build
if ! TEST_OUT="$("$NPM_BIN" test 2>&1)"; then
  echo "$TEST_OUT" >&2
  fail "vitest failed"
fi

if ! BUILD_OUT="$("$NPM_BIN" run build 2>&1)"; then
  echo "$BUILD_OUT" >&2
  fail "tsc/vite build failed"
fi
CHECKS=$((CHECKS + 1))

# 2. Project Invariants
if grep -rnE '(\bdocument\.|\bwindow\.|\bHTMLCanvasElement\b)' src/sim src/data >/dev/null 2>&1; then
  fail "DOM/Canvas reference detected inside src/sim or src/data"
fi

if ! grep -q "base: './'" vite.config.ts; then
  fail "vite.config.ts missing base: './'"
fi

for sym in BreweryEngine stepStillPhaseChange stepFermentationAndOxidation evaluateSpirit; do
  if ! grep -rq "\b${sym}\b" src/; then
    fail "missing invariant symbol: $sym"
  fi
done
CHECKS=$((CHECKS + 1))

# 3. Workflow doc budgets
if [[ -f AGENTS.md ]]; then
  AGENTS_LINES=$(wc -l < AGENTS.md)
  AGENTS_BYTES=$(wc -c < AGENTS.md)
  (( AGENTS_LINES > 50 || AGENTS_BYTES > 4608 )) && warn "AGENTS.md oversized (${AGENTS_LINES}L/${AGENTS_BYTES}B; target <=50L/4.5KB)"
else
  fail "missing AGENTS.md"
fi

if [[ -f docs/ARCHITECTURE.md ]]; then
  ARCH_LINES=$(wc -l < docs/ARCHITECTURE.md)
  ARCH_BYTES=$(wc -c < docs/ARCHITECTURE.md)
  (( ARCH_LINES > 100 || ARCH_BYTES > 8192 )) && warn "docs/ARCHITECTURE.md oversized (${ARCH_LINES}L/${ARCH_BYTES}B; target <=100L/8KB)"
else
  fail "missing docs/ARCHITECTURE.md"
fi

if [[ -f docs/SPEC.md ]]; then
  SPEC_BYTES=$(wc -c < docs/SPEC.md)
  (( SPEC_BYTES > 51200 )) && warn "docs/SPEC.md >50KB (${SPEC_BYTES}B)"
fi
CHECKS=$((CHECKS + 1))

if (( FAIL != 0 )); then
  exit 1
fi

if (( ${#WARNINGS[@]} > 0 )); then
  echo "VERIFY OK (${CHECKS} checks, ${#WARNINGS[@]} warn: ${WARNINGS[*]})"
else
  echo "VERIFY OK (${CHECKS} checks)"
fi
