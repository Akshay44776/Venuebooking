import { z } from 'zod';
import { ERROR_CODES, type ErrorCode } from '../errors';

export const Id = z.uuid();
export const Paise = z.int().nonnegative();
export const Instant = z.iso.datetime(); // UTC, "Z" suffix only
export const DateOnly = z.iso.date();
export const WallClock = z.iso.time({ precision: -1 }); // HH:MM, Asia/Kolkata
export const Email = z.email().toLowerCase();

export const TimeRangeSchema = z
  .strictObject({ start: Instant, end: Instant })
  .refine((r) => Date.parse(r.end) > Date.parse(r.start), { message: 'end must be after start', path: ['end'] });

export const IdParams = z.strictObject({ id: Id });

/** Cursor pagination: opaque cursor in, nextCursor (or null) out. */
export const PageQuery = z.strictObject({
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export const page = <T extends z.ZodType>(item: T) => z.object({ items: z.array(item), nextCursor: z.string().nullable() });

export const Ok = z.object({ ok: z.literal(true) });
/** A file or redirect response; the handler sets the content type. */
export const Binary = z.string().describe('binary or redirect response');

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.enum(Object.keys(ERROR_CODES) as [ErrorCode, ...ErrorCode[]]),
    message: z.string(),
    details: z.unknown(),
  }),
});

export const IDEMPOTENCY_HEADER = 'idempotency-key';
export const CSRF_COOKIE = 'sjbit_csrf';
export const CSRF_HEADER = 'x-csrf-token';
export const ACCESS_COOKIE = 'sjbit_access';
export const REFRESH_COOKIE = 'sjbit_refresh';
export const DEV_USER_HEADER = 'x-dev-user';
export const THEME_COOKIE = 'sjbit_theme';
export const API_PREFIX = '/api/v1';
