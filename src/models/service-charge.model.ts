import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes } from 'mongoose';

export enum ServiceChargeKey {
  SmartBin = 'smartBin',
  WasteBill = 'wasteBill',
  WastePickup = 'wastePickup',
}

export const DEFAULT_SERVICE_CHARGES: Record<
  ServiceChargeKey,
  { key: ServiceChargeKey; label: string; amount: number }
> = {
  [ServiceChargeKey.SmartBin]: {
    key: ServiceChargeKey.SmartBin,
    label: 'Smart Bin Application',
    amount: 100000,
  },
  [ServiceChargeKey.WasteBill]: {
    key: ServiceChargeKey.WasteBill,
    label: 'Waste Bill',
    amount: 100000,
  },
  [ServiceChargeKey.WastePickup]: {
    key: ServiceChargeKey.WastePickup,
    label: 'Waste Pickup',
    amount: 100000,
  },
};

export interface ServiceChargeAttributes {
  key: ServiceChargeKey;
  label: string;
  amount: number;
  updatedBy?: string;
}

@Schema({
  collection: 'service_charges',
  timestamps: true,
  versionKey: false,
})
export class ServiceCharge implements ServiceChargeAttributes {
  @Prop({
    type: SchemaTypes.String,
    required: true,
    unique: true,
    enum: Object.values(ServiceChargeKey),
  })
  key: ServiceChargeKey;

  @Prop({
    type: SchemaTypes.String,
    required: true,
  })
  label: string;

  @Prop({
    type: SchemaTypes.Number,
    required: true,
    min: 1,
  })
  amount: number;

  @Prop({
    type: SchemaTypes.String,
    required: false,
  })
  updatedBy?: string;
}

export type ServiceChargeDocument = ServiceCharge & Document;
export const ServiceChargeSchema = SchemaFactory.createForClass(ServiceCharge);
