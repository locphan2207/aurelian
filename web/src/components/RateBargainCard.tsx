import { useMemo, useState, type ReactNode } from 'react';
import type { GradeListing } from '@/types/listing';
import { fmtFullPrice, fmtMonthly, vsEstimatePct } from '@/lib/format';
import { computeRateInsights, type RateInsights, type RateMode } from '@/lib/rates';
import './RateBargainCard.css';

export interface RateBargainCardProps {
  listing: GradeListing;
}

function fmtRate(rate: number): string {
  const rounded = Math.round(rate * 100);
  return `${(rounded / 100).toFixed(rounded % 10 === 0 ? 1 : 2)}%`;
}

function fmtCompactPrice(price: number): string {
  if (price >= 1_000_000) {
    return `$${(price / 1_000_000).toFixed(2).replace(/\.?0+$/, '')}M`;
  }
  if (price >= 1_000) {
    return `$${Math.round(price / 1_000)}k`;
  }
  return `$${Math.round(price)}`;
}

function countPriceCuts(listing: GradeListing): number {
  const history = listing.price_history;
  if (!history || history.length < 2) return 0;
  let cuts = 0;
  for (let i = 1; i < history.length; i += 1) {
    if (history[i].price < history[i - 1].price) cuts += 1;
  }
  return cuts;
}

function renderBargainLine(listing: GradeListing, insights: RateInsights): ReactNode {
  const days =
    listing.days_listed != null && Number.isFinite(listing.days_listed) && listing.days_listed >= 0
      ? Math.round(listing.days_listed)
      : null;
  const daysText =
    days == null ? null : days === 0 ? 'today' : days === 1 ? '1 day' : `${days} days`;
  const vs = vsEstimatePct(listing.asking, listing.estimate);
  const priceCuts = countPriceCuts(listing);

  if (insights.bargainLevel === 'tight') {
    if (daysText != null) {
      return (
        <>
          Listed <strong className="rate-strong">{daysText}</strong> — fresh or sharply priced; less
          room on price.
        </>
      );
    }
    return 'Fresh or sharply priced — less room on price.';
  }

  const isStrong = insights.bargainLevel === 'strong';
  const tail = isStrong
    ? ' — strong room to negotiate price or a closing credit.'
    : ' — some room to negotiate price or closing credit.';
  const daysThreshold = isStrong ? 45 : 21;
  const overThreshold = isStrong ? 3 : 1;

  if (days != null && days >= daysThreshold) {
    return (
      <>
        Listed <strong className="rate-strong">{daysText}</strong>
        {tail}
      </>
    );
  }
  if (daysText != null && vs?.direction === 'over' && vs.pct >= overThreshold) {
    return (
      <>
        Listed <strong className="rate-strong">{daysText}</strong> (
        <strong className="rate-strong">{vs.pct}% over</strong> nearby sales){tail}
      </>
    );
  }
  if (daysText != null && priceCuts >= 1) {
    return (
      <>
        Listed <strong className="rate-strong">{daysText}</strong> (
        <strong className="rate-strong">
          {priceCuts} price {priceCuts === 1 ? 'cut' : 'cuts'}
        </strong>
        ){tail}
      </>
    );
  }
  if (daysText != null) {
    return (
      <>
        Listed <strong className="rate-strong">{daysText}</strong>
        {tail}
      </>
    );
  }
  if (vs?.direction === 'over' && vs.pct >= 1) {
    return (
      <>
        Asking <strong className="rate-strong">{vs.pct}% over</strong> nearby sales{tail}
      </>
    );
  }
  if (priceCuts >= 1) {
    return (
      <>
        <strong className="rate-strong">
          {priceCuts} price {priceCuts === 1 ? 'cut' : 'cuts'}
        </strong>
        {tail}
      </>
    );
  }
  return `On the market now${tail}`;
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

  const days =
    listing.days_listed != null && Number.isFinite(listing.days_listed) && listing.days_listed >= 0
      ? Math.round(listing.days_listed)
      : null;
  const realisticSub =
    days != null
      ? days === 0
        ? 'Fits newly listed home'
        : days === 1
          ? 'Fits 1 day on market'
          : `Fits ${days} days on market`
      : 'Based on nearby sales';

  const offerSavings =
    offerMonthly != null && askingMonthly > offerMonthly
      ? Math.round(askingMonthly - offerMonthly)
      : 0;

  const hasOfferTarget = insights.offerPrice != null;
  const hasMatchTarget = insights.matchLowRatePrice != null;
  const hasRefi = insights.refiMonthlySave >= 50;
  const hasRent = insights.rentHouse != null || insights.rentAdu != null;
  const hasBothRents = insights.rentHouse != null && insights.rentAdu != null;
  const hasAduLoanNote =
    insights.rentAdu != null && insights.aduBuildCost != null && activeAduLoan != null;
  const showRentFooter = activeNetWithAdu != null || hasAduLoanNote || insights.rentAdu != null;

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
          <span className="rate-monthly-label">
            At asking{listing.asking > 0 ? ` (${fmtCompactPrice(listing.asking)})` : ''}
          </span>
          <strong className="rate-monthly-value">{fmtMonthly(askingMonthly)}</strong>
        </div>

        {offerMonthly != null ? (
          <div className="rate-monthly-tile">
            <div className="rate-monthly-head">
              <span className="rate-monthly-label">
                At offer
                {insights.offerPrice != null ? ` (${fmtCompactPrice(insights.offerPrice)})` : ''}
              </span>
              {offerSavings > 0 && (
                <span className="rate-monthly-diff">−${offerSavings.toLocaleString('en-US')}</span>
              )}
            </div>
            <strong className="rate-monthly-value is-offer">{fmtMonthly(offerMonthly)}</strong>
          </div>
        ) : (
          <div className="rate-monthly-tile">
            <span className="rate-monthly-label">Similar homes range</span>
            <strong className="rate-monthly-value is-range">
              {insights.estimateLow != null && insights.estimateHigh != null
                ? `${fmtFullPrice(insights.estimateLow)}–${fmtFullPrice(insights.estimateHigh)}`
                : '—'}
            </strong>
          </div>
        )}
      </div>

      <p className="rate-assumptions">
        20% down · {fmtRate(activeRate)} 30-yr loan · property tax &amp; home insurance
        {extras.length > 0 ? ` · ${extras.join(' · ')}` : ''}
      </p>

      <div className="rate-bargain-row">
        <span className={`rate-bargain-pill is-${insights.bargainLevel}`}>
          Bargaining: {insights.bargainLabel}
        </span>
        <p className="rate-bargain-line">{renderBargainLine(listing, insights)}</p>
      </div>

      <div className="rate-rows">
        {(hasOfferTarget || hasMatchTarget) && (
          <div className={`rate-row-box${hasOfferTarget && hasMatchTarget ? ' rate-row-split' : ''}`}>
            {hasOfferTarget && (
              <div className="rate-row-col">
                <span className="rate-row-label">Realistic ask</span>
                <p className="rate-row-text">
                  <strong className="rate-strong">{fmtFullPrice(insights.offerPrice)}</strong>
                  {insights.offerDiscountPct != null && insights.offerDiscountPct > 0 && (
                    <>
                      {' '}
                      <span className="rate-muted">(−{insights.offerDiscountPct.toFixed(1)}%)</span>
                    </>
                  )}
                </p>
                <span className="rate-row-sub">{realisticSub}</span>
              </div>
            )}

            {hasMatchTarget && (
              <div className={`rate-row-col${hasOfferTarget ? ' is-second' : ''}`}>
                <span className="rate-row-label">Match {fmtRate(insights.rateLow)} payment</span>
                <p className="rate-row-text">
                  <strong className="rate-strong">
                    {fmtFullPrice(insights.matchLowRatePrice)}
                  </strong>
                  {insights.matchLowRateDiscountPct != null &&
                    insights.matchLowRateDiscountPct > 0 && (
                      <>
                        {' '}
                        <span className="rate-muted">
                          (−{insights.matchLowRateDiscountPct.toFixed(1)}%)
                        </span>
                      </>
                    )}
                </p>
                <span className="rate-row-sub">
                  Keeps payment at {fmtMonthly(insights.monthlyLowRate)} at{' '}
                  {fmtRate(insights.rateNow)}
                </span>
              </div>
            )}
          </div>
        )}

        <div className="rate-row-box">
          <div className="rate-row-head">
            <span className="rate-row-label">Seller rate help</span>
            {insights.creditMonthlySave > 0 && (
              <span className="rate-row-save">Saves ~{fmtMonthly(insights.creditMonthlySave)}</span>
            )}
          </div>
          <p className="rate-row-text">
            Ask for <strong className="rate-strong">{fmtFullPrice(insights.sellerCredit)}</strong>{' '}
            credit → lowers loan rate to{' '}
            <strong className="rate-strong">{fmtRate(insights.loweredRate)}</strong>
          </p>
        </div>

        {insights.estimateLow != null && insights.estimateHigh != null && (
          <div className="rate-row-box">
            <div className="rate-row-head">
              <span className="rate-row-label">Similar homes range</span>
              <strong className="rate-strong rate-row-range">
                {fmtFullPrice(insights.estimateLow)} – {fmtFullPrice(insights.estimateHigh)}
              </strong>
            </div>
            <p className="rate-row-sub">Assumes average condition — online data can&apos;t confirm.</p>
          </div>
        )}

        <div className={`rate-row-box${hasRefi ? ' rate-row-split' : ''}`}>
          <div className="rate-row-col">
            <span className="rate-row-label">CA tax lock</span>
            <p className="rate-row-text">
              {insights.prop13AnnualSave != null &&
              insights.prop13AnnualSave >= 100 &&
              insights.offerPrice != null ? (
                <>
                  <strong className="rate-strong">
                    ~{fmtFullPrice(insights.prop13AnnualSave)}/yr
                  </strong>{' '}
                  saved at {fmtCompactPrice(insights.offerPrice)} price
                </>
              ) : (
                'Locks yearly property tax to your purchase price'
              )}
            </p>
          </div>

          {hasRefi && (
            <div className="rate-row-col is-second">
              <span className="rate-row-label">Refi later at {fmtRate(insights.rateLow)}</span>
              <p className="rate-row-text">
                Saves <strong className="rate-strong">~{fmtMonthly(insights.refiMonthlySave)}</strong>
              </p>
            </div>
          )}
        </div>

        {hasRent && (
          <div className="rate-row-box rate-rent-box">
            <div className="rate-row-head">
              <span className="rate-row-label">
                {insights.rentIsRoughGuess ? 'If you rent it out (rough guess)' : 'If you rent it out'}
              </span>
              {insights.breakevenRate != null && (
                <span className="rate-row-breakeven">
                  Breaks even under{' '}
                  <strong className="rate-strong">{fmtRate(insights.breakevenRate)}</strong>
                </span>
              )}
            </div>

            <div className={`rate-rent-grid${hasBothRents ? '' : ' is-single'}`}>
              {insights.rentHouse != null && (
                <div className="rate-rent-col">
                  <span className="rate-rent-sub">Main house</span>
                  <strong className="rate-strong rate-rent-val">
                    {insights.rentHouseLow != null && insights.rentHouseHigh != null
                      ? `${fmtFullPrice(insights.rentHouseLow)}–${fmtMonthly(insights.rentHouseHigh)}`
                      : `~${fmtMonthly(insights.rentHouse)}`}
                  </strong>
                </div>
              )}

              {insights.rentAdu != null && (
                <div className="rate-rent-col">
                  <span className="rate-rent-sub">Backyard ADU</span>
                  <strong className="rate-strong rate-rent-val">~{fmtMonthly(insights.rentAdu)}</strong>
                </div>
              )}
            </div>

            {showRentFooter && (
              <div className="rate-rent-footer">
                {activeNetWithAdu != null && (
                  <p className="rate-row-text">
                    {activeNetWithAdu > 0 ? (
                      <>
                        Net out of pocket:{' '}
                        <strong className="rate-strong">~{fmtMonthly(activeNetWithAdu)}</strong>
                      </>
                    ) : activeNetWithAdu === 0 ? (
                      <>
                        Net cash flow:{' '}
                        <strong className="rate-strong is-positive">Breaks even ($0/mo)</strong>
                      </>
                    ) : (
                      <>
                        Net cash flow:{' '}
                        <strong className="rate-strong is-positive">
                          +{fmtMonthly(Math.abs(activeNetWithAdu))} left over
                        </strong>
                      </>
                    )}
                  </p>
                )}

                {hasAduLoanNote && insights.aduBuildCost != null && activeAduLoan != null ? (
                  <p className="rate-row-sub">
                    Includes ~{fmtMonthly(activeAduLoan)} ADU loan (
                    {fmtCompactPrice(insights.aduBuildCost)} build, 30-yr at {fmtRate(activeRate)}) ·
                    ADU = backyard rental unit
                  </p>
                ) : insights.rentAdu != null ? (
                  <p className="rate-row-sub">ADU = backyard rental unit</p>
                ) : null}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
