import { IsIn, IsUUID } from 'class-validator';

export const DOCUMENT_ENTITY_TYPES = [
  'PaymentApplication',
  'PaymentCertificate',
  'ChangeOrder',
] as const;

export class ListDocumentsQueryDto {
  @IsIn(DOCUMENT_ENTITY_TYPES)
  entityType!: (typeof DOCUMENT_ENTITY_TYPES)[number];

  @IsUUID()
  entityId!: string;
}
