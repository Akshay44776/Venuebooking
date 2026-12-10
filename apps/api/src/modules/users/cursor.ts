import { ApiException } from '../../common/errors';

/** Opaque cursor for keyset pagination: base64url of a small JSON array. */
export const encodeCursor = (parts: readonly (string | number)[]): string => Buffer.from(JSON.stringify(parts)).toString('base64url');

export const decodeCursor = (cursor: string | undefined, arity: number): (string | number)[] | null => {
  if (!cursor) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(parsed) && parsed.length === arity && parsed.every((p) => typeof p === 'string' || typeof p === 'number')) {
      return parsed as (string | number)[];
    }
  } catch {
    // falls through to the error below
  }
  throw new ApiException('VALIDATION_FAILED', 'Invalid cursor', [{ path: 'query.cursor', message: 'Invalid cursor' }]);
};

/** Escapes % _ and \ so user text is matched literally inside ILIKE. */
export const likePattern = (text: string): string => `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
