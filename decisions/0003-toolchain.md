# 0003. Toolchain and its version constraints

Date: 2026-12-29. Status: accepted.

## Decision

- **Node.js 22 or later.** CI tests 22, 24 and 26. Node.js 22 reaches its end of life on 2027-04-30.
  Dropping it will be a minor version before 1.0 and a major one after.
- **TypeScript 6.0 in the repository.** TypeDoc 0.28 supports nothing later. The published types are
  also compiled with TypeScript 7.1 in CI, because that is what users have.
- **The documentation is a separate workspace package.** VitePress 1.6 needs Vite 5 and Vitest 5
  needs Vite 6.4 or later. VitePress 2 is still an alpha.
- **pnpm**, pinned by `packageManager`; **tsdown**, **Vitest**, **Biome** and **commitlint**.
- **GitHub Actions pinned to commit SHAs**, updated by Dependabot.

## Consequences

Dependabot ignores new minor and major versions of TypeScript. Lift this when TypeDoc supports
TypeScript 7: https://github.com/TypeStrong/typedoc/issues/3098.
