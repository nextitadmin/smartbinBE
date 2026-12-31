import {
  AdminAuth,
  AuthenticatedAdmin,
} from '@common/decorators/auth.decorator';
import { SuccessResponse } from '@common/http';
import { AdminUser } from '@common/types';
import { Body, Controller, Get, Param, Patch, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  UpdateServiceChargeDto,
  UpdateServiceChargesDto,
} from './dto/update-service-charge.dto';
import { ServiceChargeService } from './service-charge.service';

@ApiTags('Admin/Service Charges')
@AdminAuth()
@Controller({
  path: 'lawma/service-charges',
  version: '1',
})
export class AdminServiceChargeController {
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

  @Put()
  async updateServiceCharges(
    @AuthenticatedAdmin() admin: AdminUser,
    @Body() dto: UpdateServiceChargesDto,
  ) {
    return new SuccessResponse(
      'Service charges updated successfully',
      await this.serviceChargeService.updateMany(dto, admin?.id),
    );
  }

  @Patch(':key')
  async updateServiceCharge(
    @AuthenticatedAdmin() admin: AdminUser,
    @Param('key') key: string,
    @Body() dto: UpdateServiceChargeDto,
  ) {
    return new SuccessResponse(
      'Service charge updated successfully',
      await this.serviceChargeService.updateByKey(key, dto, admin?.id),
    );
  }
}
