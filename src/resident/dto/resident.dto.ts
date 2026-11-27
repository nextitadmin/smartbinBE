import { BinType, LAWMACustomerType } from '@models/smart-bin.model';
import { LawmaCustomerType } from '@models/users/resident.model';
import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsString,
  MinLength,
  IsNotEmpty,
  IsBoolean,
  IsOptional,
  IsEnum,
  IsMongoId,
} from 'class-validator';

export class CreateResidentAccountDto {
  // Needs a class-validator decorator: the global ValidationPipe runs with
  // whitelist: true and strips undecorated fields before the service sees them.
  @ApiProperty({ example: 'PAYER-D7F375C4' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty({ message: 'payerId is required' })
  payerId: string;

  @ApiProperty()
  @IsString()
  password: string;

  @ApiProperty()
  @IsString()
  confirmPassword: string;

  @ApiProperty()
  @IsMongoId({ message: 'lgaId must be a valid LGA id' })
  lgaId: string;
}

export class ResidentLoginDto {
  @ApiProperty()
  @IsEmail()
  email: string;

  @ApiProperty()
  @IsString()
  @MinLength(6)
  password: string;
}

export class ProfileDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  imageUrl: string;
}

export class UpdateProfileDto {
  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  firstName?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  lastName?: string;

  @ApiProperty({ required: false })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiProperty({ required: false })
  @IsString()
  @IsOptional()
  phoneNumber?: string;
}

export class CreateApplicationDto {
  @ApiProperty()
  @IsString()
  firstName: string;

  @ApiProperty()
  @IsString()
  surname: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  email?: string;

  @ApiProperty()
  @IsString()
  phoneNumber?: string;

  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  payerId: string;

  @ApiProperty()
  @IsString()
  buildingType?: string;

  @ApiProperty()
  @IsBoolean()
  useYourAddress?: boolean;

  @ApiProperty()
  @IsString()
  streetName?: string;

  @ApiProperty()
  @IsString()
  houseName?: string;

  @ApiProperty()
  @IsString()
  houseNumber?: string;

  @ApiProperty()
  @IsString()
  flatNumber?: string;

  @ApiProperty()
  @IsString()
  address?: string;

  @ApiProperty()
  @IsString()
  closestLandmark?: string;

  @ApiProperty()
  @IsString()
  localGovernmentArea?: string;

  @ApiProperty({ enum: LAWMACustomerType, required: false })
  @IsOptional()
  @IsEnum(LawmaCustomerType, {
    message: `Lawma Customer Type must be either be '${LAWMACustomerType.New}' or '${LAWMACustomerType.Returning}'`,
  })
  lawmaCustomerType?: LAWMACustomerType;

  @ApiProperty({ enum: BinType, default: BinType.Smart })
  @IsEnum(BinType, {
    message: `Bin Type must be either be '${BinType.Smart}' or '${BinType.Non_Smart}'`,
  })
  binType: BinType = BinType.Smart;

  @ApiProperty()
  @IsString()
  buildingName?: string;

  @ApiProperty({
    required: false,
  })
  @IsMongoId()
  @IsOptional()
  corporateId: string;

  @ApiProperty({
    required: false,
  })
  @IsMongoId()
  @IsOptional()
  residentId: string;

  @ApiProperty({
    required: false,
  })
  @IsMongoId()
  @IsOptional()
  agentId: string;
}

export class VerifyResidentLogin {
  @ApiProperty()
  @IsString()
  code: string;
}

export class ResidentForgotPasswordDto {
  @ApiProperty()
  @IsEmail()
  email: string;
}

export class ResidentVerifyResetCodeDto {
  @ApiProperty()
  @IsString()
  code: string;
}

export class ResetPasswordDto {
  @ApiProperty()
  @IsString()
  password: string;

  @ApiProperty()
  @IsString()
  confirmPassword: string;
}

export class GetApplicationParamDto {
  @ApiProperty()
  @IsString()
  applicationId: string;
}
