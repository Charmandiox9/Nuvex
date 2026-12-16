import { ApiProperty } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsIn, IsUUID, IsBoolean, IsInt, IsString, Length, Max, Min, ValidateIf } from 'class-validator';
import { maxFileSize, partSize } from '../storage/storage';

export class FolderBody {
  @ApiProperty({ example: 'Fotos' }) @IsString() @Length(1, 200) name!: string;
  @ApiProperty({ required: false }) @IsString() @Length(0, 36) parentId = '';
}
const policies = ['allow', 'ask', 'keep'] as const;
export class UploadBody extends FolderBody {
  @ApiProperty({ required: false, enum: policies }) @IsIn(policies) duplicates: typeof policies[number] = 'allow';
  @ApiProperty({ example: 'image/jpeg' }) @IsString() @Length(1, 120) mime!: string;
  @ApiProperty({ maximum: maxFileSize }) @IsInt() @Min(0) @Max(maxFileSize) size!: number;
  @ApiProperty() @IsString() @Length(1, 128) fingerprint!: string;
  @ApiProperty({ required: false }) @IsBoolean() overwrite = false;
}
export class ChangeBody {
  @ApiProperty({ required: false }) @ValidateIf((_object, value) => value !== undefined) @IsString() @Length(1, 200) name?: string;
  @ApiProperty({ required: false }) @ValidateIf((_object, value) => value !== undefined) @IsString() @Length(0, 36) parentId?: string;
  @ApiProperty({ required: false }) @IsBoolean() overwrite = false;
}
export class CompleteBody extends ChangeBody {
  @ApiProperty({ required: false, enum: policies }) @IsIn(policies) duplicates: typeof policies[number] = 'allow';
}

const batchActions = ['trash', 'restore', 'move', 'copy', 'purge'] as const;
export class BatchBody {
  @ApiProperty({ enum: batchActions }) @IsIn(batchActions) action!: typeof batchActions[number];
  @ApiProperty({ type: [String], minItems: 1, maxItems: 24, uniqueItems: true })
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(24) @ArrayUnique() @IsUUID('4', { each: true }) ids!: string[];
  @ApiProperty({ required: false }) @ValidateIf((_object, value) => value !== undefined)
  @IsString() @Length(0, 36) parentId?: string;
  @ApiProperty({ required: false }) @IsBoolean() confirmed = false;
}

export class ConfirmBody {
  @ApiProperty() @IsBoolean() confirmed!: boolean;
}

export class TextContentBody {
  @ApiProperty({ maxLength: 512_000 }) @IsString() @Length(0, 512_000) content!: string;
}

export class UploadCreated {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: partSize, description: 'Tamaño de parte en bytes, salvo la última.' }) partSize!: number;
}

class StorageVolume {
  @ApiProperty({ type: String, example: '53687091200' }) availableBytes!: string;
  @ApiProperty({ type: String, example: '107374182400' }) totalBytes!: string;
  @ApiProperty({ type: String, format: 'date-time' }) measuredAt!: string;
}

class LargeFile {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) parentId!: string;
  @ApiProperty({ type: String, example: '1048576' }) size!: string;
}

class CategoryUsage {
  @ApiProperty({ enum: ['image', 'video', 'audio', 'document', 'other'] }) category!: string;
  @ApiProperty({ type: String }) bytes!: string;
  @ApiProperty({ type: Number }) count!: number;
}

class DuplicateFile {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String }) name!: string;
  @ApiProperty({ type: String }) parentId!: string;
  @ApiProperty({ type: String }) updatedAt!: string;
}

class DuplicateGroup {
  @ApiProperty({ type: String }) hash!: string;
  @ApiProperty({ type: String }) size!: string;
  @ApiProperty({ type: [DuplicateFile] }) files!: DuplicateFile[];
}

export class StorageOverview {
  @ApiProperty({ type: String }) used!: string;
  @ApiProperty({ type: String }) quota!: string;
  @ApiProperty({ type: String }) trashBytes!: string;
  @ApiProperty({ type: Number }) failedMediaCount!: number;
  @ApiProperty({ type: StorageVolume, nullable: true }) volume!: StorageVolume | null;
  @ApiProperty({ type: [LargeFile], maxItems: 10 }) largestFiles!: LargeFile[];
  @ApiProperty({ type: [CategoryUsage] }) categories!: CategoryUsage[];
  @ApiProperty({ type: [DuplicateGroup] }) duplicateGroups!: DuplicateGroup[];
}
