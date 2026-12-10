# ADR 003: Single Contract Object for OpenAPI, Stubs, and Typed Web Client

- **Status**: Accepted (Phase 0)
- **Context**: Phases 1–6 build separate API modules and web pages in parallel and must never drift on paths, methods, roles, or Zod schemas.
- **Decision**:
  - All 74 endpoints are declared once in `packages/shared/src/contract.ts` (`ENDPOINTS`).
  - `apps/api` binds handlers with `@Endpoint(key)` (deriving route, HTTP method, role guard, and `ZodValidationInterceptor` schemas).
  - `buildOpenApi()` generates OpenAPI 3.1 directly from `ENDPOINTS` (via Zod v4 `z.toJSONSchema`), served at `/openapi.json` and exported to `docs/contracts/openapi.json`.
  - `apps/web/src/lib/api/client.ts` derives `apiClient.call(key, args)` types directly from `ENDPOINTS` with zero codegen step.
