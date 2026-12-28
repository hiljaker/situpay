import {
  Body,
  Controller,
  HttpCode,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiError } from '../../platform/http/api-error';
import { CurrentAuth } from '../identity/current-auth.decorator';
import type { AuthContext } from '../identity/auth.types';
import { Roles } from '../identity/roles.decorator';
import { RolesGuard } from '../identity/roles.guard';
import { SessionAuthGuard } from '../identity/session-auth.guard';
import { SovImportService } from './sov-import.service';
import type { SovImportPreviewResponse } from './sov-import.service';

@Controller('contracts')
export class SovImportController {
  constructor(private readonly imports: SovImportService) {}

  @Post(':contractId/draft/sov-import')
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  preview(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body('locale') locale?: string,
  ): Promise<SovImportPreviewResponse> {
    return this.imports.preview(auth, contractId, file, locale);
  }

  @Post(':contractId/draft/sov-import/:importId/commit')
  @HttpCode(200)
  @UseGuards(SessionAuthGuard, RolesGuard)
  @Roles('CONTRACTOR_ADMIN', 'QS_ENGINEER')
  commit(
    @CurrentAuth() auth: AuthContext,
    @Param('contractId') contractId: string,
    @Param('importId') importId: string,
  ): Promise<{ importId: string; imported: number; totalAmount: number }> {
    if (!importId) {
      throw ApiError.validation('importId wajib diisi', [
        { field: 'importId', reason: 'required' },
      ]);
    }
    return this.imports.commit(auth, contractId, importId);
  }
}
