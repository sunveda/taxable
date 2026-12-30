// Offline preparation only. Run with a local copy of the IRS archive linked below.
// https://www.irs.gov/pub/irs-prior/f8949--2025.pdf
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';

// Pass schedule-d for https://www.irs.gov/pub/irs-prior/f1040sd--2025.pdf
const schedule = process.argv[3] === 'schedule-d';
const expected = schedule
  ? '90564c8b7e49280363612639b804d113ebedb516c2e87c70649f29c844da1d2e'
  : '274513891e4e281d11e14286f14b9df724c24b6030fca0f0681da64fb2e7f525';
const original = await readFile(process.argv[2]);
const digest = createHash('sha256').update(original).digest('hex');
if (digest !== expected)
  throw new Error('Expected the reviewed IRS 2025 revision for the selected form.');
const source = await PDFDocument.load(original, { updateMetadata: false });
const template = await PDFDocument.create({ updateMetadata: false });
// Embed just the printed page artwork. Do not copy XFA, widgets, document
// actions, annotations or the original document catalog into a taxpayer PDF.
for (const page of source.getPages().slice(0, schedule ? 1 : 2)) {
  const background = await template.embedPage(page);
  template.addPage([page.getWidth(), page.getHeight()]).drawPage(background);
}
await writeFile(
  new URL(
    schedule ? '../public/templates/schedule-d-2025.pdf' : '../public/templates/form-8949-2025.pdf',
    import.meta.url,
  ),
  await template.save(),
);
