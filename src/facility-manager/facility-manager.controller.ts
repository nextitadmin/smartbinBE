import { Body, Controller, Get, Headers, Post, Put } from '@nestjs/common';
import { FacilityManagerService } from './facility-manager.service';
import { Public } from '@common/guards/public.guard';
import { CredentialThrottle } from '@common/security';
import {
  CreateManagerAccountDto,
  ForgetPasswordManagerAccountDto,
  LoginManagerAccountDto,
  UpdatePasswordDto,
  UpdateFacilityManagerProfileDto,
  UpdatePictureDto,
  VerifyLogin,
} from './dto/facility-manager.dto';
import { SuccessResponse } from '@common/http';
import {
  AuthenticatedFacilityManager,
  FacilityManagerAuth,
} from '@common/decorators/auth.decorator';
import { AuthUser } from '@common/types';
import { ApiTags } from '@nestjs/swagger';

@ApiTags('Facility Managers')
@FacilityManagerAuth()
@Controller({
  path: 'facility-managers',
  version: '1',
})
export class FacilityManagerController {
  constructor(
    private readonly facilityManagerService: FacilityManagerService,
  ) {}

  @Post('account')
  @Public()
  async createFacilityManagerAccount(@Body() body: CreateManagerAccountDto) {
    const response = await this.facilityManagerService.register(body);
    return new SuccessResponse('manager account created', response);
  }

  @Post('login')
  @Public()
  @CredentialThrottle()
  async loginFacilityManagerAccount(@Body() body: LoginManagerAccountDto) {
    const response = await this.facilityManagerService.login(body);
    return new SuccessResponse(
      'A verification code has been sent to your email.',
      null,
    );
  }

  @Post('login/verify')
  @Public()
  @CredentialThrottle()
  async verifyFacilityManagerLogin(@Body() body: VerifyLogin) {
    const response = await this.facilityManagerService.verifyLoginCode(
      body.code,
    );
    return new SuccessResponse('Login successful', response);
  }

  @Post('account/password/request')
  @Public()
  @CredentialThrottle()
  async requestFacilityManagerPasswordReset(
    @Body() body: ForgetPasswordManagerAccountDto,
  ) {
    const response = await this.facilityManagerService.requestPasswordReset(
      body.email,
    );
    return new SuccessResponse(response.message, null);
  }

  @Post('account/password/verify')
  @Public()
  @CredentialThrottle()
  async verifyFacilityManagerPasswordReset(@Body() body: VerifyLogin) {
    const response = await this.facilityManagerService.verifyResetCode(
      body.code,
    );
    return new SuccessResponse('Password reset code verified', response);
  }

  @Public()
  @CredentialThrottle()
  @Post('account/password/complete')
  async completeFacilityManagerPasswordReset(
    @Headers('authorization') authorization: string,
    @Body() body: UpdatePasswordDto,
  ) {
    const response = await this.facilityManagerService.completePasswordReset(
      authorization,
      body,
    );
    return new SuccessResponse(response.message, null);
  }

  @Put('account/profile-picture')
  async updateFacilityManagerAccount(
    @Body() body: UpdatePictureDto,
    @AuthenticatedFacilityManager() facilityManager: AuthUser,
  ) {
    const response = await this.facilityManagerService.updateProfilePicture(
      facilityManager.id,
      body.profilePicture,
    );
    return new SuccessResponse('manager account updated', response);
  }

  @Put('account/profile')
  async updateFacilityManagerProfile(
    @Body() body: UpdateFacilityManagerProfileDto,
    @AuthenticatedFacilityManager() facilityManager: AuthUser,
  ) {
    const response = await this.facilityManagerService.updateProfile(
      facilityManager.id,
      body,
    );
    return new SuccessResponse('Manager profile updated', response);
  }

  @Get('profile')
  async getFacilityManagerAccount(
    @AuthenticatedFacilityManager() facilityManager: AuthUser,
  ) {
    const response = await this.facilityManagerService.getProfile(
      facilityManager.id,
    );
    return new SuccessResponse('Manager account retrieved', response);
  }

  @Post('account/logout')
  async logoutFacilityManagerAccount(
    @AuthenticatedFacilityManager() facilityManager: AuthUser,
  ) {
    const response = await this.facilityManagerService.logout(
      facilityManager.token,
    );
    return new SuccessResponse('Manager account logged out', response);
  }
}
