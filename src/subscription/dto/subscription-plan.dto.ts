import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Min,
  MinLength,
} from 'class-validator';

export const SUBSCRIPTION_PLAN_INTERVALS = ['month', 'year'] as const;

export class CreateSubscriptionPlanDto {
  @ApiProperty({ example: '1 Month' })
  @IsString()
  @MinLength(1)
  name: string;

  @ApiProperty({
    description: 'Plan price in kobo',
    example: 500000,
  })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  price: number;

  @ApiProperty({ example: 1 })
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  duration: number;

  @ApiProperty({ enum: SUBSCRIPTION_PLAN_INTERVALS, example: 'month' })
  @IsIn(SUBSCRIPTION_PLAN_INTERVALS)
  interval: (typeof SUBSCRIPTION_PLAN_INTERVALS)[number];
}

export class UpdateSubscriptionPlanDto {
  @ApiPropertyOptional({ example: '1 Month' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional({
    description: 'Plan price in kobo',
    example: 500000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  price?: number;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(1)
  duration?: number;

  @ApiPropertyOptional({ enum: SUBSCRIPTION_PLAN_INTERVALS, example: 'month' })
  @IsOptional()
  @IsIn(SUBSCRIPTION_PLAN_INTERVALS)
  interval?: (typeof SUBSCRIPTION_PLAN_INTERVALS)[number];
}
