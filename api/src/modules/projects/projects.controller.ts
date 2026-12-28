import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { CreateProjectDto, UpdateProjectDto } from './dto/projects.dto';
import { ProjectsService } from './projects.service';
import type { ProjectView } from './projects.service';

@Controller('projects')
export class ProjectsController {
  constructor(private readonly projects: ProjectsService) {}

  @Post()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  create(@CurrentAuth() auth: AuthContext, @Body() dto: CreateProjectDto): Promise<ProjectView> {
    return this.projects.create(auth, dto);
  }

  @Get()
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(
    'CONTRACTOR_ADMIN',
    'QS_ENGINEER',
    'PROJECT_MANAGER',
    'FINANCE_AR',
    'OWNER_REVIEWER',
    'OWNER_VIEWER',
  )
  list(@CurrentAuth() auth: AuthContext): Promise<ProjectView[]> {
    return this.projects.list(auth);
  }

  @Get(':projectId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles(
    'CONTRACTOR_ADMIN',
    'QS_ENGINEER',
    'PROJECT_MANAGER',
    'FINANCE_AR',
    'OWNER_REVIEWER',
    'OWNER_VIEWER',
  )
  get(
    @CurrentAuth() auth: AuthContext,
    @Param('projectId') projectId: string,
  ): Promise<ProjectView> {
    return this.projects.get(auth, projectId);
  }

  @Patch(':projectId')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN')
  update(
    @CurrentAuth() auth: AuthContext,
    @Param('projectId') projectId: string,
    @Body() dto: UpdateProjectDto,
  ): Promise<ProjectView> {
    return this.projects.update(auth, projectId, dto);
  }
}
