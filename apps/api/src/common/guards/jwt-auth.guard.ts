import {
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { Request } from 'express';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { getRequiredJwtSecret } from '../config/secrets';
import { ACCESS_COOKIE, CSRF_HEADER, readCookie } from '../http/auth-cookies';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export interface AuthenticatedUser {
  id: string;
  email: string;
  tenantId: string;
  role: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtService: JwtService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    const headerToken = this.extractTokenFromHeader(request);
    const cookieToken = headerToken ? undefined : readCookie(request, ACCESS_COOKIE);
    const token = headerToken || cookieToken;

    if (!token) {
      throw new UnauthorizedException('Missing authentication token');
    }

    // CSRF: a cookie is sent automatically by the browser, so a state-changing
    // request authenticated only by cookie must also carry a custom header,
    // which a cross-site page cannot add.
    if (cookieToken && !SAFE_METHODS.has(request.method.toUpperCase()) && !request.headers[CSRF_HEADER]) {
      throw new ForbiddenException('Missing CSRF header');
    }

    try {
      const payload = await this.jwtService.verifyAsync(token, {
        secret: getRequiredJwtSecret(),
      });
      const reqPath = request.path || request.originalUrl || '';
      const isSuperAdminRoute = reqPath.startsWith('/v1/super-admin');
      if (isSuperAdminRoute && payload.scope !== 'SUPER_ADMIN') {
        throw new ForbiddenException('Super Admin operator credentials required');
      }
      if (!isSuperAdminRoute && payload.scope === 'SUPER_ADMIN') {
        throw new ForbiddenException('Super Admin credentials are restricted to /v1/super-admin endpoints');
      }
      request['user'] = {
        id: payload.sub,
        email: payload.email,
        tenantId: payload.tenantId ?? null,
        role: payload.role,
        scope: payload.scope,
      };
      return true;
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      throw new UnauthorizedException('Invalid or expired authentication token');
    }
  }

  private extractTokenFromHeader(request: Request): string | undefined {
    const [type, token] = request.headers.authorization?.split(' ') ?? [];
    return type === 'Bearer' ? token : undefined;
  }
}
