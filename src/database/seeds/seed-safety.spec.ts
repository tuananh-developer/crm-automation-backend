import { assertSeedSafety } from './seed-safety.js';

describe('assertSeedSafety', () => {
  it('refuses all seeding in production, even when local DB mode is enabled', () => {
    expect(() =>
      assertSeedSafety(false, {
        NODE_ENV: 'production',
        USE_LOCAL_DB: 'true',
        DB_HOST: 'localhost',
      }),
    ).toThrow('Database seeding is disabled in production environments.');
  });

  it('allows local DB mode when DATABASE_URL still contains the Neon URL', () => {
    expect(() =>
      assertSeedSafety(false, {
        NODE_ENV: 'development',
        USE_LOCAL_DB: 'true',
        DATABASE_URL: 'postgres://neondb_owner:secret@example.neon.tech/neondb',
        DB_HOST: 'example.neon.tech',
      }),
    ).not.toThrow();
  });

  it('allows a non-destructive local seed without remote opt-ins', () => {
    expect(() =>
      assertSeedSafety(false, {
        NODE_ENV: 'development',
        USE_LOCAL_DB: 'false',
        DB_HOST: 'localhost',
      }),
    ).not.toThrow();
  });

  it('requires an explicit opt-in before seeding a remote database when local mode is disabled', () => {
    expect(() =>
      assertSeedSafety(false, {
        NODE_ENV: 'development',
        USE_LOCAL_DB: 'false',
        DATABASE_URL: 'postgres://example.invalid/crm',
      }),
    ).toThrow('Seeding a non-local database requires ALLOW_REMOTE_SEED=true.');
  });

  it('requires a second explicit opt-in before fresh seeding a remote database', () => {
    const environment = {
      NODE_ENV: 'development',
      USE_LOCAL_DB: 'false',
      DATABASE_URL: 'postgres://example.invalid/crm',
      ALLOW_REMOTE_SEED: 'true',
    };

    expect(() => assertSeedSafety(true, environment)).toThrow(
      'Fresh seeding a non-local database requires ALLOW_DESTRUCTIVE_SEED=true.',
    );
    expect(() =>
      assertSeedSafety(true, {
        ...environment,
        ALLOW_DESTRUCTIVE_SEED: 'true',
      }),
    ).not.toThrow();
  });

  it('fails closed for malformed remote database URLs when local mode is disabled', () => {
    expect(() =>
      assertSeedSafety(false, {
        NODE_ENV: 'development',
        USE_LOCAL_DB: 'false',
        DATABASE_URL: 'not-a-valid-url',
      }),
    ).toThrow('Seeding a non-local database requires ALLOW_REMOTE_SEED=true.');
  });
});
