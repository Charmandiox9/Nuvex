import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsUUID, IsBoolean, IsEmail, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';

export class ShareBody {
  @ApiProperty() @IsString() @Length(1, 36) entryId!: string;
  @ApiProperty({ default: 24 }) @IsInt() @Min(1) @Max(720) hours = 24;
  @ApiProperty({ default: 1 }) @IsInt() @Min(1) @Max(100) uses = 1;
  @ApiProperty({ default: false }) @IsBoolean() allowDownload = false;
  @ApiProperty({ required: false, minimum: 1, maximum: 10000 }) @IsOptional() @IsInt() @Min(1) @Max(10000) maxDownloads?: number;
}
export class RedeemBody {
  @ApiProperty({ writeOnly: true }) @IsString() @Length(6, 32) code!: string;
}
export class SendBody {
  @ApiProperty({ example: 'alguien@ejemplo.com' }) @IsEmail() @Length(3, 200) to!: string;
  @ApiProperty({ writeOnly: true }) @IsString() @Length(6, 64) code!: string;
}

export const shareStates = ['active', 'expired', 'exhausted', 'revoked'] as const;
export class SharePageQuery {
  @ApiProperty({ required: false, format: 'uuid' }) @IsOptional() @IsUUID() cursor?: string;
  @ApiProperty({ required: false, minimum: 1, maximum: 100, default: 20 })
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 20;
  @ApiProperty({ required: false, enum: shareStates }) @IsOptional() @IsIn(shareStates)
  status?: typeof shareStates[number];
}
