import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const QUANTITY_PATTERN = /^\d{1,14}(\.\d{1,4})?$/;
const RATE_PATTERN = /^\d{1,16}(\.\d{1,2})?$/;

export class CreateSovItemDto {
  @IsString()
  @Length(1, 64)
  code!: string;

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

export class UpdateSovItemDto {
  @IsOptional()
  @IsString()
  @Length(1, 64)
  code?: string;

  @IsOptional()
  @IsString()
  @Length(1, 500)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string;

  @IsOptional()
  @IsIn(['QUANTITY', 'WEIGHT'])
  measurementMode?: 'QUANTITY' | 'WEIGHT';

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
