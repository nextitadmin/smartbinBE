import { AuthUser } from '@common/types';
import { SubscriptionPlan } from '@models/subscription-plan.model';
import { Subscription, SubscriptionStatus } from '@models/subscription.model';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { SubscribePlanDTO } from './dto/subscription.dto';
import {
  CreateSubscriptionPlanDto,
  UpdateSubscriptionPlanDto,
} from './dto/subscription-plan.dto';
import { Transaction, TransactionStatus } from '@models/transaction.model';

@Injectable()
export class SubscriptionService {
  constructor(
    @InjectModel(SubscriptionPlan.name)
    private readonly subscriptionPlans: Model<SubscriptionPlan>,
    @InjectModel(Subscription.name)
    private readonly subscriptions: Model<Subscription>,
    @InjectModel(Transaction.name)
    private readonly transactions: Model<Transaction>,
  ) {}

  async getPlans() {
    return this.subscriptionPlans
      .find()
      .select('name price interval duration')
      .sort({ duration: 1, interval: 1 });
  }

  async createPlan(dto: CreateSubscriptionPlanDto) {
    const existing = await this.subscriptionPlans.findOne({
      name: dto.name.trim(),
    });
    if (existing) {
      throw new BadRequestException('A subscription plan with this name already exists');
    }

    return this.subscriptionPlans.create({
      name: dto.name.trim(),
      price: dto.price,
      duration: dto.duration,
      interval: dto.interval,
    });
  }

  async updatePlan(id: string, dto: UpdateSubscriptionPlanDto) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid subscription plan id');
    }

    if (
      dto.name === undefined &&
      dto.price === undefined &&
      dto.duration === undefined &&
      dto.interval === undefined
    ) {
      throw new BadRequestException('Provide at least one field to update');
    }

    if (dto.name) {
      const existing = await this.subscriptionPlans.findOne({
        name: dto.name.trim(),
        _id: { $ne: id },
      });
      if (existing) {
        throw new BadRequestException(
          'A subscription plan with this name already exists',
        );
      }
    }

    const plan = await this.subscriptionPlans
      .findByIdAndUpdate(
        id,
        {
          $set: {
            ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
            ...(dto.price !== undefined ? { price: dto.price } : {}),
            ...(dto.duration !== undefined ? { duration: dto.duration } : {}),
            ...(dto.interval !== undefined ? { interval: dto.interval } : {}),
          },
        },
        { new: true },
      )
      .select('name price interval duration');

    if (!plan) {
      throw new NotFoundException('Subscription plan not found');
    }

    return plan;
  }

  async deletePlan(id: string) {
    if (!Types.ObjectId.isValid(id)) {
      throw new BadRequestException('Invalid subscription plan id');
    }

    const plan = await this.subscriptionPlans.findById(id);
    if (!plan) {
      throw new NotFoundException('Subscription plan not found');
    }

    const inUse = await this.subscriptions.exists({ plan: plan._id });
    if (inUse) {
      throw new BadRequestException(
        'This subscription plan cannot be deleted because it is already in use',
      );
    }

    await this.subscriptionPlans.findByIdAndDelete(id);
    return { id };
  }

  async getStatus(user: AuthUser) {
    return this.subscriptions
      .findOne({ userId: user.id })
      .sort({ startDate: -1 })
      .populate('plan', 'name price interval duration')
      .select('plan status startDate endDate');
  }

  async expireOverdueSubscriptions() {
    const startedAt = Date.now();
    const now = new Date();

    const result = await this.subscriptions.updateMany(
      {
        status: SubscriptionStatus.ACTIVE,
        endDate: { $lte: now },
      },
      {
        $set: { status: SubscriptionStatus.EXPIRED },
      },
    );

    return {
      matchedCount: result.matchedCount,
      expiredCount: result.modifiedCount,
      durationMs: Date.now() - startedAt,
      expiredAt: now,
    };
  }

  async subscribe({ user, dto }: { user: AuthUser; dto: SubscribePlanDTO }) {
    const existingSubscription = await this.subscriptions.findOne({
      userId: user.id,
      status: SubscriptionStatus.ACTIVE,
    });

    if (existingSubscription) {
      throw new BadRequestException('User already has a subscription');
    }

    const plan = await this.subscriptionPlans.findById(dto.plan);
    if (!plan) {
      throw new BadRequestException('Invalid subscription plan');
    }

    const transaction = await this.transactions.findOne({
      transactionReference: dto.transactionReference,
      userId: user.id,
      status: TransactionStatus.Successful,
    });
    if (!transaction) {
      throw new BadRequestException('Invalid transaction reference');
    }

    // Get end date based on plan interval and duration
    const endDate = new Date();
    if (plan.interval === 'monthly') {
      endDate.setMonth(endDate.getMonth() + plan.duration);
    } else {
      endDate.setFullYear(endDate.getFullYear());
    }

    console.log(
      'Creating new subscription for user:',
      user.id,
      'with plan:',
      plan._id,
    );

    await this.subscriptions.create({
      userId: user.id,
      plan: dto.plan,
      status: SubscriptionStatus.ACTIVE,
      startDate: new Date(),
      endDate,
    });
  }
}
