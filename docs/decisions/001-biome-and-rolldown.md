# ADR 001: Biome & Rolldown for TypeScript 7

- **Status**: Accepted (Phase 0)
- **Context**: The workspace targets TypeScript `7.0.2` (native Go compiler `tsgo`), which does not expose the legacy JS Compiler API expected by `typescript-eslint`, `ts-node`, or `swc-node` plugins.
- **Decision**:
  - Use **Biome** (`2.6.9`) for linting across the monorepo (`unsafeParameterDecoratorsEnabled: true` for NestJS).
  - Use **Rolldown** (`1.3.3`) with `transform.decorator.legacy` and `emitDecoratorMetadata` to bundle `apps/api` for both dev watch (`apps/api/scripts/dev.mjs`) and production builds.
- **Consequences**: Fast sub-100ms lint and API builds; `tsc -p tsconfig.json` remains the strict typecheck step across all packages.
