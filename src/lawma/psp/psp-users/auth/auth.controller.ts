import { Body, Controller, Headers, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PspAuthService } from './auth.service';
import {
  PspForgotPasswordDto,
  PspLoginDto,
  PspResetPasswordDto,
  PspVerifyResetCodeDto,
  VerifyPspLogin,
} from '../../dto/psp.dto';
import { SuccessResponse } from '@common/http';
import {
  AuthenticatedPspUser,
  PspUserAuth,
} from '@common/decorators/auth.decorator';
import { PspUser } from '@common/types';
import { Request as UserRequest } from 'express';
import { Public } from '@common/guards/public.guard';
import { CredentialThrottle } from '@common/security';

@ApiTags('PSPs Authentication')
@Controller({
  path: 'psps/auth',
  version: '1',
})
export class PspAuthController {
  constructor(private readonly pspAuthService: PspAuthService) {}

  @Public()
  @CredentialThrottle()
  @Post('login')
  async login(@Body() body: PspLoginDto) {
    await this.pspAuthService.login(body);
    return new SuccessResponse('Verification code sent to your email', null);
  }

  @Public()
  @CredentialThrottle()
  @Post('verify-login')
  async verifyLogin(@Body() body: VerifyPspLogin, @Req() req: UserRequest) {
    const psp = await this.pspAuthService.verifyLoginCode(body.code, req);
    return new SuccessResponse(psp.message, {
      token: psp.token,
      attributes: psp.data,
    });
  }

  @Public()
  @CredentialThrottle()
  @Post('request-password-reset')
  async requestPasswordReset(@Body() body: PspForgotPasswordDto) {
    const response = await this.pspAuthService.requestPasswordReset(body);
    return new SuccessResponse(response.message, null);
  }

  @Public()
  @CredentialThrottle()
  @Post('verify-password-reset')
  async verifyReset(
    @Body() body: PspVerifyResetCodeDto,
    @Req() req: Request | any,
  ) {
    const response = await this.pspAuthService.verifyPasswordResetCode(body);
    return new SuccessResponse('success', response);
  }

  @Public()
  @CredentialThrottle()
  @Post('reset-password')
  async resetPassword(
    @Headers('authorization') authorization: string,
    @Body() body: PspResetPasswordDto,
  ) {
    const response = await this.pspAuthService.resetPassword(
      authorization,
      body,
    );

    return new SuccessResponse('reset password successful', response);
  }

  @Post('logout')
  @PspUserAuth()
  async logout(@AuthenticatedPspUser() psp: PspUser) {
    const response = await this.pspAuthService.logout(psp.token);
    return new SuccessResponse(response.message, null);
  }
}
