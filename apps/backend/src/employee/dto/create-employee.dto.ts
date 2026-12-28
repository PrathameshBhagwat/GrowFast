import { IsBoolean, IsIn, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { Role } from '@growfast/shared-types';

export class CreateEmployeeDto {
  @IsNotEmpty({ message: 'Employee name is required' })
  @IsString()
  name!: string;

  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsString()
  email?: string;

  @IsNotEmpty({ message: 'PIN is required' })
  @IsString()
  @Matches(/^\d{4,6}$/, { message: 'PIN must be 4 to 6 numeric digits' })
  pin!: string;

  @IsNotEmpty({ message: 'Role is required' })
  @IsIn([Role.OWNER, Role.COUNTER], {
    message: 'Invalid employee role. Only OWNER and COUNTER roles are permitted.',
  })
  role!: Role;

  @IsOptional()
  @IsString()
  storeId?: string;

  @IsOptional()
  @IsString()
  photoUrl?: string;

  @IsOptional()
  @IsString()
  passportPhotoUrl?: string;

  @IsOptional()
  @IsString()
  aadhaarFrontUrl?: string;

  @IsOptional()
  @IsString()
  aadhaarBackUrl?: string;

  @IsOptional()
  @IsString()
  currentAddress?: string;

  @IsOptional()
  @IsString()
  permanentAddress?: string;

  @IsOptional()
  @IsBoolean()
  sameAsCurrentAddress?: boolean;
}
