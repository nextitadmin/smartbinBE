import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ConfigAttributes } from '@src/config';
import { Pay4ItProvider } from './providers/pay4it.provider';
import { InjectModel } from '@nestjs/mongoose';
import { Transaction } from '@models/transaction.model';
import { Model } from 'mongoose';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Topics } from '@common/topics';
import { TransactionCompletedJob } from '@src/transaction/dto/transaction-completed.job';
import {
  extractPaymentReference,
  isFailedPaymentStatus,
} from './mda-checkout';
import { secretsMatch } from '@common/security';

@Injectable()
export class PaymentService {
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private readonly configService: ConfigService<ConfigAttributes>,
    private pay4ItProvider: Pay4ItProvider,
    @InjectModel(Transaction.name) private transactionModel: Model<Transaction>,
    @InjectQueue(Topics.Queues.Transactions)
    private readonly transactionsQueue: Queue<TransactionCompletedJob>,
  ) {}

  async handlePaymentNotification(
    notification: Record<string, any>,
    paymentProvider: string,
  ): Promise<any> {
    const paymentProviderKey = this.configService.get('paymentProviderKey');
    const environment = this.configService.get('applicationEnvironment');
    if (!paymentProviderKey) {
      this.logger.error({ message: 'Payment provider key is missing' });
      throw new BadRequestException('Invalid payment!');
    }

    if (!secretsMatch(paymentProvider, paymentProviderKey)) {
      this.logger.error({ message: 'Invalid payment provider' });
      throw new BadRequestException('Invalid payment!');
    }

    const [provider] = paymentProviderKey.split(':');
    if (provider === 'PAY4IT') {
      const providerReference = extractPaymentReference(notification);
      if (!providerReference) {
        throw new BadRequestException('Invalid payment!');
      }

      const transaction = await this.transactionModel
        .findOne({
          $or: [
            { transactionReference: providerReference },
            { billReference: providerReference },
          ],
        })
        .select('transactionReference billReference')
        .lean();

      if (!transaction) {
        throw new NotFoundException('Transaction not found');
      }

      // MDA collections are confirmed on the bill reference. The Seerbit
      // query only applies to payments that were not raised as MDA bills.
      if (transaction.billReference) {
        if (isFailedPaymentStatus(notification)) {
          throw new UnprocessableEntityException(
            'Payment verification failed or not successful',
          );
        }
      } else if (environment === 'production') {
        const response = await this.pay4ItProvider.verifyPayment(
          providerReference,
        );
        if (
          response.status !== 'success' &&
          response.data.status !== 'Successful'
        ) {
          throw new UnprocessableEntityException(
            'Payment verification failed or not successful',
          );
        }
      }

      return await this.queueTransactionCompleted(
        transaction.transactionReference,
        this.paymentEvidence(notification),
      );
    }

    this.logger.error({ message: 'Invalid payment provider' });
    throw new BadRequestException('Invalid payment!');
  }

  async tsq(reference: string, userId: string) {
    const tx = await this.transactionModel
      .findOne({
        $or: [
          { transactionReference: reference },
          { billReference: reference },
        ],
      })
      .select('status transactionReference billReference userId')
      .lean();
    if (!tx || String(tx.userId) !== String(userId)) {
      throw new NotFoundException('Transaction not found');
    }

    return {
      status: tx.status,
      transactionReference: tx.transactionReference,
      billReference: tx.billReference,
    };
  }

  private paymentEvidence(notification: Record<string, any>) {
    const item = notification?.notificationItems?.[0]?.notificationRequestItem;
    const data = item?.data ?? notification?.data ?? {};
    return {
      reference: extractPaymentReference(notification),
      status:
        data?.status ??
        notification?.status ??
        notification?.paymentStatus ??
        null,
      amount: data?.amount?.value ?? data?.amount ?? notification?.amount ?? null,
    };
  }

  async queueTransactionCompleted(reference: string, gatewayResponse: any) {
    await this.transactionsQueue.add(
      Topics.Jobs.TransactionCompleted,
      {
        reference,
        gatewayResponse,
        provider: 'PAY4IT',
        receivedAt: new Date().toISOString(),
      },
      {
        jobId: `tx-completed-${reference}`,
      },
    );

    this.logger.log({
      message: 'Enqueued transaction.completed',
      reference,
      provider: 'Pay4It',
    });
  }
}
