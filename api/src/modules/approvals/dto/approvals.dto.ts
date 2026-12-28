import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ListApprovalsQueryDto {
  @IsOptional()
  @IsIn(['pending', 'all'])
  status?: 'pending' | 'all';
}

export class DecideApprovalDto {
  @IsIn(['APPROVE', 'REQUEST_CHANGES', 'REJECT'])
  decision!: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  comment?: string;
}
