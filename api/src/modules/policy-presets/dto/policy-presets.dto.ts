import { IsIn, IsObject, IsOptional, IsString, Length, Matches } from 'class-validator';
import { BUILTIN_PRESET_CODES, type BuiltinPresetCode } from '../../../domain/policy';

export class CreatePolicyPresetDto {
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{2,63}$/, {
    message: 'code harus diawali huruf besar dan berisi A-Z, 0-9, underscore (3-64 karakter)',
  })
  code!: string;

  @IsString()
  @Length(2, 200)
  name!: string;

  @IsIn([...BUILTIN_PRESET_CODES])
  basePresetCode!: BuiltinPresetCode;

  @IsOptional()
  @IsObject()
  policy?: Record<string, unknown>;
}

export class UpdatePolicyPresetDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;

  @IsOptional()
  @IsObject()
  policy?: Record<string, unknown>;
}
