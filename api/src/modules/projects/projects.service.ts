import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ApiError } from '../../platform/http/api-error';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { AuthContext } from '../identity/auth.types';
import type { CreateProjectDto, UpdateProjectDto } from './dto/projects.dto';

export interface ProjectContractSummary {
  id: string;
  number: string;
  title: string;
  status: string;
  currentVersionNo: number;
  baselineContractSum: number;
}

export interface ProjectView {
  id: string;
  code: string;
  name: string;
  location: string | null;
  status: string;
  ownerOrg: { id: string; name: string } | null;
  contracts: ProjectContractSummary[];
  createdAt: Date;
  updatedAt: Date;
}

function toMoney(value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new Error('Nominal di luar rentang aman JSON');
  }
  return Number(value);
}

@Injectable()
export class ProjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async create(auth: AuthContext, dto: CreateProjectDto): Promise<ProjectView> {
    if (dto.ownerOrgId) {
      await this.assertOwnerOrg(dto.ownerOrgId);
    }
    try {
      const project = await this.prisma.project.create({
        data: {
          contractorOrgId: auth.organizationId,
          ownerOrgId: dto.ownerOrgId ?? null,
          code: dto.code.trim(),
          name: dto.name.trim(),
          location: dto.location?.trim() || null,
        },
        include: this.includeView(auth.organizationType === 'OWNER'),
      });
      await this.audit.record({
        auth,
        entityType: 'Project',
        entityId: project.id,
        action: 'project.created',
        summary: `Proyek ${project.name} dibuat`,
      });
      return this.toView(project);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw ApiError.conflict('PROJECT_CODE_CONFLICT', 'Kode proyek sudah dipakai');
      }
      throw error;
    }
  }

  async list(auth: AuthContext): Promise<ProjectView[]> {
    const isOwner = auth.organizationType === 'OWNER';
    const projects = await this.prisma.project.findMany({
      where: isOwner
        ? {
            ownerOrgId: auth.organizationId,
            ownerAccess: { some: { userId: auth.userId } },
          }
        : { contractorOrgId: auth.organizationId },
      include: this.includeView(isOwner),
      orderBy: { createdAt: 'desc' },
    });
    return projects.map((project) => this.toView(project));
  }

  async get(auth: AuthContext, projectId: string): Promise<ProjectView> {
    const isOwner = auth.organizationType === 'OWNER';
    const project = await this.prisma.project.findFirst({
      where: isOwner
        ? {
            id: projectId,
            ownerOrgId: auth.organizationId,
            ownerAccess: { some: { userId: auth.userId } },
          }
        : { id: projectId, contractorOrgId: auth.organizationId },
      include: this.includeView(isOwner),
    });
    if (!project) {
      throw ApiError.notFound('Proyek tidak ditemukan');
    }
    return this.toView(project);
  }

  async update(auth: AuthContext, projectId: string, dto: UpdateProjectDto): Promise<ProjectView> {
    const existing = await this.prisma.project.findFirst({
      where: { id: projectId, contractorOrgId: auth.organizationId },
    });
    if (!existing) {
      throw ApiError.notFound('Proyek tidak ditemukan');
    }
    if (dto.ownerOrgId) {
      await this.assertOwnerOrg(dto.ownerOrgId);
    }

    const project = await this.prisma.project.update({
      where: { id: existing.id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.location !== undefined ? { location: dto.location.trim() || null } : {}),
        ...(dto.ownerOrgId !== undefined ? { ownerOrgId: dto.ownerOrgId } : {}),
      },
      include: this.includeView(auth.organizationType === 'OWNER'),
    });
    await this.audit.record({
      auth,
      entityType: 'Project',
      entityId: project.id,
      action: 'project.updated',
      summary: `Proyek ${project.name} diperbarui`,
      metadata: { fields: Object.keys(dto) },
    });
    return this.toView(project);
  }

  private async assertOwnerOrg(ownerOrgId: string): Promise<void> {
    const ownerOrg = await this.prisma.organization.findFirst({
      where: { id: ownerOrgId, type: 'OWNER' },
      select: { id: true },
    });
    if (!ownerOrg) {
      throw ApiError.conflict(
        'INVALID_OWNER_ORG',
        'Organisasi owner tidak ditemukan atau bukan tipe OWNER',
      );
    }
  }

  private includeView(isOwner: boolean) {
    return {
      ownerOrg: { select: { id: true, name: true } },
      contracts: {
        where: isOwner ? { status: { not: 'DRAFT' as const } } : undefined,
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          currentVersionNo: true,
          baselineContractSum: true,
        },
        orderBy: { createdAt: 'asc' as const },
      },
    };
  }

  private toView(project: {
    id: string;
    code: string;
    name: string;
    location: string | null;
    status: string;
    ownerOrg: { id: string; name: string } | null;
    contracts: {
      id: string;
      number: string;
      title: string;
      status: string;
      currentVersionNo: number;
      baselineContractSum: bigint;
    }[];
    createdAt: Date;
    updatedAt: Date;
  }): ProjectView {
    return {
      id: project.id,
      code: project.code,
      name: project.name,
      location: project.location,
      status: project.status,
      ownerOrg: project.ownerOrg,
      contracts: project.contracts.map((contract) => ({
        ...contract,
        baselineContractSum: toMoney(contract.baselineContractSum),
      })),
      createdAt: project.createdAt,
      updatedAt: project.updatedAt,
    };
  }
}
