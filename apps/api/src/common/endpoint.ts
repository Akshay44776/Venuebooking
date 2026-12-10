import {
  applyDecorators, CallHandler, createParamDecorator, Delete, ExecutionContext, Get, HttpCode,
  Injectable, NestInterceptor, Patch, Post, Put, SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ENDPOINTS, type EndpointDef, type EndpointKey } from '@sjbit/shared';
import { ApiException } from './errors';
import type { AppRequest } from './request';

export const ENDPOINT_KEY = 'sjbit:endpoint';
const METHODS = { GET: Get, POST: Post, PUT: Put, PATCH: Patch, DELETE: Delete };

/** Binds a handler to an entry of the shared contract: route, roles and input validation. */
export const Endpoint = (key: EndpointKey) => {
  const def: EndpointDef = ENDPOINTS[key];
  return applyDecorators(METHODS[def.method](def.path.slice(1)), HttpCode(200), SetMetadata(ENDPOINT_KEY, key));
};

export const endpointOf = (reflector: Reflector, ctx: ExecutionContext): { key: EndpointKey; def: EndpointDef } | undefined => {
  const key = reflector.get<EndpointKey | undefined>(ENDPOINT_KEY, ctx.getHandler());
  return key ? { key, def: ENDPOINTS[key] } : undefined;
};

/** Global validation: params, query and body are parsed by the contract's Zod schemas. */
@Injectable()
export class ZodValidationInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    const endpoint = endpointOf(this.reflector, ctx);
    if (endpoint) {
      const req = ctx.switchToHttp().getRequest<AppRequest>();
      const input: Record<string, unknown> = {};
      for (const part of ['params', 'query', 'body'] as const) {
        const schema = endpoint.def[part];
        if (!schema) continue;
        const result = schema.safeParse(req[part] ?? {});
        if (!result.success) {
          const issues = result.error.issues.map((i) => ({ path: [part, ...i.path].join('.'), message: i.message }));
          throw new ApiException('VALIDATION_FAILED', 'Invalid request', issues);
        }
        input[part] = result.data;
      }
      req.input = input;
    }
    return next.handle();
  }
}

/** The validated { params, query, body }. Use this, never the raw request. */
export const Input = createParamDecorator((_: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest<AppRequest>().input);
