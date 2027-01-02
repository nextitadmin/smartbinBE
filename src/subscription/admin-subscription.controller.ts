import { AdminAuth } from '@common/decorators/auth.decorator';
import { SuccessResponse } from '@common/http';
import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CreateSubscriptionPlanDto,
  UpdateSubscriptionPlanDto,
} from './dto/subscription-plan.dto';
import { SubscriptionService } from './subscription.service';

@ApiTags('Admin/Subscription Plans')
@AdminAuth()
@Controller({
  path: 'lawma/subscription-plans',
  version: '1',
})
export class AdminSubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get()
  async getPlans() {
    return new SuccessResponse(
      'Subscription plans retrieved successfully',
      await this.subscriptionService.getPlans(),
    );
  }

  @Post()
  async createPlan(@Body() dto: CreateSubscriptionPlanDto) {
    return new SuccessResponse(
      'Subscription plan created successfully',
      await this.subscriptionService.createPlan(dto),
    );
  }

  @Patch(':id')
  async updatePlan(
    @Param('id') id: string,
    @Body() dto: UpdateSubscriptionPlanDto,
  ) {
    return new SuccessResponse(
      'Subscription plan updated successfully',
      await this.subscriptionService.updatePlan(id, dto),
    );
  }

  @Delete(':id')
  async deletePlan(@Param('id') id: string) {
    return new SuccessResponse(
      'Subscription plan deleted successfully',
      await this.subscriptionService.deletePlan(id),
    );
  }
}
