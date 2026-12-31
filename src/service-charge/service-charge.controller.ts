import { Auth } from '@common/decorators/auth.decorator';
import { SuccessResponse } from '@common/http';
import { Controller, Get, Param } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ServiceChargeKey } from '@models/service-charge.model';
import { ServiceChargeService } from './service-charge.service';

@ApiTags('Service Charges')
@Auth()
@Controller({
  path: 'service-charges',
  version: '1',
})
export class ServiceChargeController {
  constructor(private readonly serviceChargeService: ServiceChargeService) {}

  @Get()
  async getServiceCharges() {
    return new SuccessResponse(
      'Service charges retrieved successfully',
      await this.serviceChargeService.getAll(),
    );
  }

  @Get(':key')
  async getServiceCharge(@Param('key') key: string) {
    return new SuccessResponse(
      'Service charge retrieved successfully',
      await this.serviceChargeService.getByKey(key),
    );
  }
}

@ApiTags('Waste Bill')
@Auth()
@Controller({
  path: 'waste-bill',
  version: '1',
})
export class WasteBillAmountController {
  constructor(private readonly serviceChargeService: ServiceChargeService) {}

  @Get('amount')
  async getWasteBillAmount() {
    const charge = await this.serviceChargeService.getByKey(
      ServiceChargeKey.WasteBill,
    );
    return new SuccessResponse('Waste bill amount retrieved successfully', {
      amount: charge.amount,
    });
  }
}
