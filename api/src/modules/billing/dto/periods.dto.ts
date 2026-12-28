import { Equals, IsBoolean, IsOptional, IsString, Length, Matches } from 'class-validator';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreatePeriodDto {
  @IsString()
  @Length(1, 100)
  label!: string;

  @Matches(DATE_PATTERN, { message: 'startDate harus YYYY-MM-DD' })
  startDate!: string;

  @Matches(DATE_PATTERN, { message: 'endDate harus YYYY-MM-DD' })
  endDate!: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'cutoffDate harus YYYY-MM-DD' })
  cutoffDate?: string;
}

export class UpdatePeriodDto {
  @IsOptional()
  @IsString()
  @Length(1, 100)
  label?: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'startDate harus YYYY-MM-DD' })
  startDate?: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'endDate harus YYYY-MM-DD' })
  endDate?: string;

  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'cutoffDate harus YYYY-MM-DD' })
  cutoffDate?: string;
}

export class ClosePeriodDto {
  @IsBoolean()
  @Equals(true, { message: 'confirm wajib bernilai true untuk menutup periode' })
  confirm!: boolean;
}
