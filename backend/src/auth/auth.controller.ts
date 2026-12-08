import {
  Controller,
  Post,
  Body,
  Get,
  Optional,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  Res,
  NotFoundException,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { UsersService } from '../users/users.service';
import type { Response } from 'express';
import { GoogleLinkGuard } from './guards/google-link.guard';
import {
  GoogleLoginGuard,
  verifyAndConsumeOAuthLoginState,
} from './guards/google-login.guard';
import { SettingsService } from '../settings/settings.service';
import { AuthRateLimit, AuthRateLimitGuard } from './guards/auth-rate-limit.guard';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private usersService: UsersService,
    private settingsService: SettingsService,
    @Optional() private readonly configService?: ConfigService,
  ) {}

  @ApiOperation({ summary: 'Register a new farmer or buyer account' })
  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit(10, 60_000)
  @Post('register')
  async register(@Body() registerDto: RegisterDto) {
    return this.authService.register(registerDto);
  }

  @ApiOperation({ summary: 'Login user and get JWT' })
  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit(15, 60_000)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  @ApiOperation({ summary: 'Initiate Google OAuth' })
  @UseGuards(AuthRateLimitGuard, GoogleLoginGuard)
  @AuthRateLimit(15, 60_000)
  @Get('google')
  async googleAuth() {
    // Guards handle redirection to Google
  }

  @ApiOperation({ summary: 'Google OAuth callback' })
  @UseGuards(AuthRateLimitGuard, AuthGuard('google'))
  @AuthRateLimit(20, 60_000)
  @Get('google/callback')
  async googleAuthRedirect(@Req() req: any, @Res() res: Response) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');

    const oauthUser = req.user;
    const state = req.query?.state;
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    if (typeof state === 'string' && /^[a-f0-9]{64}$/i.test(state)) {
      await this.settingsService.completeGoogleLink(state, oauthUser.googleId);
      res.redirect(`${frontendUrl}/settings?google=connected`);
      return;
    }

    if (!verifyAndConsumeOAuthLoginState(state, this.configService)) {
      throw new UnauthorizedException('Invalid or expired Google OAuth state.');
    }
    if (typeof res.clearCookie === 'function') {
      res.clearCookie('agrisense_oauth_state');
    }

    if (!oauthUser?.email || !oauthUser?.emailVerified) {
      throw new UnauthorizedException('Google account email is not verified.');
    }

    const name = oauthUser.displayName || `${oauthUser.firstName || ''} ${oauthUser.lastName || ''}`.trim();
    const user = await this.authService.validateOAuthUser(
      oauthUser.email,
      name,
      oauthUser.googleId,
    );
    const code = this.authService.createOAuthExchangeCode(user);

    // Redirect with a short-lived, single-use exchange code instead of a JWT
    res.redirect(`${frontendUrl}/oauth-callback?code=${encodeURIComponent(code)}`);
  }

  @ApiOperation({ summary: 'Begin Google linking using a short-lived account settings ticket' })
  @Get('google/link')
  @UseGuards(GoogleLinkGuard)
  async googleLink() {}

  @ApiOperation({ summary: 'Exchange single-use Google OAuth code for session JWT' })
  @UseGuards(AuthRateLimitGuard)
  @AuthRateLimit(15, 60_000)
  @Post('google/exchange')
  @HttpCode(HttpStatus.OK)
  async exchangeGoogleCode(@Body('code') code: string) {
    if (!code || typeof code !== 'string') {
      throw new BadRequestException('OAuth exchange code is required.');
    }
    return this.authService.exchangeOAuthCode(code);
  }

  @ApiOperation({ summary: 'Get current user profile (Protected)' })
  @ApiBearerAuth()
  @Get('profile')
  @UseGuards(JwtAuthGuard)
  async getProfile(@Req() req: any) {
    const user = await this.usersService.findOneById(req.user.id);
    if (!user) {
      throw new NotFoundException('User not found');
    }
    const { passwordHash: _, ...result } = user;
    return result;
  }
}
