import { registerAs } from '@nestjs/config';

export interface MongoConfiguration {
  uri: string;
  database: string;
  serverSelectionTimeoutMS: number;
  connectTimeoutMS: number;
  socketTimeoutMS: number;
}

export function getMongoConfiguration(env: NodeJS.ProcessEnv = process.env): MongoConfiguration {
  const uri = (env.MONGODB_URI || 'mongodb://127.0.0.1:27017/agrisense_mongo?directConnection=true').trim();
  const database = (env.MONGODB_DATABASE || 'agrisense_mongo').trim();
  const serverSelectionTimeoutMS = Number(env.MONGODB_SERVER_SELECTION_TIMEOUT_MS || 5000);
  const connectTimeoutMS = Number(env.MONGODB_CONNECT_TIMEOUT_MS || 10000);
  const socketTimeoutMS = Number(env.MONGODB_SOCKET_TIMEOUT_MS || 45000);

  if (!/^mongodb(?:\+srv)?:\/\//i.test(uri)) {
    throw new Error('MONGODB_URI must use the mongodb:// or mongodb+srv:// scheme.');
  }
  if (!database) throw new Error('MONGODB_DATABASE must be a non-empty database name.');
  for (const [name, value] of Object.entries({ serverSelectionTimeoutMS, connectTimeoutMS, socketTimeoutMS })) {
    if (!Number.isInteger(value) || value < 100 || value > 120000) {
      throw new Error(`${name} must be an integer between 100 and 120000.`);
    }
  }

  return { uri, database, serverSelectionTimeoutMS, connectTimeoutMS, socketTimeoutMS };
}

export default registerAs('mongodb', () => getMongoConfiguration());
