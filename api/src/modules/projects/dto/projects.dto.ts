import { IsOptional, IsString, IsUUID, Length, Matches, MaxLength } from 'class-validator';

export class CreateProjectDto {
  @IsString()
  @Length(2, 64)
  @Matches(/^[A-Za-z0-9._-]+$/, {
    message: 'code hanya boleh huruf, angka, titik, garis bawah, atau tanda hubung',
  })
  code!: string;

  @IsString()
  @Length(2, 200)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @IsOptional()
  @IsUUID()
  ownerOrgId?: string;
}

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  location?: string;

  @IsOptional()
  @IsUUID()
  ownerOrgId?: string;
}
