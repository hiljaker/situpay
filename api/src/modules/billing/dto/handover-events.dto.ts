import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreateHandoverEventDto {
  @IsIn(['PHO', 'FHO'])
  kind!: 'PHO' | 'FHO';

  @Matches(DATE_PATTERN, { message: 'eventDate harus YYYY-MM-DD' })
  eventDate!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class HandoverOwnerDecisionDto {
  @IsIn(['APPROVE', 'REJECT'])
  decision!: 'APPROVE' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
