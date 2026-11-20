import { ServiceType } from '@models/transaction.model';

export interface RevenueCodeItem {
  agencyCode: string;
  revenueCode: string;
}

export interface RevenueCodeConfig {
  agencyCode?: string;
  revenueCode?: string;
  wasteDisposal?: string;
  subscription?: string;
  smartBin?: string;
  walletTopUp?: string;
}

const PAY4IT_COLLECTION_URL = 'https://usepay4it.com/payment/collection';
const PAY4IT_HARMONIZED_URL = 'https://usepay4it.com/payment/mda-harmonize';

const FAILED_STATUSES = new Set([
  'failed',
  'failure',
  'declined',
  'cancelled',
  'canceled',
  'unsuccessful',
]);

/**
 * Revenue code attached to a bill item.
 * Service-specific codes override the shared code from the integration guide.
 */
export function resolveRevenueCode(
  service: ServiceType,
  config: RevenueCodeConfig,
): RevenueCodeItem {
  const byService: Partial<Record<ServiceType, string | undefined>> = {
    [ServiceType.WasteDisposal]: config.wasteDisposal,
    [ServiceType.Subscription]: config.subscription,
    [ServiceType.SmartBinPurchase]: config.smartBin,
    [ServiceType.WalletTopUp]: config.walletTopUp,
  };

  return {
    agencyCode: config.agencyCode || 'AGENCY_CODE',
    revenueCode: byService[service] || config.revenueCode || 'REVENUE_CODE',
  };
}

/** Stored amounts are kobo. MDA bills are raised in naira. */
export function koboToNaira(amountKobo: number): number {
  return Math.round(amountKobo / 100);
}

export function formatAppliedDate(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

export function buildReturnUrl(frontendUrl: string, reference: string): string {
  try {
    const url = new URL(frontendUrl);
    url.searchParams.set('reference', reference);
    return url.toString();
  } catch {
    const separator = frontendUrl.includes('?') ? '&' : '?';
    return `${frontendUrl}${separator}reference=${encodeURIComponent(reference)}`;
  }
}

export function buildPay4ItUrl(input: {
  billReference: string;
  callbackUrl: string;
  harmonized: boolean;
  mdaKey: string;
}): string {
  const url = new URL(
    input.harmonized ? PAY4IT_HARMONIZED_URL : PAY4IT_COLLECTION_URL,
  );
  url.searchParams.set('mda', input.mdaKey);
  url.searchParams.set('tx_reference', input.billReference);
  url.searchParams.set('callbackUrl', input.callbackUrl);
  return url.toString();
}

export function extractPaymentReference(
  notification: Record<string, any> | null | undefined,
): string | undefined {
  if (!notification) return undefined;

  const item = notification.notificationItems?.[0]?.notificationRequestItem;
  const candidates = [
    item?.data?.reference,
    item?.data?.tx_reference,
    item?.tx_reference,
    item?.billReference,
    notification.tx_reference,
    notification.billReference,
    notification.reference,
    notification.data?.tx_reference,
    notification.data?.billReference,
    notification.data?.reference,
  ];

  const match = candidates.find(
    (value) => typeof value === 'string' && value.trim().length > 0,
  );
  return match?.trim();
}

export function isFailedPaymentStatus(
  notification: Record<string, any> | null | undefined,
): boolean {
  if (!notification) return false;

  const item = notification.notificationItems?.[0]?.notificationRequestItem;
  const raw =
    notification.status ??
    notification.paymentStatus ??
    notification.data?.status ??
    item?.data?.status ??
    item?.status ??
    '';

  return FAILED_STATUSES.has(String(raw).trim().toLowerCase());
}
