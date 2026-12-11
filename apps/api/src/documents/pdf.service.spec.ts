import PDFDocument from 'pdfkit';
import { vi } from 'vitest';
import { PdfService } from './pdf.service.js';
import { leaseAgreementDocumentDataFromSnapshot } from './lease-agreement-document-data.js';

describe('PdfService', () => {
  it('renders a PDF document with the provided sections', async () => {
    const pdf = await new PdfService().renderDocument('Lease summary', [
      { heading: 'Property', body: 'Unit 4, Kigali' },
    ]);

    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(500);
  });

  it('uses Times fonts when requested', async () => {
    const pdf = await new PdfService().renderDocument(
      'Lease agreement',
      [{ heading: 'Terms', body: 'Review the agreement terms.' }],
      { fontFamily: 'Times', titleFontSize: 24, headingFontSize: 14, bodyFontSize: 12 },
    );

    const contents = pdf.toString('latin1');
    expect(contents).toContain('/BaseFont /Times-Roman');
    expect(contents).toContain('/BaseFont /Times-Bold');
  });

  it('renders the shared PropEase lease document for DocuSign', async () => {
    const data = leaseAgreementDocumentDataFromSnapshot({
      tenant: { legalName: 'Alex Tenant', email: 'alex@example.test' },
      property: { name: 'Home', address: 'Kigali' },
      rentalSpace: { id: 'unit-1', label: 'Unit 1' },
      lease: {
        startDate: '2026-01-01',
        endDate: '2027-01-01',
        rentAmount: '200000',
        depositAmount: '200000',
        dueDay: 1,
        paymentFrequency: 'MONTHLY',
        agreement: {
          agreementDate: '2026-01-01',
          currency: 'RWF',
          landlordName: 'Alex Landlord',
          landlordId: 'ID-100',
          landlordIdPlace: 'Kigali',
          landlordTel: '+250700000000',
          tenantId: 'ID-200',
          tenantIdPlace: 'Kigali',
          advancePaid: true,
          advanceAmount: '400000',
          depositReturnDays: 30,
          paymentMethod: 'BANK_TRANSFER',
          paymentBankName: 'Bank',
          paymentAccount: '123',
          paymentAccountOwner: 'Alex Landlord',
          paymentReference: 'Unit 1',
          utilities: {
            water: 'LANDLORD',
            electricity: 'LANDLORD',
            garbage: 'LANDLORD',
            security: 'TENANT',
            internet: 'TENANT',
            cookingGas: 'TENANT',
          },
          maxOccupants: 2,
          petsAllowed: false,
          subletAllowed: false,
          inspectionNoticeHours: 48,
          renewalNoticeDays: 30,
          renewalIncreasePercent: 5,
          increaseNoticeDays: 60,
          tenantExitNoticeDays: 30,
          earlyExitPenalty: 25,
          specialConditions: 'Keep the property in good condition.',
        },
      },
    });
    const textSpy = vi.spyOn(PDFDocument.prototype, 'text');
    try {
      const pdf = await new PdfService().renderLeaseAgreement(data, {
        docusignAnchor: true,
      });
      const articleFourCall = textSpy.mock.calls.findIndex(
        ([text]) => typeof text === 'string' && text.startsWith('ARTICLE 4 —'),
      );
      const articleFourX = textSpy.mock.contexts[articleFourCall]?.x;
      const signatureAnchorIsPresent = textSpy.mock.calls.some(
        ([text]) => text === '__PROPEASE_TENANT_SIGNATURE__',
      );
      const contents = pdf.toString('latin1');

      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(contents).toContain('/BaseFont /Helvetica');
      expect(contents).toContain('/BaseFont /Times-Bold');
      expect(articleFourX).toBe(42);
      expect(signatureAnchorIsPresent).toBe(true);
    } finally {
      textSpy.mockRestore();
    }
  });
});
