import { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../utils/errors';
import { EngineError, LedgerError } from '../engine';
import { env } from '../config/env';
import { pgError } from '../db/transaction';

export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: `No route for ${req.method} ${req.path}` } });
};

const camel = (s: string) => s.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase());

/** Converts every error into { error: { code, message, details? } } without leaking internals. */
export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.status).json({ error: { code: err.code, message: err.message, details: err.details } });
    return;
  }
  if (err instanceof EngineError || err instanceof RangeError) {
    res.status(422).json({ error: { code: 'CALCULATION_ERROR', message: err.message } });
    return;
  }
  if (err instanceof LedgerError) {
    res.status(422).json({ error: { code: err.code, message: err.message } });
    return;
  }
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Malformed JSON body' } });
    return;
  }
  const pe = pgError(err);
  if (pe) {
    switch (pe.code) {
      case '23505': {
        // detail: Key (email)=(x@y.z) already exists.
        const fields = /Key \(([^)]+)\)=/.exec(pe.detail ?? '')?.[1]?.split(', ').map(camel) ?? [];
        res.status(409).json({ error: { code: 'DUPLICATE', message: `A record with this ${fields.join(', ') || 'value'} already exists` } });
        return;
      }
      case '23503':
        res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'A referenced record does not exist' } });
        return;
      case '23514':
      case '23502':
      case '22P02':
      case '22007':
      case '22008':
        res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Invalid or out-of-range value' } });
        return;
      case '23001':
        res.status(409).json({ error: { code: 'CONFLICT', message: 'Financial history cannot be changed or deleted' } });
        return;
      case '40001':
      case '40P01':
        res.status(409).json({ error: { code: 'CONFLICT', message: 'This record was changed by someone else. Reload and try again.' } });
        return;
    }
  }
  if (!env.isTest) console.error('[error]', err);
  res.status(500).json({ error: { code: 'INTERNAL', message: 'Something went wrong. Please try again.' } });
};
