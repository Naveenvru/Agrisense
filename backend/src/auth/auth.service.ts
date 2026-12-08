import { Injectable, ConflictException, Optional, UnauthorizedException, BadRequestException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { UsersService } from '../users/users.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { User, UserRole } from '../users/user.entity';
import * as bcrypt from 'bcrypt';
import { randomBytes, randomUUID } from 'node:crypto';
import { NotificationsService } from '../notifications/notifications.service';
import { EventBusService } from '../common/events/event-bus.service';

@Injectable()
export class AuthService {
  private readonly oauthExchangeCodes = new Map<
    string,
    { userId: string; expiresAt: number }
  >();

  constructor(
    private usersService: UsersService,
    private jwtService: JwtService,
    private notificationsService: NotificationsService,
    @Optional() private readonly eventBus?: EventBusService,
  ) {}

  private notifyAuthenticated(user: User): void {
    if (!this.eventBus) return;
    void this.eventBus
      .publish({
        type: 'user.authenticated',
        id: randomUUID(),
        source: 'AuthService',
        occurredAt: new Date(),
        version: 1,
        payload: { userId: user.id, role: user.role },
      })
      .catch(() => {});
  }

  async register(registerDto: RegisterDto): Promise<Omit<User, 'passwordHash'>> {
    if (![UserRole.FARMER, UserRole.BUYER].includes(registerDto.role)) {
      throw new BadRequestException(
        'Public registration is limited to farmer and buyer accounts',
      );
    }

    const existingUser = await this.usersService.findOneByEmail(registerDto.email);
    if (existingUser) {
      throw new ConflictException('Email already registered');
    }

    const passwordHash = await bcrypt.hash(registerDto.password, 10);
    
    const user = await this.usersService.create({
      name: registerDto.name,
      email: registerDto.email,
      passwordHash,
      phoneNumber: registerDto.phoneNumber || null,
      role: registerDto.role,
      preferredLanguage: registerDto.preferredLanguage || 'en',
      authProvider: 'local',
      isEmailVerified: false,
      isActive: true,
    });
    await this.notificationsService.getPreferences(user.id);

    const { passwordHash: _, ...result } = user;
    return result;
  }

  async login(loginDto: LoginDto): Promise<{ accessToken: string; user: Omit<User, 'passwordHash'> }> {
    const user = await this.usersService.findOneByEmail(loginDto.email);
    if (!user) {
      throw new UnauthorizedException('No account found with this email. Please sign up first.');
    }

    if (!user.passwordHash) {
      throw new UnauthorizedException('This account was created using Google Sign-In. Please click "Continue with Google".');
    }

    const isPasswordValid = await bcrypt.compare(loginDto.password, user.passwordHash);

    if (!isPasswordValid) {
      throw new UnauthorizedException('Incorrect password. Please try again.');
    }

    if (!user.isActive) {
      throw new UnauthorizedException('User account is deactivated');
    }

    await this.usersService.updateLastLogin(user.id);
    this.notifyAuthenticated(user);

    const payload = { sub: user.id, email: user.email, role: user.role, tokenVersion: user.tokenVersion ?? 0 };
    const { passwordHash: _, ...result } = user;

    return {
      accessToken: this.jwtService.sign(payload),
      user: result,
    };
  }

  async validateOAuthUser(email: string, name: string, googleId?: string): Promise<User> {
    if (!email) {
      throw new UnauthorizedException('Verified Google email is required.');
    }

    let user: User | null = null;

    if (googleId) {
      user = await this.usersService.findOneByGoogleId(googleId);
    }

    if (!user && email) {
      user = await this.usersService.findOneByEmail(email);
      if (user) {
        // Link Google ID to existing user account
        user = await this.usersService.update(user.id, {
          googleId: googleId || user.googleId,
          isEmailVerified: true,
        });
      }
    }

    if (!user) {
      user = await this.usersService.create({
        name: name || email.split('@')[0],
        email,
        passwordHash: null,
        googleId: googleId || null,
        authProvider: 'google',
        isEmailVerified: true,
        role: UserRole.FARMER,
        isActive: true,
      });
      await this.notificationsService.getPreferences(user.id);
    }

    if (!user.isActive) {
      throw new UnauthorizedException('User account is deactivated');
    }

    await this.usersService.updateLastLogin(user.id);
    return user;
  }

  createOAuthExchangeCode(user: User): string {
    const now = Date.now();
    for (const [code, record] of this.oauthExchangeCodes) {
      if (record.expiresAt <= now) this.oauthExchangeCodes.delete(code);
    }

    const code = randomBytes(32).toString('base64url');
    this.oauthExchangeCodes.set(code, { userId: user.id, expiresAt: now + 60_000 });
    return code;
  }

  async exchangeOAuthCode(
    code: string,
  ): Promise<{ accessToken: string; user: Omit<User, 'passwordHash'> }> {
    const trimmed = (code || '').trim();
    const record = this.oauthExchangeCodes.get(trimmed);
    // Delete immediately so each code is strictly single-use
    this.oauthExchangeCodes.delete(trimmed);

    if (!record || record.expiresAt <= Date.now()) {
      throw new UnauthorizedException(
        'Google sign-in code is invalid or expired. Please try again.',
      );
    }

    const user = await this.usersService.findOneById(record.userId);
    if (!user || !user.isActive) {
      throw new UnauthorizedException('User is not active or authorized.');
    }

    const { passwordHash: _passwordHash, ...safeUser } = user;
    this.notifyAuthenticated(user);
    return {
      accessToken: this.generateToken(user).accessToken,
      user: safeUser,
    };
  }

  generateToken(user: User): { accessToken: string } {
    const payload = { sub: user.id, email: user.email, role: user.role, tokenVersion: user.tokenVersion ?? 0 };
    return {
      accessToken: this.jwtService.sign(payload),
    };
  }
}
