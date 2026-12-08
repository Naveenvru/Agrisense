import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Response } from 'express';
import type { Connection } from 'mongoose';
import type { DataSource } from 'typeorm';

type DependencyState = 'up' | 'down';

@Controller('health')
export class HealthController {
  constructor(
    @InjectDataSource() private readonly postgres: DataSource,
    @InjectConnection() private readonly mongo: Connection,
  ) {}

  @Get()
  async readiness(@Res({ passthrough: true }) response: Response) {
    const [postgres, mongodb] = await Promise.all([
      this.checkPostgres(),
      this.checkMongo(),
    ]);
    const ready = postgres === 'up' && mongodb === 'up';

    response.status(ready ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return {
      status: ready ? 'ready' : 'degraded',
      checks: { postgres, mongodb },
      checkedAt: new Date().toISOString(),
    };
  }

  private async checkPostgres(): Promise<DependencyState> {
    try {
      await this.postgres.query('SELECT 1');
      return 'up';
    } catch {
      return 'down';
    }
  }

  private async checkMongo(): Promise<DependencyState> {
    try {
      if (this.mongo.readyState !== 1 || !this.mongo.db) return 'down';
      await this.mongo.db.admin().ping();
      return 'up';
    } catch {
      return 'down';
    }
  }
}
