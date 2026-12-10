import type { UserRole } from '@sjbit/shared';
import type { Request } from 'express';

export interface Principal {
  id: string;
  role: UserRole;
  departmentId: string | null;
}

export type AppRequest = Request & { user?: Principal; input?: Record<string, unknown>; rawBody?: Buffer };
