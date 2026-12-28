import { IsIn, IsOptional, Matches } from 'class-validator';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class ArQueryDto {
  @IsOptional()
  @Matches(DATE_PATTERN, { message: 'asOf harus YYYY-MM-DD' })
  asOf?: string;

  @IsOptional()
  @IsIn(['json', 'csv'])
  format?: 'json' | 'csv';
}
