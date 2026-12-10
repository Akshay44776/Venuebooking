import {
  API_PREFIX,
  CSRF_COOKIE,
  CSRF_HEADER,
  DEV_USER_HEADER,
  ENDPOINTS,
  IDEMPOTENCY_HEADER,
  type ApiErrorBody,
  type EndpointArgs,
  type EndpointKey,
  type EndpointResponse,
  type ErrorCode,
  type UserRole,
} from '@sjbit/shared';

export class ApiClientError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK_ERROR',
    message: string,
    readonly details: unknown = null,
  ) {
    super(message);
    this.name = 'ApiClientError';
  }
}

export interface ApiRequestOptions {
  idempotencyKey?: string;
  devUser?: UserRole;
  signal?: AbortSignal;
  baseUrl?: string;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const readCookie = (name: string): string | undefined => {
  if (typeof document === 'undefined') return undefined;
  const match = document.cookie
    .split(';')
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : undefined;
};

const defaultBaseUrl = (): string => {
  if (typeof window !== 'undefined') {
    return process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
  }
  return process.env.API_URL || process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
};

export function buildEndpointUrl<K extends EndpointKey>(
  key: K,
  args: Record<string, unknown> = {},
  baseUrl = defaultBaseUrl(),
): string {
  const def = ENDPOINTS[key];
  let path: string = def.path;
  const params = args.params as Record<string, string | number> | undefined;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      path = path.replace(`:${k}`, encodeURIComponent(String(v)));
    }
  }
  const url = new URL(`${baseUrl.replace(/\/$/, '')}${API_PREFIX}${path}`);
  const query = args.query as Record<string, unknown> | undefined;
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

type HasRequiredKeys<T> = keyof T extends never ? false : true;

export function createApiClient(defaultOpts: { baseUrl?: string; fetchImpl?: typeof fetch } = {}) {
  const fetchFn = defaultOpts.fetchImpl ?? fetch;

  async function call<K extends EndpointKey>(
    key: K,
    ...rest: HasRequiredKeys<EndpointArgs<K>> extends true
      ? [args: EndpointArgs<K>, options?: ApiRequestOptions]
      : [args?: EndpointArgs<K>, options?: ApiRequestOptions]
  ): Promise<EndpointResponse<K>> {
    const [args = {}, options = {}] = rest as [Record<string, unknown> | undefined, ApiRequestOptions | undefined];
    const def = ENDPOINTS[key];
    const url = buildEndpointUrl(key, args, options.baseUrl ?? defaultOpts.baseUrl);
    const headers = new Headers();

    if (args?.body !== undefined) {
      headers.set('Content-Type', 'application/json');
    }
    if (!SAFE_METHODS.has(def.method)) {
      const csrf = readCookie(CSRF_COOKIE);
      if (csrf) headers.set(CSRF_HEADER, csrf);
      if (options.idempotencyKey) headers.set(IDEMPOTENCY_HEADER, options.idempotencyKey);
    }
    if (options.devUser && process.env.NODE_ENV !== 'production') {
      headers.set(DEV_USER_HEADER, options.devUser);
    }

    let res: Response;
    try {
      res = await fetchFn(url, {
        method: def.method,
        headers,
        credentials: 'include',
        body: args?.body !== undefined ? JSON.stringify(args.body) : undefined,
        signal: options.signal,
      });
    } catch (err) {
      throw new ApiClientError(0, 'NETWORK_ERROR', err instanceof Error ? err.message : 'Network error');
    }

    const contentType = res.headers.get('content-type') ?? '';
    const isJson = contentType.includes('application/json');
    const payload = isJson ? ((await res.json()) as unknown) : await res.text();

    if (!res.ok) {
      const errBody = (isJson ? payload : null) as ApiErrorBody | null;
      if (errBody?.error?.code) {
        throw new ApiClientError(res.status, errBody.error.code, errBody.error.message, errBody.error.details);
      }
      throw new ApiClientError(res.status, 'INTERNAL', `Request failed with status ${res.status}`, payload);
    }

    return payload as EndpointResponse<K>;
  }

  return { call };
}

export const apiClient = createApiClient();
