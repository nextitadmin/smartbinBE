import { UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';

export const PASSWORD_RESET_PURPOSE = 'password-reset';
export const PSP_RESET_ROLE = 'psp';

export const CredentialThrottle = () =>
  Throttle({ default: { limit: 5, ttl: 60_000 } });

export function bearerToken(authorization?: string): string {
  const [scheme, token] = authorization?.split(' ') ?? [];
  if (scheme !== 'Bearer' || !token) {
    throw new UnauthorizedException('Invalid or expired reset token');
  }
  return token;
}

export function signPasswordResetToken(
  jwtService: JwtService,
  payload: { id: unknown; role: string },
): string {
  return jwtService.sign(
    {
      id: String(payload.id),
      role: payload.role,
      purpose: PASSWORD_RESET_PURPOSE,
    },
    { expiresIn: '15m' },
  );
}

export function readPasswordResetPayload(
  jwtService: JwtService,
  authorization: string | undefined,
): { id: string; role: string } {
  let payload: { id?: string; role?: string; purpose?: string };
  try {
    payload = jwtService.verify(bearerToken(authorization));
  } catch {
    throw new UnauthorizedException('Invalid or expired reset token');
  }

  if (
    payload?.purpose !== PASSWORD_RESET_PURPOSE ||
    !payload.id ||
    !payload.role
  ) {
    throw new UnauthorizedException('Invalid or expired reset token');
  }

  return { id: String(payload.id), role: String(payload.role) };
}

export function assertSessionPayload<
  T extends { id?: string; role?: string; purpose?: string; exp?: number },
>(payload: T | null | undefined, role?: string): T & { id: string } {
  if (!payload?.id || payload.purpose === PASSWORD_RESET_PURPOSE) {
    throw new UnauthorizedException('Invalid authentication token');
  }
  if (role && payload.role !== role) {
    throw new UnauthorizedException('Invalid authentication token');
  }
  return payload as T & { id: string };
}

export function assertResetRole(
  payload: { role: string },
  role: string,
): void {
  if (payload.role !== role) {
    throw new UnauthorizedException('Invalid or expired reset token');
  }
}

export function secretsMatch(provided: string, expected: string): boolean {
  const providedBuf = Buffer.from(provided);
  const expectedBuf = Buffer.from(expected);
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}
