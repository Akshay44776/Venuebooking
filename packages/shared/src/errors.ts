/** Machine-readable error codes. HTTP status is fixed per code so every phase maps errors alike. */
export const ERROR_CODES = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CSRF_FAILED: 403,
  NOT_FOUND: 404,
  SLOT_CONFLICT: 409,
  INVALID_STATE_TRANSITION: 409,
  IDEMPOTENCY_IN_PROGRESS: 409,
  IDEMPOTENCY_KEY_REUSED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  NOT_IMPLEMENTED: 501,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

/** Every API error body. `details` never contains secrets or personal data. */
export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    details: unknown;
  };
}

export const httpStatusFor = (code: ErrorCode): number => ERROR_CODES[code];
