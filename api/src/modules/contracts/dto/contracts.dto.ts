import { IsInt, IsObject, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

export class CreateContractDto {
  @IsString()
  @Length(2, 64)
  number!: string;

  @IsString()
  @Length(2, 200)
  title!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate harus YYYY-MM-DD' })
  startDate!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'plannedCompletionDate harus YYYY-MM-DD' })
  plannedCompletionDate!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  defectLiabilityMonths?: number;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  baselineContractSum!: number;

  @IsOptional()
  @IsObject()
  policy?: Record<string, unknown>;
}

export class UpdateContractDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  title?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'startDate harus YYYY-MM-DD' })
  startDate?: string;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'plannedCompletionDate harus YYYY-MM-DD' })
  plannedCompletionDate?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(120)
  defectLiabilityMonths?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  baselineContractSum?: number;

  @IsOptional()
  @IsObject()
  policy?: Record<string, unknown>;
}

export class ActivateContractDto {
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  expectedContractSum!: number;
}

export class ValidatePolicyDto {
  @IsOptional()
  @IsObject()
  policy?: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  baselineContractSum?: number;
}
