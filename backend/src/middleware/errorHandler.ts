import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../utils/errors';

interface PgError {
  code?: string;
  detail?: string;
  constraint?: string;
  message?: string;
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Validation failed',
      code: 'VALIDATION_ERROR',
      details: err.flatten().fieldErrors,
    });
    return;
  }

  const pgErr = err as PgError;
  if (pgErr?.code === '23505') {
    res.status(409).json({
      error: 'A record with this unique value already exists',
      code: 'UNIQUE_VIOLATION',
      details: pgErr.detail,
    });
    return;
  }
  if (pgErr?.code === '23503') {
    res.status(400).json({
      error: 'Referenced record does not exist or cannot be removed',
      code: 'FOREIGN_KEY_VIOLATION',
      details: pgErr.detail,
    });
    return;
  }
  if (pgErr?.code === '23514') {
    res.status(400).json({
      error: pgErr.message || 'Database constraint violation',
      code: 'CHECK_VIOLATION',
    });
    return;
  }
  if (pgErr?.code === '22P02') {
    res.status(400).json({
      error: 'Invalid identifier or value format',
      code: 'INVALID_INPUT',
    });
    return;
  }

  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      error: 'Invalid JSON request body',
      code: 'INVALID_JSON',
    });
    return;
  }

  console.error('Unhandled server error:', err);
  res.status(500).json({
    error: 'Internal server error',
    code: 'INTERNAL_ERROR',
  });
}
