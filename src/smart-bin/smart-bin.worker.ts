import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { ConfigAttributes } from '@src/config';
import { SmartBinService } from './smart-bin.service';

@Injectable()
export class SmartBinWorker implements OnApplicationBootstrap {
  static readonly JOB_NAME = 'smart-bin-payment-sync';

  private readonly logger = new Logger(SmartBinWorker.name);
  private inFlight = false;

  constructor(
    private readonly smartBinService: SmartBinService,
    private readonly config: ConfigService<ConfigAttributes>,
  ) {}

  onApplicationBootstrap() {
    void this.syncPendingApplicationPayments();
  }

  @Cron(CronExpression.EVERY_MINUTE, {
    name: SmartBinWorker.JOB_NAME,
    timeZone: 'Africa/Lagos',
  })
  async syncPendingApplicationPayments() {
    if (!this.isEnabled()) {
      return;
    }

    if (this.inFlight) {
      this.logger.warn(
        'Smart Bin payment sync job skipped because a run is already in progress',
      );
      return;
    }

    this.inFlight = true;

    try {
      const result =
        await this.smartBinService.reconcilePendingApplicationPayments();

      this.logger.log(
        `Smart Bin payment sync job completed: paid=${result.paidCount} synced=${result.syncedCount} matched=${result.matchedCount} durationMs=${result.durationMs}`,
      );
    } catch (error) {
      this.logger.error(
        'Smart Bin payment sync job failed',
        error instanceof Error ? error.stack : String(error),
      );
    } finally {
      this.inFlight = false;
    }
  }

  private isEnabled() {
    return (
      this.config.get('smartBinPaymentSync.enabled', { infer: true }) !== false
    );
  }
}
