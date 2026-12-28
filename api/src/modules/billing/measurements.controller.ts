import { Body, Controller, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { Idempotent } from '../../platform/http/idempotency.interceptor';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { CreateMeasurementDto, UpdateMeasurementLinesDto } from './dto/measurements.dto';
import { MeasurementsService } from './measurements.service';
import type { MeasurementView } from './measurements.service';

const MEASUREMENT_READ_ROLES = [
  'CONTRACTOR_ADMIN',
  'QS_ENGINEER',
  'PROJECT_MANAGER',
  'FINANCE_AR',
] as const;
const MEASUREMENT_WRITE_ROLES = ['QS_ENGINEER', 'PROJECT_MANAGER'] as const;

@Controller()
export class MeasurementsController {
  constructor(private readonly measurements: MeasurementsService) {}

  @Post('periods/:periodId/measurements')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...MEASUREMENT_WRITE_ROLES)
  create(
    @CurrentAuth() auth: AuthContext,
    @Param('periodId') periodId: string,
    @Body() dto: CreateMeasurementDto,
  ): Promise<MeasurementView> {
    return this.measurements.create(auth, periodId, dto);
  }

  @Get('periods/:periodId/measurements')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...MEASUREMENT_READ_ROLES)
  list(
    @CurrentAuth() auth: AuthContext,
    @Param('periodId') periodId: string,
  ): Promise<MeasurementView[]> {
    return this.measurements.list(auth, periodId);
  }

  @Get('measurements/:measurementId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...MEASUREMENT_READ_ROLES)
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('measurementId') measurementId: string,
  ): Promise<MeasurementView> {
    return this.measurements.get(auth, measurementId);
  }

  @Post('measurements/:measurementId/confirm')
  @Idempotent()
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('PROJECT_MANAGER')
  confirm(
    @CurrentAuth() auth: AuthContext,
    @Param('measurementId') measurementId: string,
  ): Promise<MeasurementView> {
    return this.measurements.confirm(auth, measurementId);
  }

  @Put('measurements/:measurementId/lines')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(...MEASUREMENT_WRITE_ROLES)
  updateLines(
    @CurrentAuth() auth: AuthContext,
    @Param('measurementId') measurementId: string,
    @Body() dto: UpdateMeasurementLinesDto,
  ): Promise<MeasurementView> {
    return this.measurements.updateLines(auth, measurementId, dto);
  }
}
