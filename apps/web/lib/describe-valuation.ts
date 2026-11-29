import type { ValuationSource } from '@svdt/tax-engine';
import { asset } from './format';
import type { Lang } from './i18n';

/** Preserve the exact unit price and instant, including sub-cent quotes and UTC offsets. */
export function describeValuation(source: ValuationSource, lang: Lang, currency: string): string {
  const ja = lang === 'ja';
  switch (source.kind) {
    case 'report_currency':
      return ja
        ? `取引に記録された${asset(source.asset)}の数量`
        : `Transaction amount in ${asset(source.asset)}`;
    case 'event_value':
      return ja
        ? `取引に記録された${asset(source.asset)}の評価額（${currency}）`
        : `Stated ${currency} value of ${asset(source.asset)}`;
    case 'price_quote':
    case 'converted_event_value': {
      const q = source.quote;
      const rate = `${q.unitPrice} ${q.currency}/${asset(q.asset)} · ${q.source} · ${q.timestamp}`;
      if (source.kind === 'price_quote') return rate;
      return ja
        ? `${asset(source.asset)}の為替換算 · ${rate}`
        : `FX conversion for ${asset(source.asset)} · ${rate}`;
    }
    case 'unit_price_override':
      return `${ja ? '修正' : 'Correction'} ${source.overrideId} · ${source.unitPrice} ${currency}/${asset(source.asset)}`;
    case 'stated_proceeds':
      return ja
        ? `修正で指定した譲渡価額（${source.overrideId}）`
        : `Proceeds entered in correction ${source.overrideId}`;
    case 'trade_implied':
      if (!source.from)
        return ja
          ? '取引の交換比率から計算（相手側の評価根拠は未記録）'
          : 'Implied by the trade ratio (other leg’s valuation source unrecorded)';
      return (
        (ja ? '取引の交換比率から計算 · ' : 'Implied by the trade ratio · ') +
        describeValuation(source.from, lang, currency)
      );
    case 'missing_price':
      return ja
        ? '使用可能な価格がないため、暫定的に0で評価'
        : 'No usable price. The calculation uses zero pending a correction.';
    case 'non_taxable':
      return ja
        ? '適用ルールにより受取時の課税所得は0'
        : 'The applied rule records zero taxable income at receipt.';
  }
}
