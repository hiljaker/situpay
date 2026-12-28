import { Type } from 'class-transformer';
import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CODE_PATTERN = /^[A-Z0-9_]{3,64}$/;

export class PphRatesDto {
  @IsInt()
  @Min(0)
  @Max(10_000)
  SMALL_SBU!: number;

  @IsInt()
  @Min(0)
  @Max(10_000)
  OTHER_SBU!: number;

  @IsInt()
  @Min(0)
  @Max(10_000)
  NO_SBU!: number;

  @IsInt()
  @Min(0)
  @Max(10_000)
  INTEGRATED_SBU!: number;
}

export class CreateTaxRuleSetDto {
  @IsString()
  @Matches(CODE_PATTERN, {
    message: 'code harus huruf besar, angka, underscore (3-64 karakter)',
  })
  code!: string;

  @IsString()
  @Length(2, 200)
  name!: string;

  @Matches(DATE_PATTERN, { message: 'effectiveFrom harus YYYY-MM-DD' })
  effectiveFrom!: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'effectiveTo harus YYYY-MM-DD' })
  effectiveTo?: string | null;

  @IsInt()
  @Min(0)
  @Max(10_000)
  ppnRateBp!: number;

  @IsInt()
  @Min(0)
  @Max(100)
  ppnDppFactorNum!: number;

  @IsInt()
  @Min(1)
  @Max(1000)
  ppnDppFactorDen!: number;

  @IsObject()
  @ValidateNested()
  @Type(() => PphRatesDto)
  pphRatesBp!: PphRatesDto;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^https?:\/\//, { message: 'sourceUrl harus URL http(s)' })
  sourceUrl?: string;
}

export class UpdateTaxRuleSetDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'effectiveFrom harus YYYY-MM-DD' })
  effectiveFrom?: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'effectiveTo harus YYYY-MM-DD' })
  effectiveTo?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  ppnRateBp?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  ppnDppFactorNum?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  ppnDppFactorDen?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => PphRatesDto)
  pphRatesBp?: PphRatesDto;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^https?:\/\//, { message: 'sourceUrl harus URL http(s)' })
  sourceUrl?: string;
}
