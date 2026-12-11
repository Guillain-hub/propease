import 'reflect-metadata';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CompleteOnboardingDto } from './complete-onboarding.dto.js';

describe('CompleteOnboardingDto', () => {
  it('accepts a landlord with optional lease payment details', async () => {
    const input = Object.assign(new CompleteOnboardingDto(), {
      accountType: 'landlord',
      legalLandlordName: 'Jordan Lee',
      idOrPassportNumber: 'ID-12345',
      idPlaceOfIssue: 'Kigali, Rwanda',
      telephone: '+250788123456',
      landlordPaymentMethod: 'BANK_TRANSFER',
      landlordBankName: 'Bank of Kigali',
      country: 'RW',
      currency: 'RWF',
    });

    await expect(validate(input)).resolves.toHaveLength(0);
  });

  it('does not require individual landlord identity for a company account', async () => {
    const input = Object.assign(new CompleteOnboardingDto(), {
      accountType: 'company',
      organisationName: 'North Homes',
      telephone: '+250788123456',
      country: 'RW',
      currency: 'RWF',
    });

    await expect(validate(input)).resolves.toHaveLength(0);
  });

  it('validates supplied optional landlord email and payment method', async () => {
    const input = Object.assign(new CompleteOnboardingDto(), {
      accountType: 'company',
      organisationName: 'North Homes',
      telephone: '+250788123456',
      landlordApprovalEmail: 'not-an-email',
      landlordPaymentMethod: 'CRYPTO',
      country: 'RW',
      currency: 'RWF',
    });

    expect(await validate(input)).toHaveLength(2);
  });
});
