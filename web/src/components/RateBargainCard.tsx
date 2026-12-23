import { useMemo, useState } from 'react';
import type { GradeListing } from '@/types/listing';
import { fmtFullPrice, fmtMonthly } from '@/lib/format';
import { computeRateInsights, type RateMode } from '@/lib/rates';
import './RateBargainCard.css';

export interface RateBargainCardProps {
  listing: GradeListing;
}

function fmtRate(rate: number): string {
  return `${Number.isInteger(rate) ? rate.toFixed(1) : rate.toFixed(1)}%`;
}

export function RateBargainCard({ listing }: RateBargainCardProps) {
  const [rateMode, setRateMode] = useState<RateMode>('now');
  const insights = useMemo(() => computeRateInsights(listing), [listing]);

  const activeRate = rateMode === 'now' ? insights.rateNow : insights.rateLow;
  const askingMonthly = rateMode === 'now' ? insights.monthlyNow : insights.monthlyLowRate;
  const offerMonthly = rateMode === 'now' ? insights.monthlyOfferNow : insights.monthlyOfferLow;
  const activeAduLoan = rateMode === 'now' ? insights.aduLoanMonthlyNow : insights.aduLoanMonthlyLow;
  const activeNetWithAdu =
    rateMode === 'now' ? insights.netMonthlyWithAdu : insights.netMonthlyWithAduLow;

  const extras: string[] = [];
  if (listing.hoa != null && listing.hoa > 0) {
    extras.push(`$${Math.round(listing.hoa).toLocaleString('en-US')}/mo HOA`);
  }
  if (insights.floodInsMo > 0) {
    extras.push(`~$${insights.floodInsMo}/mo flood insurance`);
  }

  return (
    <section className="rate-card" aria-label="Monthly cost and room to bargain">
      <div className="rate-card-head">
        <div className="rate-card-title-wrap">
          <h4 className="rate-card-title">Monthly cost &amp; bargaining</h4>
          <span className="rate-card-sub">
            Nearby sales had ~{fmtRate(insights.compRate)} loan rates
          </span>
        </div>

        <div className="rate-toggle" role="group" aria-label="Loan rate scenario">
          <button
            type="button"
            className={`rate-toggle-btn${rateMode === 'now' ? ' is-active' : ''}`}
            aria-pressed={rateMode === 'now'}
            onClick={() => setRateMode('now')}
          >
            Today {fmtRate(insights.rateNow)}
          </button>
          <button
            type="button"
            className={`rate-toggle-btn${rateMode === 'low' ? ' is-active' : ''}`}
            aria-pressed={rateMode === 'low'}
            onClick={() => setRateMode('low')}
          >
            Low rate {fmtRate(insights.rateLow)}
          </button>
        </div>
      </div>

      <div className="rate-monthly-grid">
        <div className="rate-monthly-tile">
          <span className="rate-monthly-label">At asking</span>
          <strong className="rate-monthly-value">{fmtMonthly(askingMonthly)}</strong>
        </div>

        {offerMonthly != null ? (
          <div className="rate-monthly-tile">
            <span className="rate-monthly-label">At suggested offer</span>
            <strong className="rate-monthly-value is-offer">{fmtMonthly(offerMonthly)}</strong>
          </div>
        ) : (
          <div className="rate-monthly-tile">
            <span className="rate-monthly-label">Similar homes range</span>
            <strong className="rate-monthly-value">
              {insights.estimateLow != null && insights.estimateHigh != null
                ? `${fmtFullPrice(insights.estimateLow)}–${fmtFullPrice(insights.estimateHigh)}`
                : '—'}
            </strong>
          </div>
        )}
      </div>

      <p className="rate-assumptions">
        20% down, {fmtRate(activeRate)} 30-year loan, property tax &amp; home insurance
        {extras.length > 0 ? `, plus ${extras.join(' and ')}` : ''}.
      </p>

      <div className="rate-bargain-row">
        <span className={`rate-bargain-pill is-${insights.bargainLevel}`}>
          Room to bargain: {insights.bargainLabel}
        </span>
        <p className="rate-bargain-note">{insights.bargainNote}</p>
      </div>

      <ul className="rate-tips">
        {insights.estimateLow != null && insights.estimateHigh != null && (
          <li className="rate-tip-item">
            <strong>Range similar homes point to:</strong>{' '}
            {fmtFullPrice(insights.estimateLow)} – {fmtFullPrice(insights.estimateHigh)}. Assumes
            average condition. Online data can&apos;t confirm it.
          </li>
        )}

        <li className="rate-tip-item">
          <strong>Lower your monthly payment:</strong> Ask the seller to put{' '}
          <strong>{fmtFullPrice(insights.sellerCredit)}</strong> toward lowering your loan rate
          {insights.creditMonthlySave > 0
            ? ` (around ${fmtRate(insights.loweredRate)}, saving ~${fmtMonthly(insights.creditMonthlySave)}).`
            : '.'}
        </li>

        <li className="rate-tip-item">
          <strong>California tax lock:</strong> In California, your yearly property tax stays locked
          to the lower price you buy at today
          {insights.prop13AnnualSave != null && insights.prop13AnnualSave >= 100
            ? ` — offering ${fmtFullPrice(insights.offerPrice)} saves ~${fmtFullPrice(insights.prop13AnnualSave)}/yr in taxes.`
            : '.'}
          {insights.refiMonthlySave >= 50
            ? ` Refinancing later at ${fmtRate(insights.rateLow)} could save ~${fmtMonthly(insights.refiMonthlySave)}.`
            : ''}
        </li>

        {(insights.rentHouse != null || insights.rentAdu != null) && (
          <li className="rate-tip-item">
            <strong>
              {insights.rentIsRoughGuess ? 'Rental income (rough guess):' : 'Rental income range:'}
            </strong>{' '}
            {insights.rentHouseLow != null && insights.rentHouseHigh != null
              ? `Main house ~${fmtFullPrice(insights.rentHouseLow)}–${fmtMonthly(insights.rentHouseHigh)}`
              : insights.rentHouse != null
                ? `Main house ~${fmtMonthly(insights.rentHouse)}`
                : ''}
            {insights.rentHouse != null && insights.rentAdu != null ? ' + ' : ''}
            {insights.rentAdu != null
              ? `backyard unit (ADU — a small second home in the yard you can rent out) ~${fmtMonthly(insights.rentAdu)}`
              : ''}
            .
            {insights.rentAdu != null && insights.aduBuildCost != null && activeAduLoan != null
              ? ` Assumes borrowing ${fmtFullPrice(insights.aduBuildCost)} to build it (~${fmtMonthly(activeAduLoan)} on a 30-year loan at ${fmtRate(activeRate)}).`
              : ''}
            {activeNetWithAdu != null
              ? activeNetWithAdu > 0
                ? ` Net monthly after both rents & ADU loan: ~${fmtMonthly(activeNetWithAdu)} out of pocket.`
                : ` Both rents cover the mortgage and ADU loan with ~${fmtMonthly(Math.abs(activeNetWithAdu))} left over.`
              : ''}
            {insights.breakevenRate != null
              ? ` Rent covers the whole mortgage${insights.rentAdu != null && insights.aduBuildCost != null ? ' and ADU loan' : ''} once loan rates drop below ${fmtRate(insights.breakevenRate)}.`
              : ''}
          </li>
        )}
      </ul>
    </section>
  );
}
