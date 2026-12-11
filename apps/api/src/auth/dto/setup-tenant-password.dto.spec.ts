import 'reflect-metadata';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { SetupTenantPasswordDto } from './setup-tenant-password.dto.js';

describe('SetupTenantPasswordDto', () => {
  it('accepts a password and confirmation of at least 12 characters', async () => {
    const input = Object.assign(new SetupTenantPasswordDto(), {
      password: 'secure-tenant-password',
      confirmPassword: 'secure-tenant-password',
    });

    await expect(validate(input)).resolves.toHaveLength(0);
  });

  it('rejects passwords shorter than 12 characters', async () => {
    const input = Object.assign(new SetupTenantPasswordDto(), {
      password: 'short',
      confirmPassword: 'short',
    });

    await expect(validate(input)).resolves.toEqual(
      expect.arrayContaining([
        expect.objectContaining({ property: 'password' }),
        expect.objectContaining({ property: 'confirmPassword' }),
      ]),
    );
  });
});
