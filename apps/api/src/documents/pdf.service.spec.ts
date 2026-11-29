import { PdfService } from './pdf.service.js';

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
});
