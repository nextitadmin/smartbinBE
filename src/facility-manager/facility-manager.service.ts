import {
  Injectable,
  BadRequestException,
  NotFoundException,
  UnauthorizedException,
  Inject,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as jwt from 'jsonwebtoken';
import {
  defaultManagerFields,
  FacilityManager,
  FacilityManagerDocument,
} from '@models/users/facility-manager.model';
import { Payer, PayerDocument } from '@models/users/payer.model';
import {
  MailNotificationEvents,
  SendEmailEvent,
} from '@src/notification/dto/event';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  CreateManagerAccountDto,
  LoginManagerAccountDto,
  UpdateFacilityManagerProfileDto,
} from './dto/facility-manager.dto';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { Cache } from 'cache-manager';
import { CacheKeys } from '@src/shared/constants';
import { UserRole } from '@models/types';
import { defaultAgentFields } from '@models/users/agent.model';
import { ConfigAttributes } from '@src/config';
import { ConfigService } from '@nestjs/config';
import { comparePassword, createOneTimeCode } from '@common/utils';
import {
  assertResetRole,
  assertSessionPayload,
  readPasswordResetPayload,
  signPasswordResetToken,
} from '@common/security';
import { JwtService } from '@nestjs/jwt';
import { UserKyc } from '@models/user-kyc.model';
import { error } from 'console';

@Injectable()
export class FacilityManagerService {
  constructor(
    @Inject(CACHE_MANAGER) private cacheService: Cache,
    @InjectModel(FacilityManager.name)
    private facilityModel: Model<FacilityManagerDocument>,
    @InjectModel(Payer.name) private payerModel: Model<PayerDocument>,
    @InjectModel(UserKyc.name) private userKycModel: Model<UserKyc>,
    private readonly configService: ConfigService<ConfigAttributes>,
    private readonly jwtService: JwtService,
    private ee: EventEmitter2,
  ) { }

  async register(dto: CreateManagerAccountDto) {
    const {
      payerId,
      password,
      confirmPassword,
      organizationName,
      phoneNumber,
      lgaId
    } = dto;

    if (password !== confirmPassword)
      throw new BadRequestException('Passwords do not match');

    const existing = await this.facilityModel.findOne({ payerId });
    if (existing)
      throw new BadRequestException('Already registered with this payerId');

    const payer = await this.payerModel.findOne({ payerId });
    if (!payer) throw new NotFoundException('Invalid payerId');
    const lga_id = new Types.ObjectId(lgaId);

    const manager = await this.facilityModel.create({
      payerId,
      organizationName,
      phoneNumber,
      lgaId: lga_id,
      firstName: payer.firstName,
      lastName: payer.lastName,
      email: payer.email,
      password: password,
    });
    if (!manager) {
      console.log(console.error());
      throw new BadRequestException('Failed to create facility manager account');
    }

    await this.userKycModel.create({
      userId: manager._id,
      userType: UserRole.Facility,
      lga: manager.lgaId,
    });

    this.ee.emit(
      MailNotificationEvents.Account.Welcome,
      new SendEmailEvent({
        to: manager.email,
        from: '"LAWMA SMARTBIN" <' + process.env.MAIL_FROM + '>',
        subject: 'Facility Manager Registration Successful',
        context: {
          firstName: payer.firstName,
          // loginCode,
        },
      }),
    );
    // await sendConfirmationMail(manager.email, manager.firstName);

    return {
      message: 'Facility manager registered successfully',
      manager: {
        id: manager._id,
        payerId: manager.payerId,
        fullName: `${manager.firstName} ${manager.lastName}`,
        email: manager.email,
        organizationName: manager.organizationName,
        phoneNumber: manager.phoneNumber,
      },
    };
  }

  async login(dto: LoginManagerAccountDto) {
    const manager = await this.facilityModel.findOne({ email: dto.email });
    if (!manager) throw new NotFoundException('Manager not found');

    const valid = comparePassword(dto.password, manager.password);

    if (!valid) throw new UnauthorizedException('Invalid credentials');

    const code = createOneTimeCode();
    const expires = 600000; // 10mins

    await this.cacheService.set(
      CacheKeys.FacilityManagerLoginCode(String(code)),
      String(manager._id),
      expires,
    );

    this.ee.emit(
      MailNotificationEvents.Account.VerificationOTP,
      new SendEmailEvent({
        to: manager.email,
        from: '"LAWMA SMARTBIN" <' + process.env.MAIL_FROM + '>',
        subject: 'Your Login Verification Code',
        context: {
          firstName: manager.firstName,
          loginCode: code,
        },
      }),
    );
    // await sendLoginCodeEmail(manager.email, manager.firstName, code);

    return {
      message: 'Verification code sent to email',
      email: manager.email,
      id: manager._id,
    };
  }

  async verifyLoginCode(code: string) {
    const managerId = await this.cacheService.get(
      CacheKeys.FacilityManagerLoginCode(code),
    );

    const manager = await this.facilityModel
      .findById(managerId)
      .select(defaultManagerFields);
    if (!manager) {
      throw new BadRequestException('Invalid or expired code');
    }

    const token = jwt.sign(
      {
        id: manager._id,
        payerId: manager.payerId,
        email: manager.email,
        role: UserRole.Facility,
      },
      process.env.JWT_SECRET,
      { expiresIn: '7d' },
    );

    return { token, manager };
  }

  async updateProfilePicture(userId: string, fileUrl: string) {
    const manager = await this.facilityModel.findById(userId);
    if (!manager) throw new NotFoundException('Manager not found');

    manager.profilePicture = fileUrl;
    await manager.save();
    return { message: 'Profile picture updated', profilePicture: fileUrl };
  }

  async updateProfile(
    userId: string,
    updateData: UpdateFacilityManagerProfileDto,
  ) {
    const manager = await this.facilityModel.findById(userId);
    if (!manager) {
      throw new NotFoundException('Manager not found');
    }

    if (updateData.firstName) {
      manager.firstName = updateData.firstName;
    }
    if (updateData.lastName) {
      manager.lastName = updateData.lastName;
    }
    if (updateData.email) {
      manager.email = updateData.email;
    }
    if (updateData.phoneNumber) {
      manager.phoneNumber = updateData.phoneNumber;
    }

    await manager.save();
    return {
      manager: {
        firstName: manager.firstName,
        lastName: manager.lastName,
        email: manager.email,
        phoneNumber: manager.phoneNumber,
      },
    };
  }

  async getProfile(userId: string) {
    const manager = await this.facilityModel
      .findById(userId)
      .select(
        '_id firstName lastName profilePicture email profilePicture payerId phoneNumber nationality gender lawmaCustomerType role',
      );

    const userKyc = await this.userKycModel
      .findOne({ userId: new Types.ObjectId(userId) })
      .lean();
    if (!manager) throw new NotFoundException('Manager not found');

    return {
      _id: manager._id,
      payerId: manager.payerId || null,
      email: manager.email,
      fullName: `${manager.firstName} ${manager.lastName}`,
      phoneNumber: manager.phoneNumber || null,
      profilePicture:
        manager.profilePicture ||
        'https://res.cloudinary.com/demo/image/upload/avatar.png',
      address: userKyc.address || null,
      landmark: userKyc.closestLandmark || null,
      localGovermentArea: userKyc.lga.name || null,
      buildingType: userKyc.buildingType || null,
    };
  }

  async requestPasswordReset(email: string) {
    const resetCode = createOneTimeCode();
    const expiry = 600000;

    const manager = await this.facilityModel.findOne({ email });
    if (manager) {
      await this.cacheService.set(
        CacheKeys.FacilityManagerResetCode(String(resetCode)),
        String(manager._id),
        expiry,
      );
      this.ee.emit(
        MailNotificationEvents.Account.ForgotPassword,
        new SendEmailEvent({
          to: manager.email,
          from: `"LAWMA SMARTBIN" <${process.env.MAIL_FROM}}>`,
          subject: 'Password Reset Request',
          context: {
            firstName: manager.firstName,
            resetCode,
          },
        }),
      );
    }
    return {
      message:
        'If an account with that email exists, a reset code has been sent',
    };
  }

  async verifyResetCode(code: string) {
    const managerId = await this.cacheService.get(
      CacheKeys.FacilityManagerResetCode(code),
    );
    const manager = await this.facilityModel.findById(managerId);
    if (!manager) {
      throw new BadRequestException('Invalid or expired reset code');
    }

    await this.cacheService.del(CacheKeys.FacilityManagerResetCode(code));
    const token = signPasswordResetToken(this.jwtService, {
      id: manager._id,
      role: UserRole.Facility,
    });

    return { token };
  }

  async completePasswordReset(
    authorization: string,
    param: { newPassword: string; confirmPassword: string },
  ) {
    const reset = readPasswordResetPayload(this.jwtService, authorization);
    assertResetRole(reset, UserRole.Facility);
    if (
      param.newPassword !== param.confirmPassword ||
      param.newPassword.length < 6
    )
      throw new BadRequestException('Passwords do not match or are too short');

    const manager = await this.facilityModel.findById(reset.id);
    if (!manager) {
      throw new BadRequestException('Invalid or expired reset token');
    }
    manager.password = param.newPassword;
    await manager.save();

    return { message: 'Password reset successful' };
  }

  public async getFacilityManagerDetailsByToken(token: string) {
    const tokenDetails = assertSessionPayload(
      this.jwtService.verify(token),
      UserRole.Facility,
    );

    return this.getProfile(tokenDetails.id);
  }

  async logout(token: string) {
    const tokenDetails = assertSessionPayload(
      this.jwtService.verify(token),
      UserRole.Facility,
    );

    const ttl = tokenDetails.exp - Math.floor(Date.now() / 1000);

    await this.cacheService.set(`blacklist:${token}`, true, ttl);

    return { message: 'Logged out successfully' };
  }
}
