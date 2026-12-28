import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import type {
  CancelOrderItemSelection,
  CancelOrderItemsRequest,
  CancelOrderRequest,
} from '@growfast/shared-types';

export class CancelOrderDto implements Omit<CancelOrderRequest, 'orderId'> {
  @IsOptional()
  @IsString()
  orderId?: string;

  @IsString()
  @IsNotEmpty({ message: 'Cancellation reason is required' })
  @MaxLength(500)
  reason!: string;
}

export class CancelOrderItemSelectionDto implements CancelOrderItemSelection {
  @IsString()
  @IsNotEmpty({ message: 'Order item ID is required' })
  orderItemId!: string;

  @IsOptional()
  @IsBoolean()
  cancelEntireItem?: boolean;

  @IsOptional()
  @IsInt({ message: 'Cancellation quantity must be a whole integer' })
  @Min(1, { message: 'Cancellation quantity must be at least 1' })
  quantity?: number;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  garmentIds?: string[];
}

export class CancelOrderItemsDto implements Omit<CancelOrderItemsRequest, 'orderId'> {
  @IsOptional()
  @IsString()
  orderId?: string;

  @IsArray()
  @ArrayNotEmpty({ message: 'At least one order item must be selected for cancellation' })
  @ValidateNested({ each: true })
  @Type(() => CancelOrderItemSelectionDto)
  items!: CancelOrderItemSelectionDto[];

  @IsString()
  @IsNotEmpty({ message: 'Cancellation reason is required' })
  @MaxLength(500)
  reason!: string;
}

export class CancelOrderItemQuantityDto {
  @IsOptional()
  @IsString()
  orderId?: string;

  @IsOptional()
  @IsString()
  orderItemId?: string;

  @IsOptional()
  @IsBoolean()
  cancelEntireItem?: boolean;

  @IsOptional()
  @IsInt({ message: 'Cancellation quantity must be a whole integer' })
  @Min(1, { message: 'Cancellation quantity must be at least 1' })
  quantity?: number;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  garmentIds?: string[];

  @IsString()
  @IsNotEmpty({ message: 'Cancellation reason is required' })
  @MaxLength(500)
  reason!: string;
}
