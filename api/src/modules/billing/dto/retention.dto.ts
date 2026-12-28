import { IsIn } from 'class-validator';

export class CreateRetentionReleaseDto {
  @IsIn(['PHO', 'FHO'])
  milestone!: 'PHO' | 'FHO';
}
