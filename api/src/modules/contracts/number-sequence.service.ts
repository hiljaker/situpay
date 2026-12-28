import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../platform/prisma/prisma.service';

type SequenceClient = Prisma.TransactionClient | PrismaService;

@Injectable()
export class NumberSequenceService {
  constructor(private readonly prisma: PrismaService) {}

  async next(
    contractId: string,
    series: string,
    client: SequenceClient = this.prisma,
  ): Promise<number> {
    const rows = await client.$queryRaw<{ value: number }[]>`
      INSERT INTO number_sequences (contract_id, series, next_value)
      VALUES (${contractId}::uuid, ${series}, 2)
      ON CONFLICT (contract_id, series)
      DO UPDATE SET next_value = number_sequences.next_value + 1
      RETURNING next_value - 1 AS value
    `;
    const value = rows[0]?.value;
    if (typeof value !== 'number') {
      throw new Error('Gagal mengambil nomor urut');
    }
    return value;
  }
}
