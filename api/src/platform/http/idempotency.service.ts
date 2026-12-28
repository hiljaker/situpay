import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const STALE_IN_PROGRESS_MS = 2 * 60 * 1000;

export type IdempotencyReservation =
  | { kind: 'proceed'; id: string }
  | { kind: 'replay'; statusCode: number; body: unknown }
  | { kind: 'reused' }
  | { kind: 'in_progress' };

@Injectable()
export class IdempotencyService {
  constructor(private readonly prisma: PrismaService) {}

  async begin(
    userId: string,
    method: string,
    path: string,
    key: string,
    requestHash: string,
  ): Promise<IdempotencyReservation> {
    const now = new Date();
    const existing = await this.prisma.idempotencyKey.findUnique({
      where: { userId_method_path_key: { userId, method, path, key } },
    });

    if (existing) {
      const result = this.classify(existing, requestHash, now);
      if (result.kind === 'proceed') {
        // expired or stale in-progress: replace the stale row atomically
        await this.prisma.idempotencyKey.deleteMany({ where: { id: existing.id } });
        return this.reserve(userId, method, path, key, requestHash, now);
      }
      return result;
    }

    return this.reserve(userId, method, path, key, requestHash, now);
  }

  async complete(id: string, statusCode: number, body: unknown): Promise<void> {
    await this.prisma.idempotencyKey.update({
      where: { id },
      data: {
        statusCode,
        responseBody:
          body === undefined || body === null ? Prisma.JsonNull : (body as Prisma.InputJsonValue),
      },
    });
  }

  async abort(id: string): Promise<void> {
    await this.prisma.idempotencyKey.deleteMany({ where: { id, statusCode: null } });
  }

  private classify(
    existing: {
      id: string;
      requestHash: string;
      statusCode: number | null;
      responseBody: Prisma.JsonValue | null;
      createdAt: Date;
      expiresAt: Date;
    },
    requestHash: string,
    now: Date,
  ): IdempotencyReservation {
    if (existing.expiresAt.getTime() <= now.getTime()) {
      return { kind: 'proceed', id: existing.id };
    }
    if (existing.requestHash !== requestHash) {
      return { kind: 'reused' };
    }
    if (existing.statusCode === null) {
      if (now.getTime() - existing.createdAt.getTime() > STALE_IN_PROGRESS_MS) {
        return { kind: 'proceed', id: existing.id };
      }
      return { kind: 'in_progress' };
    }
    return { kind: 'replay', statusCode: existing.statusCode, body: existing.responseBody };
  }

  private async reserve(
    userId: string,
    method: string,
    path: string,
    key: string,
    requestHash: string,
    now: Date,
  ): Promise<IdempotencyReservation> {
    try {
      const created = await this.prisma.idempotencyKey.create({
        data: {
          userId,
          method,
          path,
          key,
          requestHash,
          expiresAt: new Date(now.getTime() + IDEMPOTENCY_TTL_MS),
        },
      });
      return { kind: 'proceed', id: created.id };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const winner = await this.prisma.idempotencyKey.findUnique({
          where: { userId_method_path_key: { userId, method, path, key } },
        });
        if (winner) {
          return this.classify(winner, requestHash, new Date());
        }
        return { kind: 'in_progress' };
      }
      throw error;
    }
  }
}
