'use server';
import { getBackend } from '../../lib/backend';
import { getSession } from '../../lib/session';
import { saleInputLabel, saleSettings } from './settings';
import { saleCopy } from './copy';
import type { DisposalPreview } from '@svdt/tax-engine';
import { dec, isFiat, localDate } from '@svdt/domain';
import { resolveTimeZone, us } from '@svdt/rule-packs';
import { sameYearChoices } from '../report/identify/prior';
import { snapshotIdPattern } from '../../lib/api-types';

type SaleField = 'account' | 'asset' | 'quantity' | 'proceeds' | 'fee' | 'at';

export async function estimateSale(
  form: FormData,
): Promise<
  { preview: DisposalPreview; gainDifference?: string } | { error: string; field?: SaleField }
> {
  const session = await getSession();
  const tr = saleCopy(session.lang);
  const field = (key: string) => form.get(key)?.toString().trim() ?? '';
  const accountId = saleInputLabel(form.get('account')),
    asset = saleInputLabel(form.get('asset')),
    quantity = field('quantity'),
    proceeds = field('proceeds'),
    sellingFee = field('fee'),
    at = field('at');
  const decimal = (s: string) => s.length <= 128 && /^\d+(\.\d+)?$/.test(s);
  if (!accountId) return { field: 'account', error: tr.invalidAccount };
  if (!asset || isFiat(asset)) return { field: 'asset', error: tr.invalidAsset };
  if (!decimal(quantity) || !/[1-9]/.test(quantity))
    return { field: 'quantity', error: tr.invalidQuantity };
  if (!decimal(proceeds) || !/[1-9]/.test(proceeds))
    return { field: 'proceeds', error: tr.invalidProceeds };
  if (sellingFee && !decimal(sellingFee)) return { field: 'fee', error: tr.invalidFee };
  const asOf = at.length === 16 ? at + ':00Z' : at + 'Z';
  if (
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?$/.test(at) ||
    !Number.isFinite(Date.parse(asOf)) ||
    new Date(asOf).toISOString().slice(0, at.length) !== at
  )
    return { field: 'at', error: tr.invalidTime };
  const reportId = field('reportId') || undefined;
  const compare = field('compare') === 'yes';
  if (compare && !reportId) return { error: tr.unavailableComparison };
  if (reportId && !snapshotIdPattern.test(reportId)) return { error: tr.unavailableSchedule };
  try {
    const backend = getBackend();
    const { inputs, revision } = saleSettings(session, backend.mode, reportId);
    if (field('settings') !== revision) return { error: tr.changed };
    if (reportId && localDate(asOf, resolveTimeZone(us, session.timeZone)).year !== session.taxYear)
      return { field: 'at', error: tr.unavailableSchedule };
    const choices = reportId ? await sameYearChoices(backend, session, reportId) : null;
    if (reportId && !choices) return { error: tr.unavailableSchedule };
    const preview = await backend.previewSale(session.userId, {
      ...(choices && { specificIdentifications: choices }),
      ...(compare && { compareWithoutSelections: true }),
      ...inputs,
      accountId,
      asset,
      quantity,
      proceeds,
      asOf,
      ...(sellingFee && { sellingFee }),
    });
    if (
      preview?.hypothetical !== true ||
      preview.replayedTrades !== (choices?.length ?? 0) ||
      preview.asOf !== asOf ||
      preview.jurisdiction !== inputs.jurisdiction ||
      preview.accountId !== accountId ||
      preview.asset !== asset ||
      preview.quantity !== quantity ||
      preview.reportingCurrency !== inputs.currency ||
      (reportId && preview.taxYear !== session.taxYear)
    )
      return { error: reportId ? tr.unavailableSchedule : tr.unavailable };
    const standard = preview.withoutSelections;
    if (compare) {
      if (
        !standard ||
        standard.hypothetical !== true ||
        standard.replayedTrades !== 0 ||
        standard.jurisdiction !== 'us' ||
        standard.asOf !== preview.asOf ||
        standard.accountId !== accountId ||
        standard.asset !== asset ||
        standard.quantity !== quantity ||
        standard.timeZone !== preview.timeZone ||
        standard.taxYear !== preview.taxYear ||
        standard.reportingCurrency !== preview.reportingCurrency ||
        standard.costBasisMethod !== preview.costBasisMethod ||
        standard.proceeds !== preview.proceeds ||
        standard.sellingCosts !== preview.sellingCosts ||
        !dec(standard.proceeds).equals(proceeds) ||
        !dec(standard.sellingCosts).equals(sellingFee || '0') ||
        ![standard, preview].every(
          (estimate) =>
            Array.isArray(estimate.lines) &&
            Array.isArray(estimate.issues) &&
            typeof estimate.costBasis === 'string' &&
            estimate.holdingPeriodGains,
        ) ||
        ![standard.gain, preview.gain].every(
          (value) => typeof value === 'string' && /^-?\d+(?:\.\d+)?$/.test(value),
        )
      )
        return { error: tr.unavailableComparison };
      return { preview, gainDifference: dec(preview.gain).minus(standard.gain).toFixed() };
    }
    if (standard) return { error: tr.unavailableComparison };
    return { preview };
  } catch {
    return { error: reportId ? tr.unavailableSchedule : tr.unavailable };
  }
}
