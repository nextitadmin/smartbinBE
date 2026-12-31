import { Global, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  ServiceCharge,
  ServiceChargeSchema,
} from '@models/service-charge.model';
import { AuthModule } from '@src/lawma/auth/auth.module';
import { AdminServiceChargeController } from './admin-service-charge.controller';
import {
  ServiceChargeController,
  WasteBillAmountController,
} from './service-charge.controller';
import { ServiceChargeService } from './service-charge.service';

@Global()
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: ServiceCharge.name, schema: ServiceChargeSchema },
    ]),
    AuthModule,
  ],
  controllers: [
    ServiceChargeController,
    WasteBillAmountController,
    AdminServiceChargeController,
  ],
  providers: [ServiceChargeService],
  exports: [ServiceChargeService],
})
export class ServiceChargeModule {}
