import {
  Controller,
  Post,
  Body,
  Get,
  UseGuards,
  Req,
  HttpCode,
  HttpStatus,
  Res,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { ApiTags, ApiBearerAuth, ApiOperation } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { UsersService } from '../users/users.service';
import type { Response } from 'express';
import { GoogleLinkGuard } from './guards/google-link.guard';
import { SettingsService } from '../settings/settings.service';
import { AuthRateLimitGuard } from './guards/auth-rate-limit.guard';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private usersService: UsersService,
    private settingsService: SettingsService,
  ) {}

  @ApiOperation({ summary: 'Register a new user' })
  @UseGuards(AuthRateLimitGuard)
  @Post('register')
  async register(@Body() registerDto: RegisterDto) {
    return this.authService.register(registerDto);
  }

  @ApiOperation({ summary: 'Login user and get JWT' })
  @UseGuards(AuthRateLimitGuard)
  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(@Body() loginDto: LoginDto) {
    return this.authService.login(loginDto);
  }

  @ApiOperation({ summary: 'Initiate Google OAuth' })
  @UseGuards(AuthRateLimitGuard)
  @Get('google')
  @UseGuards(AuthGuard('google'))
  async googleAuth() {
    // Guards handle redirection to Google
  }

  @ApiOperation({ summary: 'Google OAuth callback' })
  @Get('google/callback')
  @UseGuards(AuthGuard('google'))
  async googleAuthRedirect(@Req() req: any, @Res() res: Response) {
    const oauthUser = req.user;
    const state = req.query?.state;
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (state) {
      await this.settingsService.completeGoogleLink(String(state), oauthUser.googleId);
      res.redirect(`${frontendUrl}/settings?google=connected`);
      return;
    }
    const name = oauthUser.displayName || `${oauthUser.firstName || ''} ${oauthUser.lastName || ''}`.trim();
    const user = await this.authService.validateOAuthUser(
      oauthUser.email,
      name,
      oauthUser.googleId,
    );
    const code = this.authService.createOAuthExchangeCode(user);
    // Only a short-lived, single-use opaque code crosses the browser redirect.
    res.redirect(`${frontendUrl}/oauth-callback?code=${encodeURIComponent(code)}`);
  }

  @ApiOperation({ summary: 'Begin Google linking using a short-lived account settings ticket' })
  @Get('google/link')
  @UseGuards(GoogleLinkGuard)
  async googleLink() {}

  @ApiOperation({ summary: 'Exchange a short-lived Google sign-in code for an application session' })
  @UseGuards(AuthRateLimitGuard)
  @Post('google/exchange')
  @HttpCode(HttpStatus.OK)
  async exchangeGoogleCode(@Body('code') code: string) {
    if (typeof code !== 'string' || code.length < 40 || code.length > 128) {
      throw new BadRequestException('A valid Google sign-in code is required.');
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
