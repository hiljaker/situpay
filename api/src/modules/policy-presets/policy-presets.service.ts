import { Injectable, type OnModuleInit } from '@nestjs/common';
import { Prisma, type PolicyPreset } from '@prisma/client';
import {
  BUILTIN_PRESETS,
  BUILTIN_PRESET_CODES,
  buildPresetConfig,
  mergePolicyPatch,
  normalizePolicy,
  parsePresetConfig,
} from '../../domain/policy';
import type {
  BuiltinPresetDefinition,
  BuiltinPresetCode,
  ContractPolicy,
  GovernmentLimitsConfig,
  PolicyPresetConfig,
} from '../../domain/policy';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import type { CreatePolicyPresetDto, UpdatePolicyPresetDto } from './dto/policy-presets.dto';

export interface PolicyPresetView {
  id: string;
  code: string;
  name: string;
  isBuiltin: boolean;
  organizationId: string | null;
  basePresetCode: BuiltinPresetCode;
  policy: ContractPolicy;
  governmentLimits: GovernmentLimitsConfig | null;
  createdAt: Date;
  updatedAt: Date;
}

// Config is a plain JSON object; Prisma's InputJsonObject requires an index signature.
function configJson(config: PolicyPresetConfig): Prisma.InputJsonObject {
  return config as unknown as Prisma.InputJsonObject;
}

@Injectable()
export class PolicyPresetsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit(): Promise<void> {
    for (const preset of BUILTIN_PRESETS) {
      await this.upsertBuiltin(preset);
    }
  }

  async list(auth: AuthContext): Promise<PolicyPresetView[]> {
    await this.ensureBuiltinsPresent();
    const presets = await this.prisma.policyPreset.findMany({
      where: { OR: [{ isBuiltin: true }, { organizationId: auth.organizationId }] },
      orderBy: [{ isBuiltin: 'desc' }, { name: 'asc' }],
    });
    return presets.map((preset) => this.toView(preset));
  }

  async create(auth: AuthContext, dto: CreatePolicyPresetDto): Promise<PolicyPresetView> {
    await this.ensureBuiltinsPresent();
    const code = dto.code.trim();
    if ((BUILTIN_PRESET_CODES as readonly string[]).includes(code)) {
      throw ApiError.conflict('POLICY_PRESET_CODE_CONFLICT', 'Kode preset sudah dipakai');
    }
    const policy = normalizePolicy(dto.policy ?? {}, {
      basePresetCode: dto.basePresetCode,
      allowIncompletePreset: true,
    });
    const config = buildPresetConfig(dto.basePresetCode, policy);
    try {
      const created = await this.prisma.policyPreset.create({
        data: {
          code,
          name: dto.name.trim(),
          organizationId: auth.organizationId,
          isBuiltin: false,
          createdByUserId: auth.userId,
          config: configJson(config),
        },
      });
      await this.audit.record({
        auth,
        entityType: 'PolicyPreset',
        entityId: created.id,
        action: 'policy_preset.created',
        summary: `Preset kebijakan ${created.code} dibuat`,
        metadata: { code: created.code, basePresetCode: config.basePresetCode },
      });
      return this.toView(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict('POLICY_PRESET_CODE_CONFLICT', 'Kode preset sudah dipakai');
      }
      throw error;
    }
  }

  async update(
    auth: AuthContext,
    presetId: string,
    dto: UpdatePolicyPresetDto,
  ): Promise<PolicyPresetView> {
    const preset = await this.findAccessible(auth, presetId);
    if (preset.isBuiltin) {
      throw ApiError.conflict(
        'POLICY_PRESET_IMMUTABLE',
        'Preset bawaan tidak dapat diubah; buat preset custom turunan',
      );
    }
    const existingConfig = this.parseConfig(preset);
    let policy = existingConfig.policy;
    if (dto.policy !== undefined) {
      policy = normalizePolicy(mergePolicyPatch(existingConfig.policy, dto.policy), {
        basePresetCode: existingConfig.basePresetCode,
        allowIncompletePreset: true,
      });
    }
    const config = buildPresetConfig(existingConfig.basePresetCode, policy);
    const updated = await this.prisma.policyPreset.update({
      where: { id: preset.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        config: configJson(config),
      },
    });
    await this.audit.record({
      auth,
      entityType: 'PolicyPreset',
      entityId: updated.id,
      action: 'policy_preset.updated',
      summary: `Preset kebijakan ${updated.code} diperbarui`,
      metadata: {
        fields: Object.keys(dto).filter((key) => key === 'name' || key === 'policy'),
      },
    });
    return this.toView(updated);
  }

  async remove(auth: AuthContext, presetId: string): Promise<void> {
    const preset = await this.findAccessible(auth, presetId);
    if (preset.isBuiltin) {
      throw ApiError.conflict('POLICY_PRESET_IMMUTABLE', 'Preset bawaan tidak dapat dihapus');
    }
    await this.prisma.policyPreset.delete({ where: { id: preset.id } });
    await this.audit.record({
      auth,
      entityType: 'PolicyPreset',
      entityId: preset.id,
      action: 'policy_preset.deleted',
      summary: `Preset kebijakan ${preset.code} dihapus`,
      metadata: { code: preset.code },
    });
  }

  private async findAccessible(auth: AuthContext, presetId: string): Promise<PolicyPreset> {
    const preset = await this.prisma.policyPreset.findFirst({
      where: {
        id: presetId,
        OR: [{ isBuiltin: true }, { organizationId: auth.organizationId }],
      },
    });
    if (!preset) {
      throw ApiError.notFound('Preset kebijakan tidak ditemukan');
    }
    return preset;
  }

  private async upsertBuiltin(preset: BuiltinPresetDefinition): Promise<void> {
    const config = configJson(preset.config);
    await this.prisma.policyPreset.upsert({
      where: { code: preset.code },
      create: {
        code: preset.code,
        name: preset.name,
        isBuiltin: true,
        organizationId: null,
        config,
      },
      update: {
        name: preset.name,
        isBuiltin: true,
        organizationId: null,
        config,
      },
    });
  }

  private async ensureBuiltinsPresent(): Promise<void> {
    const count = await this.prisma.policyPreset.count({
      where: { isBuiltin: true, code: { in: [...BUILTIN_PRESET_CODES] } },
    });
    if (count === BUILTIN_PRESETS.length) {
      return;
    }
    for (const preset of BUILTIN_PRESETS) {
      await this.upsertBuiltin(preset);
    }
  }

  private parseConfig(preset: PolicyPreset): PolicyPresetConfig {
    const config = parsePresetConfig(preset.config);
    if (!config) {
      throw new Error(`Konfigurasi preset kebijakan ${preset.code} tidak valid`);
    }
    return config;
  }

  private toView(preset: PolicyPreset): PolicyPresetView {
    const config = this.parseConfig(preset);
    return {
      id: preset.id,
      code: preset.code,
      name: preset.name,
      isBuiltin: preset.isBuiltin,
      organizationId: preset.organizationId,
      basePresetCode: config.basePresetCode,
      policy: config.policy,
      governmentLimits: config.governmentLimits ?? null,
      createdAt: preset.createdAt,
      updatedAt: preset.updatedAt,
    };
  }
}
