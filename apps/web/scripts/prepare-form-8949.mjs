// Offline preparation only. Run with a local copy of the IRS archive linked below.
// https://www.irs.gov/pub/irs-prior/f8949--2025.pdf
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';

const original = await readFile(process.argv[2]);
const digest = createHash('sha256').update(original).digest('hex');
if (digest !== '274513891e4e281d11e14286f14b9df724c24b6030fca0f0681da64fb2e7f525')
  throw new Error('Expected the reviewed IRS 2025 Form 8949 revision.');
const source = await PDFDocument.load(original, { updateMetadata: false });
const template = await PDFDocument.create({ updateMetadata: false });
// Embed just the printed page artwork. Do not copy XFA, widgets, document
// actions, annotations or the original document catalog into a taxpayer PDF.
for (const page of source.getPages()) {
  const background = await template.embedPage(page);
  template.addPage([page.getWidth(), page.getHeight()]).drawPage(background);
}
await writeFile(
  new URL('../public/templates/form-8949-2025.pdf', import.meta.url),
  await template.save(),
);
