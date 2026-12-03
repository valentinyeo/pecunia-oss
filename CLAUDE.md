# Claude Code Instructions

@AGENTS.md @.pi/APPEND_SYSTEM.md

## Rule table

| Rule | Enforced by |
| --- | --- |
| Zero local builds, typechecks, lint, or tests on the shared VPS; all compiling runs on GitHub free runners and Cloudflare | `pacer-guard.py`, `.github/workflows/ci.yml`, `.github/workflows/deploy-demo.yml` |
| Fast shipping lane: no PRs; small verified commits straight to `main`, CI under 20 minutes, revert on break, real verification | `.ship-lane`, `ship-ready-check`, `.github/workflows/ci.yml`, `.claude/skills/verify-pecunia/SKILL.md` |
| No real email address in commits | `scripts/check-commit-identity.ts` in CI |
