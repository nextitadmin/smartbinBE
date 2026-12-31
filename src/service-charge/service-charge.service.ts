import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  DEFAULT_SERVICE_CHARGES,
  ServiceCharge,
  ServiceChargeKey,
} from '@models/service-charge.model';
import {
  UpdateServiceChargeDto,
  UpdateServiceChargesDto,
} from './dto/update-service-charge.dto';

@Injectable()
export class ServiceChargeService implements OnModuleInit {
  constructor(
    @InjectModel(ServiceCharge.name)
    private readonly serviceChargeModel: Model<ServiceCharge>,
  ) {}

  async onModuleInit() {
    await this.ensureDefaults();
  }

  async ensureDefaults() {
    await Promise.all(
      Object.values(DEFAULT_SERVICE_CHARGES).map((charge) =>
        this.serviceChargeModel.updateOne(
          { key: charge.key },
          { $setOnInsert: charge },
          { upsert: true },
        ),
      ),
    );
  }

  async getAll() {
    await this.ensureDefaults();
    const charges = await this.serviceChargeModel
      .find()
      .sort({ key: 1 })
      .lean();

    return {
      charges: charges.map((charge) => this.toResponse(charge)),
      amounts: charges.reduce<Record<string, number>>((acc, charge) => {
        acc[charge.key] = charge.amount;
        return acc;
      }, {}),
    };
  }

  async getByKey(key: string) {
    const chargeKey = this.parseKey(key);
    await this.ensureDefaults();
    const charge = await this.serviceChargeModel.findOne({ key: chargeKey }).lean();
    if (!charge) {
      throw new NotFoundException(`Service charge '${chargeKey}' was not found`);
    }
    return this.toResponse(charge);
  }

  async getAmount(key: ServiceChargeKey) {
    const charge = await this.getByKey(key);
    return charge.amount;
  }

  async updateByKey(
    key: string,
    dto: UpdateServiceChargeDto,
    updatedBy?: string,
  ) {
    const chargeKey = this.parseKey(key);
    await this.ensureDefaults();

    const charge = await this.serviceChargeModel
      .findOneAndUpdate(
        { key: chargeKey },
        {
          $set: {
            amount: dto.amount,
            ...(updatedBy ? { updatedBy } : {}),
          },
        },
        { new: true },
      )
      .lean();

    if (!charge) {
      throw new NotFoundException(`Service charge '${chargeKey}' was not found`);
    }

    return this.toResponse(charge);
  }

  async updateMany(dto: UpdateServiceChargesDto, updatedBy?: string) {
    const updates = new Map<ServiceChargeKey, number>();

    if (dto.smartBin !== undefined) {
      updates.set(ServiceChargeKey.SmartBin, dto.smartBin);
    }
    if (dto.wasteBill !== undefined) {
      updates.set(ServiceChargeKey.WasteBill, dto.wasteBill);
    }
    if (dto.wastePickup !== undefined) {
      updates.set(ServiceChargeKey.WastePickup, dto.wastePickup);
    }
    for (const item of dto.charges || []) {
      updates.set(item.key, item.amount);
    }

    if (!updates.size) {
      throw new BadRequestException('Provide at least one service charge amount');
    }

    await Promise.all(
      [...updates.entries()].map(([key, amount]) =>
        this.updateByKey(key, { amount }, updatedBy),
      ),
    );

    return this.getAll();
  }

  private parseKey(key: string) {
    if (!Object.values(ServiceChargeKey).includes(key as ServiceChargeKey)) {
      throw new BadRequestException(
        `Unknown service charge '${key}'. Use smartBin, wasteBill, or wastePickup.`,
      );
    }
    return key as ServiceChargeKey;
  }

  private toResponse(charge: ServiceCharge) {
    return {
      key: charge.key,
      label: charge.label,
      amount: charge.amount,
    };
  }
}
