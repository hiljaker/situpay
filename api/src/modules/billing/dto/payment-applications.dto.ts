import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const QUANTITY_PATTERN = /^\d{1,14}(\.\d{1,4})?$/;

export const APPLICATION_STATUSES = [
  'DRAFT',
  'INTERNAL_REVIEW',
  'CHANGES_REQUESTED',
  'OWNER_REVIEW',
  'CERTIFIED',
  'REJECTED',
  'CANCELLED',
] as const;

export class ApplicationDraftLineDto {
  @IsUUID()
  sovItemId!: string;

  @IsOptional()
  @IsString()
  @Matches(QUANTITY_PATTERN, {
    message: 'claimedCumQty harus angka desimal maksimal 4 angka di belakang koma',
  })
  claimedCumQty?: string;

  @IsOptional()
  @IsInt()
  claimedCumBp?: number;
}

export class ApplicationAdjustmentDto {
  @IsIn(['CORRECTION', 'PENALTY', 'OTHER'])
  category!: 'CORRECTION' | 'PENALTY' | 'OTHER';

  @IsString()
  @Length(10, 200)
  description!: string;

  @IsInt()
  @Min(-Number.MAX_SAFE_INTEGER)
  @Max(Number.MAX_SAFE_INTEGER)
  amount!: number;

  @IsBoolean()
  affectsInvoiceDpp!: boolean;

  @IsOptional()
  @IsUUID()
  referenceCertificateId?: string;

  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  sortOrder?: number;
}

export class UpdateApplicationDraftDto {
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => ApplicationDraftLineDto)
  lines?: ApplicationDraftLineDto[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ApplicationAdjustmentDto)
  adjustments?: ApplicationAdjustmentDto[];
}

export class ListPaymentApplicationsQueryDto {
  @IsOptional()
  @IsUUID()
  periodId?: string;

  @IsOptional()
  @IsIn([...APPLICATION_STATUSES])
  status?: string;
}

export class CreateApplicationRevisionDto {
  @IsString()
  @Length(5, 500)
  reason!: string;
}

export class CertifiedLineDecisionDto {
  @IsUUID()
  sovItemId!: string;

  @IsOptional()
  @IsString()
  @Matches(QUANTITY_PATTERN, {
    message: 'certifiedCumQty harus angka desimal maksimal 4 angka di belakang koma',
  })
  certifiedCumQty?: string;

  @IsOptional()
  @IsInt()
  certifiedCumBp?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class PaymentApplicationOwnerDecisionDto {
  @IsIn(['CERTIFY', 'REQUEST_CHANGES', 'REJECT'])
  decision!: 'CERTIFY' | 'REQUEST_CHANGES' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CertifiedLineDecisionDto)
  certifiedLines?: CertifiedLineDecisionDto[];
}
