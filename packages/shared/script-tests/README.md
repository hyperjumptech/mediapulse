# @workspace/script-tests

This package exists so `turbo test` / `turbo test:coverage` can execute unit tests for the repo-root automation under `scripts/lib/`.

- Implementation: `scripts/lib/*.mjs`
- Tests: `scripts/lib/**/*.test.ts`

Run from repo root:

```bash
pnpm --filter @workspace/script-tests test:coverage
```
