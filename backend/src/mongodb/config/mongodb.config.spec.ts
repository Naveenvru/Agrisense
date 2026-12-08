import { getMongoConfiguration } from './mongodb.config';

describe('MongoDB configuration', () => {
  it('provides explicit defaults and timeout values', () => {
    expect(getMongoConfiguration({} as NodeJS.ProcessEnv)).toEqual({
      uri: 'mongodb://127.0.0.1:27017/agrisense_mongo?directConnection=true',
      database: 'agrisense_mongo',
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 10000,
      socketTimeoutMS: 45000,
    });
  });

  it('rejects malformed Mongo URIs and timeout values without echoing credentials', () => {
    expect(() =>
      getMongoConfiguration({ MONGODB_URI: 'http://user:secret@localhost/db' } as NodeJS.ProcessEnv),
    ).toThrow(/MONGODB_URI/);
    expect(() =>
      getMongoConfiguration({ MONGODB_URI: 'http://user:secret@localhost/db' } as NodeJS.ProcessEnv),
    ).not.toThrow('secret');
    expect(() => getMongoConfiguration({ MONGODB_SOCKET_TIMEOUT_MS: '0' } as NodeJS.ProcessEnv)).toThrow(
      /socketTimeoutMS/,
    );
  });
});
