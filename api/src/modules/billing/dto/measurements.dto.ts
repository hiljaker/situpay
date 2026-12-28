import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

const QUANTITY_PATTERN = /^\d{1,14}(\.\d{1,4})?$/;

export class CreateMeasurementDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;

  @IsOptional()
  @IsUUID()
  contractVersionId?: string;
}

export class UpdateMeasurementLineDto {
  @IsUUID()
  sovItemId!: string;

  @IsOptional()
  @IsString()
  @Matches(QUANTITY_PATTERN, {
    message: 'cumQty harus angka desimal 0..kapasitas dengan maksimal 4 desimal',
  })
  cumQty?: string;

  @IsOptional()
  @IsInt()
  cumPercentBp?: number;
}

export class UpdateMeasurementLinesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => UpdateMeasurementLineDto)
  lines!: UpdateMeasurementLineDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}
