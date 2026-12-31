import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PaymentService } from './payment.service';
import { ApiTags } from '@nestjs/swagger';
import { SuccessResponse } from '@common/http';
import { Public } from '@common/guards/public.guard';
import { Auth, AuthenticatedUser } from '@common/decorators/auth.decorator';
import { AuthUser } from '@common/types';
import { SkipThrottle } from '@nestjs/throttler';
import { TransactionStatus } from '@models/transaction.model';

@ApiTags('Payments')
@Controller({
  path: 'payments',
  version: '1',
})
export class PaymentController {
  constructor(private readonly paymentService: PaymentService) {}

  @Public()
  @SkipThrottle()
  @Post('notification/:paymentProviderKey')
  async handlePaymentNotification(
    @Body() body: Object,
    @Param('paymentProviderKey') paymentProviderKey: string,
  ) {
    console.dir(
      { info: `PAYMENT NOTIFICATION FOR ${paymentProviderKey}`, body },
      { depth: Infinity },
    );
    const response = await this.paymentService.handlePaymentNotification(
      body,
      paymentProviderKey,
    );
    return new SuccessResponse(
      'Payment notification processed successfully',
      response,
    );
  }

  @Auth()
  @Get('verify/:reference')
  async verifyPayment(
    @Param('reference') reference: string,
    @AuthenticatedUser() user: AuthUser,
  ) {
    const response = await this.paymentService.tsq(reference, user.id);
    if (response.status !== TransactionStatus.Successful) {
      throw new UnprocessableEntityException(
        `Payment is ${response.status}`,
      );
    }
    return new SuccessResponse('Payment verified successfully', response);
  }
}
