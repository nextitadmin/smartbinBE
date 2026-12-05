import { Module } from '@nestjs/common';
import { KycFlowController } from './kycFlow.controller';
import { KycFlowService } from './kycFlow.service';
import { KycModule } from '@src/kyc/kyc.module';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    KycModule,
    AuthModule,
  ],
  controllers: [KycFlowController],
  providers: [KycFlowService],
})
export class KycFlowModule {}
