import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { AxiosError } from 'axios';
import { ConfigAttributes } from '@src/config';
import { ApplicationEnvironment } from '@common/constants';
import { UserRole } from '@models/types';
import { Resident } from '@models/users/resident.model';
import { Agent } from '@models/users/agent.model';
import { Corporate } from '@models/users/corporate.model';
import { FacilityManager } from '@models/users/facility-manager.model';
import {
  PaymentMethod,
  ServiceType,
  Transaction,
  TransactionStatus,
} from '@models/transaction.model';
import {
  buildPay4ItUrl,
  buildReturnUrl,
  formatAppliedDate,
  koboToNaira,
  resolveRevenueCode,
} from './mda-checkout';

export interface MdaCheckout {
  transactionReference: string;
  billReference: string;
  paymentUrl: string;
  agencyCode: string;
  revenueCode: string;
  harmonized: boolean;
  /** Amount billed with the MDA, in naira. */
  amount: number;
}

/**
 * Raises an MDA bill through TrustPointly and returns the Pay4IT link
 * the frontend already expects alongside the payment reference.
 */
@Injectable()
export class MdaPaymentService {
  private readonly logger = new Logger(MdaPaymentService.name);

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService<ConfigAttributes>,
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<Transaction>,
    @InjectModel(Resident.name) private readonly residentModel: Model<Resident>,
    @InjectModel(Agent.name) private readonly agentModel: Model<Agent>,
    @InjectModel(Corporate.name)
    private readonly corporateModel: Model<Corporate>,
    @InjectModel(FacilityManager.name)
    private readonly facilityModel: Model<FacilityManager>,
  ) {}

  async openCheckout(assessmentReference: string): Promise<MdaCheckout> {
    const mdaConfig = this.configService.get('mda', { infer: true });
    if (!mdaConfig.applyRevenueCheckout) {
      return null;
    }

    const transaction = await this.transactionModel.findOne({
      transactionReference: assessmentReference,
    });

    if (!transaction) {
      throw new NotFoundException('Transaction not found');
    }

    if (transaction.status === TransactionStatus.Successful) {
      throw new BadRequestException('Transaction already completed');
    }

    if (
      transaction.service === ServiceType.WalletTopUp ||
      transaction.service === ServiceType.Subscription ||
      transaction.service === ServiceType.WalletCharge
    ) {
      throw new BadRequestException('This payment does not use MDA billing');
    }

    if (transaction.billReference && transaction.paymentUrl) {
      const revenue = resolveRevenueCode(
        transaction.service,
        this.revenueConfig(),
      );
      return {
        transactionReference: transaction.transactionReference,
        billReference: transaction.billReference,
        paymentUrl: transaction.paymentUrl,
        agencyCode: transaction.metadata?.agencyCode || revenue.agencyCode,
        revenueCode: transaction.metadata?.revenueCode || revenue.revenueCode,
        harmonized: Boolean(transaction.metadata?.harmonized),
        amount: koboToNaira(transaction.amount),
      };
    }

    const amount = koboToNaira(transaction.amount);
    if (!amount || amount <= 0) {
      throw new BadRequestException('Payment amount is invalid');
    }

    const { agencyCode, revenueCode } = resolveRevenueCode(
      transaction.service,
      this.revenueConfig(),
    );
    const payerId = await this.resolvePayerId(
      String(transaction.userId),
      transaction.userType,
    );
    const appliedDate = formatAppliedDate(new Date());
    const bill = await this.createBill({
      payerId,
      assessmentReference,
      appliedDate,
      agencyCode,
      revenueCode,
      amount,
      period: appliedDate.slice(0, 4),
    });

    const callbackUrl = buildReturnUrl(
      this.configService.get('frontendUrl', { infer: true }),
      bill.billReference,
    );
    const mda = this.configService.get('mda', { infer: true });
    if (!mda.pay4it.mdaKey) {
      throw new BadRequestException('Payment MDA key is not configured');
    }
    const paymentUrl = buildPay4ItUrl({
      billReference: bill.billReference,
      callbackUrl,
      harmonized: bill.harmonized,
      mdaKey: mda.pay4it.mdaKey,
    });

    transaction.billReference = bill.billReference;
    transaction.paymentUrl = paymentUrl;
    transaction.paymentMethod = PaymentMethod.PaymentGateway;
    if (transaction.status === TransactionStatus.Abandoned) {
      transaction.status = TransactionStatus.Pending;
    }
    transaction.metadata = {
      ...(transaction.metadata || {}),
      agencyCode,
      revenueCode,
      assessmentReference,
      harmonized: bill.harmonized,
      billTotalAmount: bill.totalAmount ?? amount,
      payerId,
    };
    await transaction.save();

    this.logger.log({
      message: 'MDA bill created',
      assessmentReference,
      billReference: bill.billReference,
      revenueCode,
      agencyCode,
      service: transaction.service,
    });

    return {
      transactionReference: assessmentReference,
      billReference: bill.billReference,
      paymentUrl,
      agencyCode,
      revenueCode,
      harmonized: bill.harmonized,
      amount: bill.totalAmount ?? amount,
    };
  }

  private revenueConfig() {
    const mda = this.configService.get('mda', { infer: true });
    return {
      agencyCode: mda.agencyCode,
      revenueCode: mda.revenueCode,
      wasteDisposal: mda.revenueCodes.wasteDisposal,
      smartBin: mda.revenueCodes.smartBin,
    };
  }

  private async resolvePayerId(
    userId: string,
    userType: UserRole,
  ): Promise<string> {
    const query = { _id: userId };
    const projection = 'payerId';

    let payerId: string | undefined;
    if (userType === UserRole.Resident) {
      payerId = (
        await this.residentModel.findOne(query).select(projection).lean()
      )?.payerId;
    } else if (userType === UserRole.Agent) {
      payerId = (await this.agentModel.findOne(query).select(projection).lean())
        ?.payerId;
    } else if (userType === UserRole.Corporate) {
      payerId = (
        await this.corporateModel.findOne(query).select(projection).lean()
      )?.payerId;
    } else if (userType === UserRole.Facility) {
      payerId = (
        await this.facilityModel.findOne(query).select(projection).lean()
      )?.payerId;
    }

    return payerId || userId;
  }

  private async createBill(input: {
    payerId: string;
    assessmentReference: string;
    appliedDate: string;
    agencyCode: string;
    revenueCode: string;
    amount: number;
    period: string;
  }): Promise<{
    billReference: string;
    harmonized: boolean;
    totalAmount?: number;
  }> {
    const environment = this.configService.get('applicationEnvironment', {
      infer: true,
    });
    const mdaPayerId = input.payerId.split('-')[1];
    if (environment === ApplicationEnvironment.Development) {
      input.payerId = `N-123456`;
    } else {
      input.payerId = `N-${mdaPayerId}`;
    }
    input.assessmentReference = `SMARTBIN-${input.assessmentReference}`;
    console.log({ input });
    const mda = this.configService.get('mda', { infer: true });
    const apiKey =
      mda.apiKey || this.configService.get('kyc', { infer: true }).apiKey;

    if (!apiKey) {
      throw new BadRequestException('Payment bill service is not configured');
    }

    if (
      this.configService.get('applicationEnvironment', { infer: true }) ===
        ApplicationEnvironment.Production &&
      !process.env.TRUSTPOINTLY_REVPAY_BASE_URL
    ) {
      throw new BadRequestException('Payment bill service is not configured');
    }

    try {
      const response = await this.httpService.axiosRef.post(
        `${mda.baseUrl.replace(/\/$/, '')}/api/v1/revpay/bills`,
        {
          payerId: input.payerId,
          assessmentReference: input.assessmentReference,
          appliedDate: input.appliedDate,
          items: [
            {
              agencyCode: input.agencyCode,
              revenueCode: input.revenueCode,
              amount: input.amount,
              period: input.period,
            },
          ],
        },
        {
          headers: {
            'Content-Type': 'application/json',
            'X-API-Key': apiKey,
          },
        },
      );

      const body = response.data?.data ?? response.data ?? {};
      const billReference = body.billReference || body.bill_reference;
      if (!billReference) {
        this.logger.error({
          message: 'MDA bill response missing billReference',
          assessmentReference: input.assessmentReference,
        });
        throw new BadRequestException('Unable to generate payment bill');
      }

      return {
        billReference: String(billReference),
        harmonized: Boolean(body.harmonized),
        totalAmount:
          typeof body.totalAmount === 'number' ? body.totalAmount : undefined,
      };
    } catch (error) {
      if (error instanceof BadRequestException) throw error;

      const axiosError = error as AxiosError;
      const providerMessage = (axiosError.response?.data as any)?.message;
      this.logger.error({
        message: 'MDA bill creation failed',
        assessmentReference: input.assessmentReference,
        status: axiosError.response?.status,
        providerMessage,
      });
      throw new BadRequestException(
        typeof providerMessage === 'string' && providerMessage.length < 200
          ? providerMessage
          : 'Unable to generate payment bill',
      );
    }
  }
}
