import { hash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { ScheduleRows } from './totals';

export async function renderSchedule(rows: ScheduleRows) {
  const art = await readFile(join(process.cwd(), 'public/templates/schedule-d-2025.pdf'));
  if (hash('sha256', art) !== '602135dc17181f8e7ee5ef356c67ed82a4af9439d29e41a655e290b8c3ed5166')
    throw new Error('Unexpected Schedule D layout');
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle('2025 Schedule D - Digital asset subtotals only - Do not file');
  const [background] = await doc.embedPdf(art, [0]);
  if (!background) throw new Error('Missing Schedule D layout');
  const page = doc.addPage([background.width, background.height]);
  page.drawPage(background);
  const mono = await doc.embedFont(StandardFonts.CourierBold);
  const label = await doc.embedFont(StandardFonts.HelveticaBold);
  const color = rgb(0.65, 0.08, 0.06);
  page.drawText('DRAFT   /   DIGITAL ASSET SUBTOTALS ONLY   /   DO NOT FILE', {
    x: 36,
    y: 769,
    size: 11,
    font: label,
    color,
  });
  // 2025 Schedule D page 1. Leave (g) empty because the eligible Form
  // 8949 pages have no adjustments. Do not infer answers or net gains.
  const baseline = { '1b': 483, '2': 459, '3': 435, '8b': 195, '9': 171, '10': 147 };
  for (const [line, row] of rows) {
    for (const [field, right] of [
      ['proceeds', 356],
      ['costBasis', 428],
      ['gain', 573],
    ] as const) {
      const amount = row[field];
      const size = 7.2;
      page.drawText(amount, {
        x: right - mono.widthOfTextAtSize(amount, size),
        y: baseline[line],
        size,
        font: mono,
      });
    }
  }
  page.drawText(
    'Page 1 only. Other sales, carryovers and return totals are outside this report. Blank fields are not zero.',
    {
      x: 36,
      y: 16,
      size: 9,
      font: label,
      color,
    },
  );
  return doc.save();
}
