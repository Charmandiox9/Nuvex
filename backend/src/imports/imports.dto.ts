import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, Equals, IsArray, IsIn, Matches, IsDefined, IsOptional, IsString, Length, ValidateNested } from 'class-validator';

export class Input {
  @ApiProperty({ description: 'Objeto JSON, arreglo o cadena de entrada.' }) @IsDefined() json!: unknown;
}
export class Candidate {
  @ApiProperty() @IsString() @Length(1, 2048) url!: string;
  @ApiProperty({ required: false }) @IsOptional() @IsString() @Length(1, 200) name?: string;
}
export class Batch {
  @ApiProperty({ required: false }) @IsString() @Length(0, 36) parentId = '';
  @ApiProperty({ type: [Candidate] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100)
  @ValidateNested({ each: true }) @Type(() => Candidate) items!: Candidate[];
}
export class ApiKey {
  @ApiProperty({ writeOnly: true }) @IsString() @Length(10, 250) key!: string;
}
export class Suggestion {
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30)
  @IsString({ each: true }) @Length(1, 2048, { each: true }) urls!: string[];
}

export class FilterRequest {
  @ApiProperty({ maxLength: 300, example: 'Videos de más de 100 MB de la última semana' })
  @IsString() @Length(1, 300) @Matches(/\S/) prompt!: string;
  @ApiProperty({ enum: [true] }) @Equals(true) confirmed!: boolean;
}

const types = ['', 'file', 'folder', 'image', 'video', 'audio'];
const dates = ['', 'week', 'month', 'year'];
const sizes = ['', 'small', 'medium', 'large'];
const sorts = ['name', 'recent', 'size'];

export class FilterProposal {
  @ApiProperty({ maxLength: 200 }) @IsString() @Length(0, 200) @Matches(/^[^\p{Cc}]*$/u) q!: string;
  @ApiProperty({ enum: types }) @IsIn(types) type!: string;
  @ApiProperty({ enum: dates }) @IsIn(dates) date!: string;
  @ApiProperty({ enum: sizes }) @IsIn(sizes) size!: string;
  @ApiProperty({ enum: sorts }) @IsIn(sorts) sort!: string;
}
