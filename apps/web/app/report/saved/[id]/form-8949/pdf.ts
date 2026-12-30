import { hash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { FormPage } from './plan';

function date(value: string) {
  return value === 'VARIOUS'
    ? value
    : value.slice(5, 7) + '/' + value.slice(8) + '/' + value.slice(0, 4);
}

export async function renderDraft(pages: FormPage[]) {
  const art = await readFile(join(process.cwd(), 'public/templates/form-8949-2025.pdf'));
  if (hash('sha256', art) !== '031bd0f7548ceb5e4b5ccba0f18d74bbf19e7bf79e9c5fc1d3b6e8f6f04bd631')
    throw new Error('Unexpected Form 8949 layout');
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle('2025 Form 8949 - Draft for review only');
  const backgrounds = await doc.embedPdf(art, [0, 1]);
  const mono = await doc.embedFont(StandardFonts.Courier);
  const bold = await doc.embedFont(StandardFonts.CourierBold);
  const label = await doc.embedFont(StandardFonts.HelveticaBold);
  const red = rgb(0.65, 0.08, 0.06);
  for (const [i, { box, lines, totals }] of pages.entries()) {
    // PDF coordinates in points from the lower left. Part II's table and
    // checkboxes are exactly half an inch above Part I's.
    const long = 'JKL'.includes(box);
    const shift = long ? 36 : 0;
    const artPage = backgrounds[long ? 1 : 0]!;
    const page = doc.addPage([artPage.width, artPage.height]);
    page.drawPage(artPage);
    const banner = 'DRAFT   /   REVIEW ONLY   /   DO NOT FILE';
    const stamp = 'Box ' + box + '   /   ' + (i + 1) + ' of ' + pages.length;
    page.drawText(banner, { x: 36, y: 769, size: 11, font: label, color: red });
    page.drawText(stamp, {
      x: 576 - label.widthOfTextAtSize(stamp, 10),
      y: 769,
      size: 10,
      font: label,
      color: red,
    });
    const checkY = shift + 498.2 - 12 * (long ? 'JKL' : 'GHI').indexOf(box);
    for (const dy of [3, -3])
      page.drawLine({
        start: { x: 51.4, y: checkY - dy },
        end: { x: 57.4, y: checkY + dy },
        thickness: 1.1,
      });

    // 7.2pt monospaced digits fit 14 characters in each amount cell.
    function money(row: FormPage['totals'], y: number, total = false) {
      const font = total ? bold : mono;
      for (const [key, right] of [
        ['proceeds', 335.5],
        ['costBasis', 400.3],
        ['gain', 573.8],
      ] as const) {
        const amount = row[key];
        page.drawText(amount, {
          font,
          size: 7.2,
          x: right - font.widthOfTextAtSize(amount, 7.2),
          y,
        });
      }
    }
    for (const [n, line] of lines.entries()) {
      const y = shift + 381.5 - n * 24;
      const desc = line.description;
      const opts = { size: 7.2, font: mono };
      if (desc.length <= 30) page.drawText(desc, { ...opts, x: 39, y });
      else {
        const cut = desc.length - 30;
        const space = desc.lastIndexOf(' ', 30);
        const split = space >= cut ? space : 30;
        page.drawText(desc.slice(0, split), { ...opts, x: 39, y: y + 4.4 });
        page.drawText(desc.slice(split), { ...opts, x: 39, y: y - 4.4 });
      }
      page.drawText(date(line.dateAcquired), { ...opts, x: 176, y });
      page.drawText(date(line.dateSold), { ...opts, x: 227, y });
      money(line, y);
    }
    money(totals, shift + 75.4, true);
    page.drawText('DRAFT   /   Identity fields left blank. Review this saved report before use.', {
      x: 36,
      y: 17,
      size: 9,
      font: label,
      color: red,
    });
  }
  return doc.save();
}
