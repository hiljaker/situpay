import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { ContractsService } from './contracts.service';
import type { ContractVersionView, ContractView, VersionSovView } from './contracts.service';
import {
  ActivateContractDto,
  CreateContractDto,
  UpdateContractDto,
  ValidatePolicyDto,
} from './dto/contracts.dto';
import type { PolicyEvaluation } from '../../domain/policy';

const CONTRACTOR_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;

// Owner portal read access is scoped in the service to active/closed contracts of its projects.
const CONTRACT_READ_ROLES = [...CONTRACTOR_READ_ROLES, 'OWNER_REVIEWER', 'OWNER_VIEWER'] as const;

@Controller()
export class ContractsController {
  constructor(private readonly contracts: ContractsService) {}

  @Post('projects/:projectId/contracts')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('projectId') projectId: string,
    @Body() dto: CreateContractDto,
  ): Promise<ContractView> {
    return this.contracts.create(auth, projectId, dto);
  }

  @Get('contracts/:contractId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CONTRACT_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<ContractView> {
    return this.contracts.get(auth, contractId);
  }

  @Patch('contracts/:contractId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: UpdateContractDto,
  ): Promise<ContractView> {
    return this.contracts.update(auth, contractId, dto);
  }

  @Get('contracts/:contractId/draft/policy-validation')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  getPolicyValidation(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<PolicyEvaluation> {
    return this.contracts.validateDraftPolicy(auth, contractId, {});
  }

  @Post('contracts/:contractId/draft/policy-validation')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  validatePolicy(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: ValidatePolicyDto,
  ): Promise<PolicyEvaluation> {
    return this.contracts.validateDraftPolicy(auth, contractId, dto);
  }

  @Post('contracts/:contractId/activate')
  @Idempotent()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  activate(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Body() dto: ActivateContractDto,
  ): Promise<ContractView> {
    return this.contracts.activate(auth, contractId, dto);
  }

  @Post('contracts/:contractId/close')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  close(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<ContractView> {
    return this.contracts.close(auth, contractId);
  }

  @Get('contracts/:contractId/versions')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CONTRACT_READ_ROLES)
  listVersions(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
  ): Promise<ContractVersionView[]> {
    return this.contracts.listVersions(auth, contractId);
  }

  @Get('contracts/:contractId/versions/:versionNo')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CONTRACT_READ_ROLES)
  getVersion(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Param('versionNo', ParseIntPipe) versionNo: number,
  ): Promise<ContractVersionView> {
    return this.contracts.getVersion(auth, contractId, versionNo);
  }

  @Get('contracts/:contractId/versions/:versionNo/sov')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...CONTRACT_READ_ROLES)
  getVersionSov(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Param('versionNo', ParseIntPipe) versionNo: number,
  ): Promise<VersionSovView> {
    return this.contracts.getVersionSov(auth, contractId, versionNo);
  }
}
