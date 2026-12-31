import { IsEnum, IsISO8601, IsOptional, IsString, MinLength, ValidateIf } from 'class-validator';
import { DueDateMode, UpdateDueDateRequest } from '@growfast/shared-types';

export class UpdateDueDateDto implements UpdateDueDateRequest {
  @IsOptional()
  @IsEnum(DueDateMode)
  dueDateMode?: DueDateMode;

  @ValidateIf((o) => o.dueDateMode !== DueDateMode.AUTO)
  @IsISO8601()
  effectiveDueDate?: string;

  @ValidateIf((o) => o.dueDateMode !== DueDateMode.AUTO && o.reason !== undefined)
  @IsString()
  @MinLength(5)
  reason?: string;
}
