import * as Joi from 'joi';

import { ConfigModuleOptions } from '@nestjs/config';
import { ApplicationEnvironment } from '@common/constants';

export interface ConfigAttributes {
  port: number;
  applicationEnvironment: ApplicationEnvironment;
  logging: {
    level: string;
    disableRequestLogging: boolean;
  };
  SESSION_SECRET: string;

  database: {
    uri: string;
    pool?: {
      min: number;
      max: number;
    };
  };
  jwt: {
    secret: string;
    expiry: string;
  };
  mail: {
    smtp_host: string;
    smtp_port: string;
    smtp_user: string;
    smtp_password: string;
  };

  kyc: {
    baseUrl: string;
    apiKey: string;
  };

  frontendUrl: string;
  adminFrontendUrl: string;
  cloudinary: {
    cloudName: string;
    apiKey: string;
    apiSecret: string;
  };
  paymentProviderKey: string;
  PAY4IT: {
    publicKey: string;
    secretKey: string;
  };
  mda: {
    baseUrl: string;
    apiKey?: string;
    agencyCode: string;
    revenueCode: string;
    revenueCodes: {
      wasteDisposal?: string;
      subscription?: string;
      smartBin?: string;
      walletTopUp?: string;
    };
    pay4it: {
      mdaKey: string;
    };
  };
  CACHE_URL?: string;
  subscriptionExpiry: {
    enabled: boolean;
  };
}

const config = (): ConfigAttributes => ({
  port: +process.env.PORT,
  applicationEnvironment:
    (process.env.APPLICATION_ENV as ApplicationEnvironment) ||
    ApplicationEnvironment.Development,
  logging: {
    level: process.env.LOG_LEVEL,
    disableRequestLogging: Boolean(+process.env.DISABLE_REQUEST_LOGGING),
  },
  database: {
    uri: process.env.DB_URI,
    pool: {
      min: +process.env.DATABASE_POOL_MIN,
      max: +process.env.DATABASE_POOL_MAX,
    },
  },
  SESSION_SECRET: process.env.SESSION_SECRET,
  jwt: {
    secret: process.env.JWT_SECRET,
    expiry: process.env.JWT_EXPIRY,
  },
  mail: {
    smtp_host: process.env.MAIL_SMTP_HOST,
    smtp_user: process.env.MAIL_SMTP_USERNAME,
    smtp_password: process.env.MAIL_SMTP_PASSWORD,
    smtp_port: process.env.MAIL_SMTP_PORT,
  },
  kyc: {
    baseUrl: process.env.KYC_BASE_URL,
    apiKey:
      process.env.APPLICATION_ENV === ApplicationEnvironment.Development
        ? process.env.KYC_TEST_API_KEY || process.env.KYC_API_KEY
        : process.env.KYC_API_KEY || process.env.KYC_LIVE_API_KEY,
  },
  frontendUrl: process.env.FRONTEND_URL,
  adminFrontendUrl: process.env.ADMIN_FRONTEND_URL,
  cloudinary: {
    apiKey: process.env.CLOUDINARY_API_KEY,
    apiSecret: process.env.CLOUDINARY_API_SECRET,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
  },
  paymentProviderKey: process.env.PAYMENT_PROVIDER_KEY,
  PAY4IT: {
    publicKey: process.env.PAY4IT_PUBLIC_KEY,
    secretKey: process.env.PAY4IT_SECRET_KEY,
  },
  mda: {
    baseUrl:
      process.env.TRUSTPOINTLY_REVPAY_BASE_URL ||
      'https://trustpointly-internal-staging.azurewebsites.net',
    apiKey: process.env.TRUSTPOINTLY_REVPAY_API_KEY,
    agencyCode: process.env.MDA_AGENCY_CODE || 'AGENCY_CODE',
    revenueCode: process.env.MDA_REVENUE_CODE || 'REVENUE_CODE',
    revenueCodes: {
      wasteDisposal: process.env.MDA_REVENUE_CODE_WASTE_DISPOSAL,
      subscription: process.env.MDA_REVENUE_CODE_SUBSCRIPTION,
      smartBin: process.env.MDA_REVENUE_CODE_SMART_BIN,
      walletTopUp: process.env.MDA_REVENUE_CODE_WALLET_TOP_UP,
    },
    pay4it: {
      mdaKey: process.env.PAY4IT_MDA_KEY,
    },
  },
  CACHE_URL: process.env.CACHE_URL,
  subscriptionExpiry: {
    enabled: process.env.SUBSCRIPTION_EXPIRY_ENABLED !== 'false',
  },
});

const schema = Joi.object<Record<string, string>>({
  PORT: Joi.string().default('4001'),
  APPLICATION_ENV: Joi.string().default(ApplicationEnvironment.Development),
  LOG_LEVEL: Joi.string().default('info'),
  DISABLE_REQUEST_LOGGING: Joi.string().allow('0', '1').default('0'),

  DB_URI: Joi.string().required(),
  DB_NAME: Joi.string().default('smartbin_dev'),

  JWT_SECRET: Joi.string().default('N8kNKyW36E9cv1EOLlTjsgDwR9uX'),
  JWT_EXPIRY: Joi.string().default('48h'),

  ENCRYPTION_KEY: Joi.string().default(
    'hpuVxHk-vJfr8Nlk8hY2Y6S6Zz0NDiCeoujmZ55u8_nmV6EMyP7x8YNv5-jycyOs',
  ),

  CLOUDINARY_CLOUD_NAME: Joi.string().required(),
  CLOUDINARY_API_KEY: Joi.string().required(),
  CLOUDINARY_API_SECRET: Joi.string().required(),

  MAIL_SMTP_PASSWORD: Joi.string().required(),
  MAIL_SMTP_USERNAME: Joi.string().required(),
  MAIL_SMTP_HOST: Joi.string().required(),
  MAIL_SMTP_PORT: Joi.string().required(),

  KYC_BASE_URL: Joi.string().uri().default('https://kyc.staging.mymasara.com'),
  KYC_API_KEY: Joi.string().default('1234567890'),

  FRONTEND_URL: Joi.string().required(),
  ADMIN_FRONTEND_URL: Joi.string().default(
    'https://smartbin-admin-fe.next-itservices.com',
  ),

  CACHE_URL: Joi.string()
    .uri({ scheme: ['redis', 'rediss'] })
    .optional(),

  SUBSCRIPTION_EXPIRY_ENABLED: Joi.string()
    .valid('true', 'false')
    .default('true'),
});

export const configModuleOpts: ConfigModuleOptions = {
  cache: true,
  isGlobal: true,
  load: [config],
  validationSchema: schema,
};
