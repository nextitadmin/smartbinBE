import {
  CanActivate,
  ExecutionContext,
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Cache, CACHE_MANAGER } from '@nestjs/cache-manager';
import { IS_PUBLIC_KEY } from './public.guard';
import {
  AgentUser,
  AuthUser,
  CorporateUser,
  FacilityManagerUser,
  ResidentUser,
} from '@common/types';
import { UserRole } from '@models/types';
import { AdministratorRole } from '@models/administrator.model';
import { ResidentService } from '@src/resident/resident.service';
import { AgentService } from '@src/agent/agent.service';
import { CorporateService } from '@src/corporate/corporate.service';
import { FacilityManagerService } from '@src/facility-manager/facility-manager.service';
import { JwtService } from '@nestjs/jwt';
import { PASSWORD_RESET_PURPOSE } from '@common/security';

export const APP_USER_KEY = 'appUser';

@Injectable()
export class AuthGuard implements CanActivate {
  private logger = new Logger(AuthGuard.name);
  private AUTHENTICATION_ERROR_MESSAGE = 'Invalid authentication token';

  constructor(
    @Inject(CACHE_MANAGER) private cacheService: Cache,
    private readonly reflector: Reflector,
    private readonly residentService: ResidentService,
    private readonly agentService: AgentService,
    private readonly corporateService: CorporateService,
    private readonly facilityManagerService: FacilityManagerService,
    private readonly jwtService: JwtService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req: Request & { user?: AuthUser } = ctx.switchToHttp().getRequest();

    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const request = ctx.switchToHttp().getRequest();
    const [_, token] = request.headers?.authorization?.split(' ') ?? [];

    if (!token) {
      this.logger.warn('No token provided in request');
      throw new UnauthorizedException(this.AUTHENTICATION_ERROR_MESSAGE);
    }

    let payload: {
      id?: string;
      role?: string;
      email?: string;
      purpose?: string;
    };
    try {
      payload = this.jwtService.verify(token);
    } catch {
      this.logger.warn('Invalid token provided');
      throw new UnauthorizedException(this.AUTHENTICATION_ERROR_MESSAGE);
    }

    if (!payload?.id || payload.purpose === PASSWORD_RESET_PURPOSE) {
      throw new UnauthorizedException(this.AUTHENTICATION_ERROR_MESSAGE);
    }

    const isBlacklisted = await this.cacheService.get(`blacklist:${token}`);
    if (isBlacklisted)
      throw new UnauthorizedException(this.AUTHENTICATION_ERROR_MESSAGE);

    const requiresAppUser = this.reflector.getAllAndOverride<boolean>(
      APP_USER_KEY,
      [ctx.getHandler(), ctx.getClass()],
    );

    const strategies = [
      {
        role: UserRole.Corporate,
        service: this.corporateService,
        method: this.corporateService.getCorporateDetailsByToken.name,
      },
      {
        role: UserRole.Resident,
        service: this.residentService,
        method: this.residentService.getResidentDetailsByToken.name,
      },
      {
        role: UserRole.Agent,
        service: this.agentService,
        method: this.agentService.getAgentDetailsByToken.name,
      },
      {
        role: UserRole.Facility,
        service: this.facilityManagerService,
        method:
          this.facilityManagerService.getFacilityManagerDetailsByToken.name,
      },
    ];

    const strategy = strategies.find((strat) => strat.role === payload.role);
    if (strategy) {
      const user = await strategy.service[strategy.method](token).catch(
        () => null,
      );
      if (!user) {
        this.logger.warn(
          `failed to auth: no user found for role ${payload.role}`,
        );
        throw new UnauthorizedException(this.AUTHENTICATION_ERROR_MESSAGE);
      }

      req.user = {
        id: String(payload.id),
        email: user.email,
        role: strategy.role,
        firstName: user?.firstName ?? '',
        lastName: user?.lastName ?? '',
        token,
      } satisfies
        | AuthUser
        | CorporateUser
        | AgentUser
        | FacilityManagerUser
        | ResidentUser;
      return true;
    }

    if (requiresAppUser) {
      throw new UnauthorizedException(this.AUTHENTICATION_ERROR_MESSAGE);
    }

    const staffRoles = new Set<string>(Object.values(AdministratorRole));
    if (staffRoles.has(payload.role) || !payload.role) {
      return true;
    }

    this.logger.warn(`No strategy found for role ${payload.role} in request`);
    throw new UnauthorizedException(this.AUTHENTICATION_ERROR_MESSAGE);
  }
}
