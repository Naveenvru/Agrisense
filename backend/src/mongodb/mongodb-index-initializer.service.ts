import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, Model } from 'mongoose';

interface MongoIndexLogger {
  log(message: string): void;
  warn(message: string): void;
}

interface MongoIndexModel {
  collection: { collectionName: string };
  createIndexes(): Promise<unknown>;
}

export interface MongoIndexInitializationResult {
  initialized: string[];
  preservedConflicts: string[];
}

export async function initializeMongoIndexes(
  models: MongoIndexModel[],
  logger: MongoIndexLogger,
): Promise<MongoIndexInitializationResult> {
  const initialized: string[] = [];
  const preservedConflicts: string[] = [];
  const orderedModels = [...models].sort((left, right) =>
    left.collection.collectionName.localeCompare(right.collection.collectionName),
  );

  for (const model of orderedModels) {
    const collectionName = model.collection.collectionName;
    try {
      await model.createIndexes();
      initialized.push(collectionName);
      logger.log(`MongoDB indexes ready for ${collectionName}.`);
    } catch (error) {
      const code = getMongoErrorCode(error);
      if (code === 85 || code === 86) {
        preservedConflicts.push(collectionName);
        logger.warn(
          `MongoDB kept existing indexes for ${collectionName}; an existing index has different options from the application schema (MongoDB ${code}). Inspect the index before planning a non-destructive migration.`,
        );
        continue;
      }
      logger.warn(`MongoDB index initialization failed for ${collectionName} (MongoDB ${code ?? 'unknown'}).`);
      throw new Error(
        `MongoDB could not create the declared indexes for ${collectionName}. Check database connectivity and existing unique-key data; no index was dropped.`,
      );
    }
  }

  return { initialized, preservedConflicts };
}

@Injectable()
export class MongoIndexInitializerService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MongoIndexInitializerService.name);

  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onApplicationBootstrap(): Promise<void> {
    const models = this.connection.modelNames().map((name) => this.connection.model(name) as Model<unknown>);
    await initializeMongoIndexes(models, this.logger);
  }
}

function getMongoErrorCode(error: unknown): number | undefined {
  if (!error || typeof error !== 'object' || !('code' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'number' ? code : undefined;
}
