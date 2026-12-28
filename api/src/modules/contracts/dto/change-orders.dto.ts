import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const QUANTITY_PATTERN = /^\d{1,14}(\.\d{1,4})?$/;
const RATE_PATTERN = /^\d{1,16}(\.\d{1,2})?$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class ChangeOrderLineDto {
  @IsString()
  @Length(1, 64)
  sovCode!: string;

  @IsString()
  @Length(1, 500)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @IsIn(['QUANTITY', 'WEIGHT'])
  measurementMode!: 'QUANTITY' | 'WEIGHT';

  @IsOptional()
  @IsString()
  @MaxLength(32)
  unit?: string;

  @IsOptional()
  @IsString()
  @Matches(QUANTITY_PATTERN, {
    message: 'quantity harus desimal maksimal 4 angka di belakang koma',
  })
  quantity?: string;

  @IsOptional()
  @IsString()
  @Matches(RATE_PATTERN, { message: 'unitRate harus desimal maksimal 2 angka di belakang koma' })
  unitRate?: string;

  @IsOptional()
  @IsInt()
  @Min(-Number.MAX_SAFE_INTEGER)
  @Max(Number.MAX_SAFE_INTEGER)
  amount?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  sortOrder?: number;
}

export class CreateChangeOrderDto {
  @IsString()
  @Length(2, 200)
  title!: string;

  @IsString()
  @Length(1, 2000)
  reason!: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'effectiveDate harus YYYY-MM-DD' })
  effectiveDate?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChangeOrderLineDto)
  lines?: ChangeOrderLineDto[];
}

export class UpdateChangeOrderDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  title?: string;

  @IsOptional()
  @IsString()
  @Length(1, 2000)
  reason?: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'effectiveDate harus YYYY-MM-DD' })
  effectiveDate?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ChangeOrderLineDto)
  lines?: ChangeOrderLineDto[];
}

export class OwnerDecisionDto {
  @IsIn(['APPROVE', 'REQUEST_CHANGES', 'REJECT'])
  decision!: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
