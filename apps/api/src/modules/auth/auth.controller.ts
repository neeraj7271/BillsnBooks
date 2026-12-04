import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
  Request,
  Req,
  Res,
  HttpCode,
  HttpStatus,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request as ExpressRequest, Response } from 'express';
import { AuthService, AuthTokens } from './auth.service';
import { RegisterDto, LoginDto, RefreshTokenDto } from './dto/auth.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { Public } from '../../common/decorators/public.decorator';
import { JwtService } from '@nestjs/jwt';
import { getRequiredJwtRefreshSecret, getRequiredJwtSecret } from '../../common/config/secrets';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  clearAuthCookies,
  readCookie,
  setAuthCookies,
  wantsCookieMode,
} from '../../common/http/auth-cookies';

@Controller('v1/auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly jwtService: JwtService,
  ) {}

  /**
   * Browser (cookie mode): tokens go into httpOnly cookies and are left out of
   * the JSON body, so page scripts never see them. Other clients get the tokens
   * in the body as before.
   */
  private deliver<T extends { tokens: AuthTokens }>(req: ExpressRequest, res: Response, result: T) {
    if (!wantsCookieMode(req)) return result;
    setAuthCookies(res, result.tokens);
    const { tokens: _omit, ...rest } = result;
    return rest;
  }

  @Public()
  @Post('register')
  async register(@Body() dto: RegisterDto, @Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.register(dto);
    return { success: true, data: this.deliver(req, res, result) };
  }

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() dto: LoginDto, @Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    const result = await this.authService.login(dto);
    return { success: true, data: this.deliver(req, res, result) };
  }

  @Public()
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  async refresh(@Body() dto: RefreshTokenDto, @Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    // A token in the body means a non-browser client: answer in the body.
    if (dto.refreshToken) {
      const tokens = await this.authService.refreshFromToken(dto.refreshToken);
      return { success: true, data: { tokens } };
    }
    // Otherwise it is a browser session: read and rotate the cookie, and never
    // put tokens in the body (a script could call this endpoint and read them).
    const cookieToken = readCookie(req, REFRESH_COOKIE);
    if (!cookieToken) {
      throw new UnauthorizedException('Refresh token is required');
    }
    try {
      const tokens = await this.authService.refreshFromToken(cookieToken);
      setAuthCookies(res, tokens);
      return { success: true, data: { refreshed: true } };
    } catch (err) {
      clearAuthCookies(res);
      throw err;
    }
  }

  @Public()
  @Get('invite-info')
  async getInviteInfo(@Request() req: any) {
    const token = String(req.query?.token || '');
    const info = await this.authService.getInviteInfo(token);
    return { success: true, data: info };
  }

  @Public()
  @Post('accept-invite')
  async acceptInvite(
    @Body() body: { token: string; firstName: string; lastName: string; password: string },
    @Req() req: ExpressRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.acceptInvite(body);
    return { success: true, data: this.deliver(req, res, result) };
  }

  /**
   * Public so a browser whose access token has already expired can still log
   * out: the refresh cookie identifies the user, and the cookies are always
   * cleared.
   */
  @Public()
  @Post('logout')
  @HttpCode(HttpStatus.OK)
  async logout(@Req() req: ExpressRequest, @Res({ passthrough: true }) res: Response) {
    clearAuthCookies(res);
    const userId = await this.resolveUserForLogout(req);
    if (userId) {
      await this.authService.logout(userId);
    }
    return { success: true, data: { loggedOut: true } };
  }

  private async resolveUserForLogout(req: ExpressRequest): Promise<string | null> {
    const [type, bearer] = req.headers.authorization?.split(' ') ?? [];
    const candidates: Array<[string | undefined, string]> = [
      [type === 'Bearer' ? bearer : undefined, getRequiredJwtSecret()],
      [readCookie(req, ACCESS_COOKIE), getRequiredJwtSecret()],
      [readCookie(req, REFRESH_COOKIE), getRequiredJwtRefreshSecret()],
    ];
    for (const [token, secret] of candidates) {
      if (!token) continue;
      try {
        const payload = await this.jwtService.verifyAsync<{ sub: string }>(token, { secret });
        if (payload?.sub) return payload.sub;
      } catch {
        // try the next credential
      }
    }
    return null;
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  getProfile(@Request() req: any) {
    return {
      success: true,
      data: req.user,
    };
  }
}
