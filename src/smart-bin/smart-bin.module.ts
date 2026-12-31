import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SmartBin, SmartBinSchema } from '@models/smart-bin.model';
import { Resident, ResidentSchema } from '@models/users/resident.model';
import { Agent, AgentSchema } from '@models/users/agent.model';
import { Corporate, CorporateSchema } from '@models/users/corporate.model';
import {
  FacilityManager,
  FacilityManagerSchema,
} from '@models/users/facility-manager.model';
import { Bill, BillSchema } from '@models/bill.model';
import { Wallet, WalletSchema } from '@models/wallet.model';
import { Transaction, TransactionSchema } from '@models/transaction.model';
import { SmartBinService } from './smart-bin.service';
import { SmartBinWorker } from './smart-bin.worker';
import { SmartBinAmountController } from './smart-bin-amount.controller';
import { AgentModule } from '@src/agent/agent.module';
import { PaymentModule } from '@src/payment/payment.module';
import { Facility, FacilitySchema } from '@models/facilities';
import { TeamMember, TeamMemberSchema } from '../models/team.model';
import { Lga, LgaSchema } from '@models/lgas.model';
import { ServiceChargeModule } from '@src/service-charge/service-charge.module';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SmartBin.name, schema: SmartBinSchema },
      { name: Resident.name, schema: ResidentSchema },
      { name: Agent.name, schema: AgentSchema },
      { name: Corporate.name, schema: CorporateSchema },
      { name: FacilityManager.name, schema: FacilityManagerSchema },
      { name: Bill.name, schema: BillSchema },
      { name: Wallet.name, schema: WalletSchema },
      { name: Transaction.name, schema: TransactionSchema },
      { name: Facility.name, schema: FacilitySchema },
      { name: TeamMember.name, schema: TeamMemberSchema },
      { name: Lga.name, schema: LgaSchema },
    ]),
    AgentModule,
    PaymentModule,
    ServiceChargeModule,
  ],
  controllers: [SmartBinAmountController],
  providers: [SmartBinService, SmartBinWorker],
  exports: [SmartBinService],
})
export class SmartBinModule {}
