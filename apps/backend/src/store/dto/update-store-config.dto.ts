import { IsNumber, IsOptional, Min, Max, IsArray, IsBoolean, ValidateIf } from 'class-validator';
import { TopUpServiceItem, UpdateStoreConfigRequest } from '@growfast/shared-types';

export class UpdateStoreConfigDto implements UpdateStoreConfigRequest {
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @IsOptional()
  @Min(0)
  @Max(100)
  expressSurchargePercent?: number | null;

  @IsOptional()
  @IsBoolean()
  sameDayExpressEnabled?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0, { message: 'Same-Day Express surcharge percentage must be a non-negative number.' })
  sameDayExpressSurchargePercent?: number | null;

  @IsOptional()
  @IsBoolean()
  nextDayExpressEnabled?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsNumber({ allowNaN: false, allowInfinity: false })
  @Min(0, { message: 'Next-Day Express surcharge percentage must be a non-negative number.' })
  nextDayExpressSurchargePercent?: number | null;

  @IsOptional()
  @IsArray()
  topUpServices?: TopUpServiceItem[];
}
