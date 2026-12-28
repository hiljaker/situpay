import { IsString, Length } from 'class-validator';

export class ReissueDocumentDto {
  @IsString()
  @Length(5, 1000)
  reason!: string;
}
