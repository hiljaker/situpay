import type { LoggerService } from '@nestjs/common';
import pino from 'pino';

const level = process.env.LOG_LEVEL ?? (process.env.NODE_ENV === 'test' ? 'silent' : 'info');

export const pinoLogger = pino({
  level,
  base: { service: 'situpay-api' },
  redact: {
    paths: [
      'req.headers.cookie',
      'req.headers.authorization',
      'password',
      '*.password',
      '*.token',
      '*.passwordHash',
    ],
    censor: '[REDACTED]',
  },
  timestamp: pino.stdTimeFunctions.isoTime,
});

function normalizeMessage(message: unknown): unknown {
  if (message instanceof Error) {
    return { err: { name: message.name, message: message.message, stack: message.stack } };
  }
  return message;
}

export class PinoNestLogger implements LoggerService {
  log(message: unknown, ...optionalParams: unknown[]): void {
    pinoLogger.info({ context: optionalParams.at(-1) ?? null, data: normalizeMessage(message) });
  }

  error(message: unknown, ...optionalParams: unknown[]): void {
    pinoLogger.error({ context: optionalParams.at(-1) ?? null, data: normalizeMessage(message) });
  }

  warn(message: unknown, ...optionalParams: unknown[]): void {
    pinoLogger.warn({ context: optionalParams.at(-1) ?? null, data: normalizeMessage(message) });
  }

  debug(message: unknown, ...optionalParams: unknown[]): void {
    pinoLogger.debug({ context: optionalParams.at(-1) ?? null, data: normalizeMessage(message) });
  }

  verbose(message: unknown, ...optionalParams: unknown[]): void {
    pinoLogger.trace({ context: optionalParams.at(-1) ?? null, data: normalizeMessage(message) });
  }
}
