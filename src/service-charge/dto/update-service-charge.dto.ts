import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsNumber,
  IsOptional,
  Min,
  ValidateNested,
} from 'class-validator';
import { ServiceChargeKey } from '@models/service-charge.model';

export class UpdateServiceChargeDto {
  @ApiProperty({
    description: 'Charge amount in naira',
    example: 100000,
  })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  amount: number;
}

export class UpdateServiceChargeItemDto extends UpdateServiceChargeDto {
  @ApiProperty({
    enum: ServiceChargeKey,
    example: ServiceChargeKey.SmartBin,
  })
  @IsEnum(ServiceChargeKey)
  key: ServiceChargeKey;
}

export class UpdateServiceChargesDto {
  @ApiPropertyOptional({ example: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  smartBin?: number;

  @ApiPropertyOptional({ example: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  wasteBill?: number;

  @ApiPropertyOptional({ example: 100000 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  wastePickup?: number;

  @ApiPropertyOptional({ type: [UpdateServiceChargeItemDto] })
  @IsOptional()
  @ValidateNested({ each: true })
  @Type(() => UpdateServiceChargeItemDto)
  charges?: UpdateServiceChargeItemDto[];
}
