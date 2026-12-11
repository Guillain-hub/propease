import { Injectable } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import type { LeaseAgreementDocumentData } from './lease-agreement-document-data.js';

const docuSignSignatureAnchor = '__PROPEASE_TENANT_SIGNATURE__';

export interface PdfSection {
  heading: string;
  body: string;
  anchor?: string;
}

export interface PdfRenderOptions {
  fontFamily?: 'Helvetica' | 'Times';
  titleFontSize?: number;
  headingFontSize?: number;
  bodyFontSize?: number;
}

export interface LeasePdfOptions {
  docusignAnchor?: boolean;
}

@Injectable()
export class PdfService {
  renderDocument(
    title: string,
    sections: PdfSection[],
    options: PdfRenderOptions = {},
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const document = new PDFDocument({
        size: 'A4',
        margins: { top: 56, right: 54, bottom: 56, left: 54 },
        info: { Title: title, Creator: 'PropEase' },
      });
      const chunks: Buffer[] = [];
      const fonts = options.fontFamily === 'Times'
        ? { regular: 'Times-Roman', bold: 'Times-Bold' }
        : { regular: 'Helvetica', bold: 'Helvetica-Bold' };

      document.on('data', (chunk: Buffer | Uint8Array) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document.on('error', reject);

      document
        .fillColor('#14283F')
        .font(fonts.bold)
        .fontSize(options.titleFontSize ?? 21)
        .text(title, { lineGap: 5 });
      document.moveDown(1.4);

      for (const section of sections) {
        document
          .fillColor('#14283F')
          .font(fonts.bold)
          .fontSize(options.headingFontSize ?? 12)
          .text(section.heading);
        document
          .moveDown(0.35)
          .fillColor('#526174')
          .font(fonts.regular)
          .fontSize(options.bodyFontSize ?? 10);
        const anchorIndex = section.anchor
          ? section.body.indexOf(section.anchor)
          : -1;
        if (section.anchor && anchorIndex >= 0) {
          const before = section.body.slice(0, anchorIndex);
          const after = section.body.slice(anchorIndex + section.anchor.length);
          if (before) {
            document.text(before, {
              lineGap: options.fontFamily === 'Times' ? 5 : 3,
              continued: true,
            });
          }
          document
            .fillColor('#FFFFFF')
            .font(fonts.regular)
            .fontSize(1)
            .text(section.anchor, { continued: true })
            .fillColor('#526174')
            .font(fonts.regular)
            .fontSize(options.bodyFontSize ?? 10)
            .text(after, {
              lineGap: options.fontFamily === 'Times' ? 5 : 3,
            });
        } else {
          document.text(section.body, {
            lineGap: options.fontFamily === 'Times' ? 5 : 3,
          });
        }
        document.moveDown(1);
      }

      document.end();
    });
  }

  renderLeaseAgreement(
    data: LeaseAgreementDocumentData,
    options: LeasePdfOptions = {},
  ): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const document = new PDFDocument({
        size: 'A4',
        margins: { top: 36, right: 42, bottom: 36, left: 42 },
        info: {
          Title: 'Residential Lease Agreement',
          Creator: 'PropEase',
        },
      });
      const chunks: Buffer[] = [];
      const pageWidth = document.page.width;
      const pageHeight = document.page.height;
      const margin = 42;
      const contentWidth = pageWidth - margin * 2;
      const bottomLimit = pageHeight - 36;

      document.on('data', (chunk: Buffer | Uint8Array) => {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      });
      document.on('end', () => resolve(Buffer.concat(chunks)));
      document.on('error', reject);

      const resetFlowCursor = () => {
        document.x = margin;
      };
      type ParagraphRun = { text: string; bold?: boolean };
      const ensureSpace = (height: number) => {
        if (document.y + height > bottomLimit) document.addPage();
      };
      const paragraph = (content: string | ParagraphRun[], gap = 7) => {
        const runs = typeof content === 'string'
          ? [{ text: content }]
          : content;
        if (!runs.some((run) => run.text)) return;
        resetFlowCursor();
        runs.forEach((run, index) => {
          document
            .font(run.bold ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(10.5)
            .fillColor(run.bold ? '#0f172a' : '#334155')
            .text(run.text, {
              width: contentWidth,
              lineGap: 5.5,
              continued: index < runs.length - 1,
            });
        });
        document.moveDown(gap / 12);
      };
      const sectionHeading = (heading: string) => {
        ensureSpace(38);
        resetFlowCursor();
        document
          .moveDown(0.7)
          .font('Times-Bold')
          .fontSize(12)
          .fillColor('#0f172a')
          .text(heading.toUpperCase(), { width: contentWidth });
        const ruleY = document.y + 4;
        document
          .moveTo(margin, ruleY)
          .lineTo(pageWidth - margin, ruleY)
          .lineWidth(0.7)
          .strokeColor('#e2e8f0')
          .stroke();
        document.y = ruleY + 9;
      };
      const drawFinancialRow = (
        label: string,
        amount: string,
        total = false,
      ) => {
        const labelWidth = contentWidth - 150;
        document.font('Helvetica').fontSize(9);
        const rowHeight = Math.max(
          23,
          document.heightOfString(label, { width: labelWidth }) + 14,
        );
        ensureSpace(rowHeight);
        const y = document.y;
        document
          .rect(margin, y, contentWidth, rowHeight)
          .fillColor(total ? '#f0f7f3' : '#ffffff')
          .fill();
        document
          .rect(margin, y, contentWidth, rowHeight)
          .lineWidth(0.5)
          .strokeColor('#e2e8f0')
          .stroke();
        document
          .font(total ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(9)
          .fillColor(total ? '#15603e' : '#1e293b')
          .text(label, margin + 10, y + 7, {
            width: labelWidth - 18,
            lineGap: 2,
          });
        document
          .font('Helvetica-Bold')
          .fontSize(9)
          .fillColor(total ? '#15603e' : '#0f172a')
          .text(amount, margin + labelWidth, y + 7, {
            width: 140,
            align: 'right',
          });
        document.y = y + rowHeight;
      };
      const drawBankingCards = () => {
        const gap = 1;
        const cardWidth = (contentWidth - gap) / 2;
        const entries = [
          ['BANK / PROVIDER', data.bankProvider],
          ['ACCOUNT / MOMO NO.', data.accountNumber],
          ['ACCOUNT OWNER NAME', data.accountOwner],
          ['PAYMENT REFERENCE', data.paymentReference],
        ];
        for (let index = 0; index < entries.length; index += 2) {
          const row = entries.slice(index, index + 2);
          const rowHeights = row.map(([, value]) => {
            document.font('Helvetica-Bold').fontSize(9.5);
            return Math.max(
              40,
              document.heightOfString(value, { width: cardWidth - 24 }) + 27,
            );
          });
          const rowHeight = Math.max(...rowHeights);
          ensureSpace(rowHeight + 2);
          const y = document.y;
          row.forEach(([label, value], column) => {
            const x = margin + column * (cardWidth + gap);
            document
              .rect(x, y, cardWidth, rowHeight)
              .fillColor('#ffffff')
              .fill();
            document
              .rect(x, y, cardWidth, rowHeight)
              .lineWidth(0.5)
              .strokeColor('#e2e8f0')
              .stroke();
            document
              .font('Helvetica-Bold')
              .fontSize(7.5)
              .fillColor('#64748b')
              .text(label, x + 10, y + 9, { width: cardWidth - 20 });
            document
              .font('Helvetica-Bold')
              .fontSize(9.5)
              .fillColor('#0f172a')
              .text(value, x + 10, y + 23, {
                width: cardWidth - 20,
                lineGap: 2,
              });
          });
          document.y = y + rowHeight + gap;
        }
      };
      const drawSignatureCards = () => {
        const gap = 12;
        const cardWidth = (contentWidth - gap) / 2;
        const labels = [
          'Landlord / Lessor Signature',
          'Tenant / Lessee Signature',
          ...(data.includeWitness ? ['Witness 1 Signature', 'Witness 2 Signature'] : []),
        ];
        for (let index = 0; index < labels.length; index += 2) {
          ensureSpace(62);
          const y = document.y;
          labels.slice(index, index + 2).forEach((label, column) => {
            const x = margin + column * (cardWidth + gap);
            document
              .roundedRect(x, y, cardWidth, 50, 4)
              .lineWidth(0.7)
              .dash(3, { space: 3 })
              .strokeColor('#cbd5e1')
              .stroke()
              .undash();
            document
              .font('Helvetica-Bold')
              .fontSize(8)
              .fillColor('#334155')
              .text(label, x + 9, y + 7, { width: cardWidth - 18 });
            const signatureText =
              label.startsWith('Tenant') && data.tenantSignatureName
                ? data.tenantSignatureName
                : label.startsWith('Tenant') && options.docusignAnchor
                  ? docuSignSignatureAnchor
                  : '';
            if (signatureText) {
              document
                .font('Helvetica')
                .fontSize(options.docusignAnchor && label.startsWith('Tenant') ? 1 : 8)
                .fillColor(options.docusignAnchor && label.startsWith('Tenant') ? '#ffffff' : '#0f172a')
                .text(signatureText, x + 9, y + 21, {
                  width: cardWidth - 18,
                });
            }
            document
              .moveTo(x + 9, y + 35)
              .lineTo(x + cardWidth - 9, y + 35)
              .lineWidth(0.6)
              .strokeColor('#64748b')
              .stroke();
            document
              .font('Helvetica')
              .fontSize(7.5)
              .fillColor('#64748b')
              .text(
                label.startsWith('Tenant') && data.tenantSignedDate
                  ? `Date: ${data.tenantSignedDate}`
                  : 'Date: ____________________',
                x + 9,
                y + 39,
                { width: cardWidth - 18 },
              );
          });
          document.y = y + 56;
        }
      };

      const referenceY = document.y;
      document
        .font('Helvetica-Bold')
        .fontSize(12)
        .fillColor('#0f172a')
        .text('PropEase', margin, referenceY, { width: 150 });
      document
        .font('Helvetica')
        .fontSize(4.5)
        .fillColor('#64748b')
        .text('Your Properties. Your Tenants. One Easy System.', margin, referenceY + 13, {
          width: 180,
        });
      document
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#64748b')
        .text(`REF: ${data.reference}`, margin, referenceY + 2, {
          width: contentWidth,
          align: 'right',
        });
      document.y = referenceY + 27;
      document
        .moveTo(margin, document.y)
        .lineTo(pageWidth - margin, document.y)
        .lineWidth(0.6)
        .strokeColor('#e2e8f0')
        .stroke();
      document.y += 22;
      document
        .font('Helvetica-Bold')
        .fontSize(8)
        .fillColor('#64748b')
        .text('REPUBLIC OF RWANDA · RESIDENTIAL TENANCY CONTRACT', {
          width: contentWidth,
          align: 'center',
          characterSpacing: 0.7,
        });
      document
        .moveDown(0.35)
        .font('Times-Bold')
        .fontSize(19.5)
        .fillColor('#0f172a')
        .text('RESIDENTIAL LEASE AGREEMENT', {
          width: contentWidth,
          align: 'center',
        });
      document
        .moveDown(0.4)
        .font('Helvetica')
        .fontSize(8.5)
        .fillColor('#64748b')
        .text(
          `Currency: ${data.currency}   ·   Payment frequency: ${data.paymentFrequency}`,
          { width: contentWidth, align: 'center' },
        );
      document
        .moveDown(0.25)
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#64748b')
        .text(`Generated: ${data.generatedDate}`, {
          width: contentWidth,
          align: 'center',
        });
      document.moveDown(0.8);
      document
        .moveTo(margin, document.y)
        .lineTo(pageWidth - margin, document.y)
        .lineWidth(1.2)
        .strokeColor('#0f172a')
        .stroke();
      document.moveDown(0.8);

      paragraph(
        [
          { text: 'This Residential Lease Agreement (the ' },
          { text: '“Agreement”', bold: true },
          { text: ') is entered into on ' },
          { text: data.leaseStart, bold: true },
          { text: ', by and between:' },
        ],
      );
      sectionHeading('PARTIES AND PREMISES');
      paragraph(
        [
          { text: '1. THE LESSOR (LANDLORD): ', bold: true },
          { text: data.landlordName, bold: true },
          { text: ', holder of National ID / Passport No. ' },
          { text: data.landlordId, bold: true },
          { text: ', issued at ' },
          { text: data.landlordIssuePlace, bold: true },
          { text: ', reachable at ' },
          { text: data.landlordPhone, bold: true },
          ...(data.managementCompanyMode
            ? [
                { text: ' (represented in administration by the appointed Property Management Company, approval email: ' },
                { text: data.landlordEmail, bold: true },
                { text: ')' },
              ]
            : []),
          { text: ', hereinafter referred to as the ' },
          { text: '“Landlord”', bold: true },
          { text: '.' },
        ],
      );
      paragraph(
        [
          { text: '2. THE LESSEE (TENANT): ', bold: true },
          { text: data.tenantName, bold: true },
          { text: ', holder of National ID / Passport No. ' },
          { text: data.tenantId, bold: true },
          { text: ', issued at ' },
          { text: data.tenantIssuePlace, bold: true },
          { text: ', email ' },
          { text: data.tenantEmail, bold: true },
          { text: ', hereinafter referred to as the ' },
          { text: '“Tenant”', bold: true },
          { text: '.' },
        ],
      );
      paragraph(
        [
          { text: '3. THE PREMISES: ', bold: true },
          { text: 'The Landlord hereby agrees to lease to the Tenant, and the Tenant agrees to rent from the Landlord for strictly residential purposes, the residential premises known and designated as ' },
          { text: data.premises, bold: true },
          { text: ' at ' },
          { text: data.propertyAddress, bold: true },
          { text: ' (the ' },
          { text: '“Premises”', bold: true },
          { text: ').' },
        ],
      );

      sectionHeading('ARTICLE 1 — FIXED LEASE TERM');
      paragraph(
        [
          { text: 'This Agreement shall be for a fixed residential term commencing on ' },
          { text: data.leaseStart, bold: true },
          { text: ' and expiring on ' },
          { text: data.leaseEnd, bold: true },
          { text: '. During this agreed fixed period, the base rental rate set forth in Article 2 shall remain fixed and shall not be converted into an open-ended month-to-month tenancy unless executed in writing by both parties.' },
        ],
      );

      sectionHeading('ARTICLE 2 — RENT, SECURITY DEPOSIT & MOVE-IN PAYMENT');
      paragraph(
        [
          { text: '2.1 Base Rent & Due Date. ', bold: true },
          { text: 'The Tenant agrees to pay a fixed base rent of ' },
          { text: data.monthlyRent, bold: true },
          { text: ' per month, payable ' },
          { text: data.paymentFrequency.toLowerCase(), bold: true },
          { text: ' in advance on or before the ' },
          { text: data.dueDay, bold: true },
          { text: ' day of each billing period.' },
        ],
      );
      paragraph(
        data.advanceEnabled
          ? [
              { text: '2.2 Advance Rent Credit. ', bold: true },
              { text: 'Upon execution of this Agreement, the Tenant shall pay advance rent in the sum of ' },
              { text: data.advanceRent, bold: true },
              { text: ', covering the initial ' },
              { text: `${data.advanceMonths} month(s)`, bold: true },
              { text: ' of occupancy. Subsequent recurring rent payments shall resume automatically once the advance rent credit period has elapsed.' },
            ]
          : [
              { text: '2.2 Advance Rent Credit. ', bold: true },
              { text: 'No advance rent is paid under this Agreement.' },
            ],
      );
      paragraph(
        [
          { text: '2.3 Refundable Security Deposit. ', bold: true },
          { text: 'Prior to taking possession of the Premises, the Tenant shall deposit with the Landlord a refundable security deposit of ' },
          { text: data.securityDeposit, bold: true },
          { text: '. This deposit shall be held as security against unpaid rent, utility arrears, or damage to the Premises beyond ordinary wear and tear, and shall be refunded within ' },
          { text: `${data.depositReturnDays} calendar days`, bold: true },
          { text: ' following vacant possession and final inspection, subject to agreed deductions.' },
        ],
      );
      document
        .moveDown(0.3)
        .font('Times-Bold')
        .fontSize(9)
        .fillColor('#0f172a')
        .text(`SCHEDULE A — MOVE-IN FINANCIAL SUMMARY (${data.currency})`);
      document.moveDown(0.25);
      drawFinancialRow(
        data.advanceEnabled
          ? `Advance Rent (${data.advanceMonths} month(s) @ ${data.monthlyRent}/mo)`
          : 'First Month Base Rent',
        data.advanceEnabled ? data.advanceRent : data.monthlyRent,
      );
      drawFinancialRow(
        `Refundable Security Deposit (returnable within ${data.depositReturnDays} days post move-out)`,
        data.securityDeposit,
      );
      drawFinancialRow(
        'Total Move-In Amount Payable Prior to Activation',
        data.totalMoveInPayable,
        true,
      );

      ensureSpace(185);
      sectionHeading('ARTICLE 3 — DESIGNATED BANKING DETAILS & PAYMENT PROOF');
      paragraph(
        [
          { text: 'All rental and deposit payments shall be remitted via ' },
          { text: data.paymentMethod, bold: true },
          { text: ' to the designated account below, quoting the mandatory payment reference on every transfer. The Tenant shall provide official proof of payment to the Landlord.' },
        ],
      );
      drawBankingCards();

      sectionHeading('ARTICLE 4 — UTILITIES, OCCUPANCY & HOUSE RULES');
      paragraph(
        [
          { text: '4.1 Allocation of Utilities. ', bold: true },
          { text: 'The Landlord shall cover and pay for ' },
          { text: data.landlordUtilities.join(', ') || 'no recurring utilities', bold: true },
          { text: '. The Tenant shall be responsible for registering and paying consumption charges for ' },
          { text: data.tenantUtilities.join(', ') || 'all remaining utilities', bold: true },
          { text: '.' },
        ],
      );
      paragraph(
        [
          { text: '4.2 Occupancy, Pets & Subletting. ', bold: true },
          { text: 'Occupancy shall not exceed ' },
          { text: data.maxOccupants, bold: true },
          { text: ' permanent resident(s). Pets on the Premises are ' },
          { text: data.petsAllowed, bold: true },
          { text: '. Subletting, assigning, or transferring possession of the Premises in whole or in part is ' },
          { text: data.sublettingAllowed, bold: true },
          { text: '.' },
        ],
      );
      paragraph(
        [
          { text: '4.3 Maintenance & Right of Inspection. ', bold: true },
          { text: 'The Landlord shall maintain the structural integrity and essential installations of the Premises, whereas the Tenant shall promptly repair damage caused by the Tenant’s misuse or negligence. The Landlord or authorized agent may inspect the Premises upon giving at least ' },
          { text: `${data.inspectionNoticeHours} hours’`, bold: true },
          { text: ' prior notice to the Tenant.' },
        ],
      );

      sectionHeading('ARTICLE 5 — RENEWAL & EARLY TERMINATION');
      paragraph(
        `5.1 Lease Renewal & Escalation. Either party shall notify the other in writing at least ${data.renewalNoticeDays} days prior to expiration regarding renewal or intent to vacate. Upon renewal for a subsequent term, monthly rent shall adjust by ${data.renewalIncreasePercent}%, subject to ${data.rentIncreaseNoticeDays} days’ advance notice.`,
      );
      paragraph(
        `5.2 Early Termination. If the Tenant elects to terminate before the fixed expiration date, the Tenant must provide at least ${data.earlyExitNoticeDays} days’ prior written notice and pay an early-termination fee equal to ${data.earlyExitPenaltyPercent}% of the remaining unpaid rent balance through the end of the fixed term.`,
      );

      sectionHeading('ARTICLE 6 — MOVE-IN INSPECTION & SPECIAL CONDITIONS');
      paragraph(
        data.inspectionAndConditions ||
          'The Tenant acknowledges receipt of the Premises in clean, habitable condition and agrees to return all keys, access devices, and fixtures in the same condition at the conclusion of the tenancy, fair wear and tear excepted. The parties should record the move-in condition in writing, with photographs where practical.',
      );

      ensureSpace(185);
      sectionHeading('ARTICLE 7 — EXECUTION & SIGNATURES');
      paragraph(
        'IN WITNESS WHEREOF, the parties confirm that they have reviewed the terms of this Agreement. The tenant signs through a secure DocuSign session opened from the lease-review page.',
      );
      paragraph(
        `Tenant attaches proof of payment for ${data.totalMoveInPayable} and signs before lease activation.`,
      );
      drawSignatureCards();

      resetFlowCursor();
      document
        .moveDown(0.6)
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#64748b')
        .text(
          'Draft for party review. Have a qualified Rwandan lawyer or notary review this template before relying on it. PropEase does not provide legal advice or guarantee enforceability.',
          { width: contentWidth, lineGap: 3 },
        );
      resetFlowCursor();
      document.moveDown(0.6);
      document
        .moveTo(margin, document.y)
        .lineTo(pageWidth - margin, document.y)
        .lineWidth(0.5)
        .strokeColor('#e2e8f0')
        .stroke();
      document
        .moveDown(0.35)
        .font('Helvetica')
        .fontSize(7.5)
        .fillColor('#94a3b8')
        .text(
          'Generated electronically by PropEase · Draft for review · Sign through DocuSign from lease review',
          {
            width: contentWidth,
            align: 'center',
          },
        );
      document.end();
    });
  }
}
