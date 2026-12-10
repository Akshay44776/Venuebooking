import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import * as Sentry from '@sentry/node';
import { type ApiErrorBody, type ErrorCode, httpStatusFor } from '@sjbit/shared';
import type { Response } from 'express';
import { isSlotConflictDbError } from '../modules/booking-state/booking-state-machine';

export class ApiException extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details: unknown = null) {
    super(message);
  }
}

export const notImplemented = (): never => {
  throw new ApiException('NOT_IMPLEMENTED', 'This endpoint is not built yet');
};

const DOMAIN_CODES = new Set<string>(['NOT_FOUND', 'INVALID_STATE_TRANSITION', 'SLOT_CONFLICT']);

const toApi = (err: unknown): ApiException => {
  if (err instanceof ApiException) return err;
  if (isSlotConflictDbError(err)) return new ApiException('SLOT_CONFLICT', 'That time slot is no longer available');
  if (err instanceof Error && DOMAIN_CODES.has((err as { code?: string }).code ?? '')) {
    return new ApiException((err as unknown as { code: ErrorCode }).code, err.message);
  }
  const status = err instanceof HttpException ? err.getStatus() : (err as { status?: number })?.status;
  if (status === 404) return new ApiException('NOT_FOUND', 'Not found');
  if (status === 401) return new ApiException('UNAUTHENTICATED', 'Sign in required');
  if (status === 403) return new ApiException('FORBIDDEN', 'Not allowed');
  if (status && status >= 400 && status < 500) return new ApiException('VALIDATION_FAILED', 'Invalid request');
  return new ApiException('INTERNAL', 'Something went wrong');
};

@Catch()
export class ApiExceptionFilter implements ExceptionFilter {
  private readonly log = new Logger('Errors');

  catch(err: unknown, host: ArgumentsHost) {
    const api = toApi(err);
    if (api.code === 'INTERNAL') {
      this.log.error(err instanceof Error ? (err.stack ?? err.message) : String(err));
      Sentry.captureException(err);
    }
    const res = host.switchToHttp().getResponse<Response>();
    if (res.headersSent) return;
    const body: ApiErrorBody = { error: { code: api.code, message: api.message, details: api.details } };
    res.status(httpStatusFor(api.code)).json(body);
  }
}
