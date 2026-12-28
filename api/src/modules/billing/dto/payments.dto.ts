import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export class CreatePaymentDto {
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  amount!: number;

  @Matches(DATE_PATTERN, { message: 'paidAt harus YYYY-MM-DD' })
  paidAt!: string;

  @IsString()
  @Length(1, 100)
  reference!: string;

  @IsIn(['BANK_TRANSFER', 'CHEQUE', 'CASH', 'OTHER'])
  method!: 'BANK_TRANSFER' | 'CHEQUE' | 'CASH' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class PaymentAllocationItemDto {
  @IsUUID()
  certificateId!: string;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  amount!: number;
}

export class CreatePaymentAllocationsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PaymentAllocationItemDto)
  allocations!: PaymentAllocationItemDto[];
}

export class ReverseAllocationDto {
  @IsString()
  @Length(1, 500)
  reason!: string;
}
