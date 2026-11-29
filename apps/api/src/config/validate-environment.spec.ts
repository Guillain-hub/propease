import { validateEnvironment } from './validate-environment.js';

const validEnvironment = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/propease',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('validateEnvironment', () => {
  it('requires a database URL and both token secrets', () => {
    expect(() => validateEnvironment({})).toThrow(
      'Missing required environment variables: DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET',
    );
  });

  it('rejects short token secrets', () => {
    expect(() =>
      validateEnvironment({ ...validEnvironment, JWT_ACCESS_SECRET: 'short' }),
    ).toThrow('JWT_ACCESS_SECRET must be at least 32 characters long');
  });

  it('validates the port and supplies safe development defaults', () => {
    expect(validateEnvironment(validEnvironment)).toMatchObject({
      PORT: 4000,
      NODE_ENV: 'development',
      APP_ORIGINS: 'http://localhost:3000',
      REDIS_URL: 'redis://127.0.0.1:6379',
      AWS_REGION: 'us-east-1',
      S3_REGION: 'us-east-1',
    });
    expect(() =>
      validateEnvironment({ ...validEnvironment, PORT: '70000' }),
    ).toThrow('PORT must be an integer between 1 and 65535');
  });

  it('accepts a private S3-compatible storage endpoint with server-side keys', () => {
    expect(
      validateEnvironment({
        ...validEnvironment,
        S3_ENDPOINT: 'https://project.storage.supabase.co/storage/v1/s3/',
        S3_REGION: 'eu-central-1',
        S3_ACCESS_KEY_ID: 'server-access-key',
        S3_SECRET_ACCESS_KEY: 'server-secret-key',
      }),
    ).toMatchObject({
      S3_ENDPOINT: 'https://project.storage.supabase.co/storage/v1/s3',
      S3_REGION: 'eu-central-1',
      S3_ACCESS_KEY_ID: 'server-access-key',
      S3_SECRET_ACCESS_KEY: 'server-secret-key',
    });
  });

  it('requires both S3-compatible credentials and an HTTPS endpoint in production', () => {
    expect(() =>
      validateEnvironment({
        ...validEnvironment,
        S3_ENDPOINT: 'https://project.storage.supabase.co/storage/v1/s3',
      }),
    ).toThrow('S3_ENDPOINT requires S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY');
    expect(() =>
      validateEnvironment({
        ...validEnvironment,
        NODE_ENV: 'production',
        S3_ENDPOINT: 'http://localhost:9000',
        S3_ACCESS_KEY_ID: 'access-key',
        S3_SECRET_ACCESS_KEY: 'secret-key',
      }),
    ).toThrow('S3_ENDPOINT must be a valid HTTPS URL');
  });

  it('requires all Google OAuth settings together and validates the callback URL', () => {
    expect(() =>
      validateEnvironment({
        ...validEnvironment,
        GOOGLE_CLIENT_ID: 'client-id',
      }),
    ).toThrow(
      'Google sign-in requires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REDIRECT_URI',
    );
    expect(() =>
      validateEnvironment({
        ...validEnvironment,
        GOOGLE_CLIENT_ID: 'client-id',
        GOOGLE_CLIENT_SECRET: 'client-secret',
        GOOGLE_REDIRECT_URI: 'javascript:alert(1)',
      }),
    ).toThrow('GOOGLE_REDIRECT_URI must be a valid HTTP(S) URL');
    expect(
      validateEnvironment({
        ...validEnvironment,
        GOOGLE_CLIENT_ID: 'client-id',
        GOOGLE_CLIENT_SECRET: 'client-secret',
        GOOGLE_REDIRECT_URI:
          'http://localhost:4000/api/v1/auth/google/callback',
      }),
    ).toMatchObject({
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_REDIRECT_URI:
        'http://localhost:4000/api/v1/auth/google/callback',
    });
  });

  it('requires HTTPS for authentication origins and Google callbacks in production', () => {
    expect(() =>
      validateEnvironment({
        ...validEnvironment,
        NODE_ENV: 'production',
        APP_ORIGINS: 'http://app.example.com',
      }),
    ).toThrow('APP_ORIGINS must be exact HTTP(S) origins, using HTTPS in production');
    expect(() =>
      validateEnvironment({
        ...validEnvironment,
        NODE_ENV: 'production',
        APP_ORIGINS: 'https://app.example.com',
        GOOGLE_CLIENT_ID: 'client-id',
        GOOGLE_CLIENT_SECRET: 'client-secret',
        GOOGLE_REDIRECT_URI:
          'http://api.example.com/api/v1/auth/google/callback',
      }),
    ).toThrow('GOOGLE_REDIRECT_URI must use HTTPS in production');
  });
});
