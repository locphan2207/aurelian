import { useEffect, useMemo, useState } from 'react';
import { useAppState } from '@/context/AppStateContext';
import type { GradeListing } from '@/types/listing';
import {
  computeFreeYard,
  fmtFullPrice,
  fmtMonthly,
  fmtShortPrice,
  gradeColorVar,
  gradeKey,
  gradeWord,
  listingSourceLabel,
  PRICE_FLAG_COPY,
  resolvePriceFlag,
  vsEstimatePct,
} from '@/lib/format';
import { computeRateInsights, type RateInsights, type RateMode } from '@/lib/rates';
import {
  buildResaleRepairComparison,
  CONDITION_CLUE_WORDS,
  formatRepairRange,
  getConditionDisplay,
  REPAIR_CONFIG,
  REPAIR_DISCLAIMER,
  resolveRepairRanges,
} from '@/lib/repairs';
import { CHECK_META } from '@/components/allhomes/plainText';
import {
  AlertTriangleIcon,
  CloseIcon,
  ExternalLinkIcon,
  InfoIcon,
  MapIcon,
  PlusIcon,
} from '@/components/Icons';
import { getListingTags, getPlainChecks } from '@/components/swipe/listingHelpers';
import './CompareModal.css';

interface BestIndexes {
  score: number | null;
  asking: number | null;
  monthly: number | null;
  freeYard: number | null;
  vsUnder: number | null;
}

function computeBestIndexes(
  items: GradeListing[],
  insightsByItem: RateInsights[],
  rateMode: RateMode,
): BestIndexes {
  if (items.length < 2) {
    return { score: null, asking: null, monthly: null, freeYard: null, vsUnder: null };
  }

  const bestMax = (vals: Array<number | null>): number | null => {
    let bestVal = -Infinity;
    let bestIdx: number | null = null;
    let countValid = 0;
    let allEqual = true;
    let firstValid: number | null = null;
    vals.forEach((v, i) => {
      if (v == null) return;
      countValid += 1;
      if (firstValid == null) firstValid = v;
      else if (v !== firstValid) allEqual = false;
      if (v > bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    });
    return countValid >= 2 && !allEqual ? bestIdx : null;
  };

  const bestMin = (vals: Array<number | null>): number | null => {
    let bestVal = Infinity;
    let bestIdx: number | null = null;
    let countValid = 0;
    let allEqual = true;
    let firstValid: number | null = null;
    vals.forEach((v, i) => {
      if (v == null || v <= 0) return;
      countValid += 1;
      if (firstValid == null) firstValid = v;
      else if (v !== firstValid) allEqual = false;
      if (v < bestVal) {
        bestVal = v;
        bestIdx = i;
      }
    });
    return countValid >= 2 && !allEqual ? bestIdx : null;
  };

  const vsSigned = items.map((item) => {
    if (resolvePriceFlag(item) === 'too_cheap') return null;
    const vs = vsEstimatePct(item.asking, item.estimate);
    return vs ? vs.signedPct : null;
  });

  const monthlyVals = insightsByItem.map((ins) =>
    rateMode === 'now' ? ins.monthlyNow : ins.monthlyLowRate,
  );

  return {
    score: bestMax(items.map((i) => i.score)),
    asking: bestMin(items.map((i) => i.asking)),
    monthly: bestMin(monthlyVals),
    freeYard: bestMax(items.map((i) => computeFreeYard(i))),
    vsUnder: bestMax(vsSigned),
  };
}

export function CompareModal() {
  const {
    listings,
    compareIds,
    savedIds,
    toggleCompare,
    clearCompare,
    showCompare,
    setShowCompare,
    setSelectedId,
    setActiveTab,
  } = useAppState();

  const [rateMode, setRateMode] = useState<RateMode>('now');

  useEffect(() => {
    if (!showCompare) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setShowCompare(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [setShowCompare, showCompare]);

  const byId = useMemo(
    () => new Map(listings.map((item) => [item.id, item])),
    [listings],
  );

  const savedListings = useMemo(
    () =>
      [...savedIds]
        .reverse()
        .map((id) => byId.get(id))
        .filter((item): item is GradeListing => Boolean(item)),
    [byId, savedIds],
  );

  // Active columns: if compareIds has 2+, use compareIds (max 3);
  // if compareIds has < 2, supplement from savedListings up to 3.
  const activeIds = useMemo(() => {
    const validExplicit = compareIds.filter((id) => byId.has(id)).slice(0, 3);
    if (validExplicit.length >= 2) return validExplicit;
    const merged = [...validExplicit];
    for (const saved of savedListings) {
      if (merged.length >= 3) break;
      if (!merged.includes(saved.id)) {
        merged.push(saved.id);
      }
    }
    return merged;
  }, [byId, compareIds, savedListings]);

  const items = useMemo(
    () =>
      activeIds
        .map((id) => byId.get(id))
        .filter((item): item is GradeListing => Boolean(item)),
    [activeIds, byId],
  );

  const insightsByItem = useMemo(
    () => items.map((item) => computeRateInsights(item)),
    [items],
  );

  const best = useMemo(
    () => computeBestIndexes(items, insightsByItem, rateMode),
    [items, insightsByItem, rateMode],
  );
  const checksByItem = useMemo(() => items.map((item) => getPlainChecks(item)), [items]);

  const handleRemoveColumn = (idToRemove: string) => {
    const remaining = activeIds.filter((id) => id !== idToRemove);
    if (compareIds.includes(idToRemove)) {
      toggleCompare(idToRemove);
      // Ensure remaining columns stay explicit if we were supplementing.
      for (const id of remaining) {
        if (!compareIds.includes(id)) {
          toggleCompare(id);
        }
      }
    } else {
      // We were showing fallback savedIds; materialize remaining into compareIds.
      for (const id of remaining) {
        if (!compareIds.includes(id)) {
          toggleCompare(id);
        }
      }
    }
  };

  const handleToggleSavedInCompare = (id: string) => {
    if (activeIds.includes(id)) {
      handleRemoveColumn(id);
      return;
    }
    // Materialize activeIds first if compareIds was empty/partial so user adds smoothly.
    if (compareIds.length < activeIds.length) {
      const nextIds = activeIds.length >= 3 ? [...activeIds.slice(1), id] : [...activeIds, id];
      for (const existing of compareIds) {
        if (!nextIds.includes(existing)) toggleCompare(existing);
      }
      for (const target of nextIds) {
        if (!compareIds.includes(target)) toggleCompare(target);
      }
      return;
    }
    toggleCompare(id);
  };

  if (!showCompare) return null;

  return (
    <div
      className="compare-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-modal-title"
      onClick={() => setShowCompare(false)}
    >
      <div className="compare-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="compare-head">
          <div className="compare-head-copy">
            <h2 id="compare-modal-title">Compare homes</h2>
            <p>
              {items.length >= 2
                ? `Comparing ${items.length} homes side by side`
                : 'Pick 2 or 3 saved homes to compare side by side'}
            </p>
          </div>
          <div className="compare-head-actions">
            <div className="compare-rate-toggle" role="group" aria-label="Loan rate scenario">
              <button
                type="button"
                className={`compare-rate-btn${rateMode === 'now' ? ' is-active' : ''}`}
                aria-pressed={rateMode === 'now'}
                onClick={() => setRateMode('now')}
              >
                Today
              </button>
              <button
                type="button"
                className={`compare-rate-btn${rateMode === 'low' ? ' is-active' : ''}`}
                aria-pressed={rateMode === 'low'}
                onClick={() => setRateMode('low')}
              >
                Low rate 5.5%
              </button>
            </div>
            {compareIds.length > 0 && (
              <button type="button" className="compare-clear" onClick={clearCompare}>
                Clear selection
              </button>
            )}
            <button
              type="button"
              className="compare-close"
              onClick={() => setShowCompare(false)}
              aria-label="Close compare view"
            >
              <CloseIcon size={18} />
            </button>
          </div>
        </div>

        {/* Saved home picker strip when user has saved homes to swap in/out */}
        {savedListings.length > 0 && (
          <div className="compare-picker" aria-label="Pick saved homes to compare">
            <span className="compare-picker-label">Your saved homes (pick up to 3):</span>
            <div className="compare-picker-pills">
              {savedListings.map((home) => {
                const selected = activeIds.includes(home.id);
                const gKey = gradeKey(home.score);
                return (
                  <button
                    key={home.id}
                    type="button"
                    className={`compare-pick-pill${selected ? ' is-selected' : ''}`}
                    aria-pressed={selected}
                    onClick={() => handleToggleSavedInCompare(home.id)}
                  >
                    <span className={`compare-pick-chip grade-fill-${gKey}`}>
                      {home.score != null ? home.score : '—'}
                    </span>
                    <span className="compare-pick-addr fit">{home.address}</span>
                    <span className="compare-pick-price">{fmtShortPrice(home.asking)}</span>
                    {!selected && <PlusIcon size={14} />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <div className="compare-empty-box">
            <p>
              No homes selected yet. Save 2 or 3 homes from New for you or All homes to compare
              their price, yard space, and check scores side by side.
            </p>
          </div>
        ) : (
          <div className="compare-scroll">
            <table className="compare-table">
              <thead>
                <tr>
                  <th scope="col" className="compare-row-label">
                    Home
                  </th>
                  {items.map((item, colIdx) => {
                    const gKey = gradeKey(item.score);
                    return (
                      <th key={item.id} scope="col" className="compare-col-head">
                        <div className={`compare-col-art grade-art-${gKey}`}>
                          <div className="compare-col-score">
                            <strong>{item.score != null ? item.score : '—'}</strong>
                            <span>{gradeWord(item.score)}</span>
                          </div>
                          {best.score === colIdx && (
                            <span className="compare-top-badge">Highest score</span>
                          )}
                          <button
                            type="button"
                            className="compare-col-remove"
                            onClick={() => handleRemoveColumn(item.id)}
                            aria-label={`Remove ${item.address} from compare`}
                            title="Remove from compare"
                          >
                            <CloseIcon size={15} />
                          </button>
                        </div>
                        <div className="compare-col-title">
                          <strong className="fit">{item.address}</strong>
                          <span className="fit">
                            {item.city} · {item.type}
                          </span>
                        </div>
                      </th>
                    );
                  })}
                </tr>
              </thead>

              <tbody>
                <tr>
                  <th scope="row" className="compare-row-label">
                    Asking price
                  </th>
                  {items.map((item, idx) => (
                    <td key={item.id} className={best.asking === idx ? 'is-best' : undefined}>
                      <div className="compare-metric-cell">
                        <strong className="compare-big-num">{fmtFullPrice(item.asking)}</strong>
                        {best.asking === idx && <span className="compare-best-pill">Lowest</span>}
                      </div>
                    </td>
                  ))}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Worth about
                  </th>
                  {items.map((item) => (
                    <td key={item.id}>
                      <div className="compare-stack-cell">
                        <strong>{fmtFullPrice(item.estimate)}</strong>
                        <span className="compare-sub-text">
                          {item.estimate != null
                            ? `${item.comps_used} nearby sales`
                            : 'Fewer than 3 nearby sales'}
                        </span>
                      </div>
                    </td>
                  ))}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Vs estimate
                  </th>
                  {items.map((item, idx) => {
                    const vs = vsEstimatePct(item.asking, item.estimate);
                    const priceFlag = resolvePriceFlag(item);
                    return (
                      <td key={item.id} className={best.vsUnder === idx ? 'is-best' : undefined}>
                        {!vs ? (
                          <span className="compare-sub-text">—</span>
                        ) : priceFlag === 'too_cheap' ? (
                          <span className="compare-vs is-problem">
                            <AlertTriangleIcon size={14} />
                            <span>{vs.pct}% under: too cheap?</span>
                          </span>
                        ) : priceFlag === 'low' ? (
                          <span className="compare-vs is-caution">
                            <InfoIcon size={14} />
                            <span>{vs.pct}% under · priced low</span>
                          </span>
                        ) : vs.direction === 'under' ? (
                          <span className="compare-vs is-under">{vs.label}</span>
                        ) : vs.direction === 'over' ? (
                          <span className="compare-vs is-problem">{vs.label}</span>
                        ) : (
                          <span className="compare-vs is-neutral">At estimate</span>
                        )}
                      </td>
                    );
                  })}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Suggested offer
                  </th>
                  {items.map((item, idx) => {
                    const ins = insightsByItem[idx];
                    return (
                      <td key={item.id}>
                        <div className="compare-stack-cell">
                          <strong className="compare-offer-num">{fmtFullPrice(item.offer)}</strong>
                          {ins.estimateLow != null && ins.estimateHigh != null && (
                            <span className="compare-sub-text">
                              Similar homes: {fmtFullPrice(ins.estimateLow)}–
                              {fmtFullPrice(ins.estimateHigh)}. Assumes average condition. Online
                              data can&apos;t confirm it.
                            </span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Monthly cost
                    <em className="compare-weight">
                      {rateMode === 'now' ? 'Today rate' : '5.5% rate'}
                    </em>
                  </th>
                  {items.map((item, idx) => {
                    const ins = insightsByItem[idx];
                    const monthly = rateMode === 'now' ? ins.monthlyNow : ins.monthlyLowRate;
                    return (
                      <td key={item.id} className={best.monthly === idx ? 'is-best' : undefined}>
                        <div className="compare-metric-cell">
                          <strong>{fmtMonthly(monthly)}</strong>
                          {best.monthly === idx && <span className="compare-best-pill">Lowest</span>}
                        </div>
                        {item.hoa ? (
                          <span className="compare-sub-text">Includes ${item.hoa}/mo HOA</span>
                        ) : null}
                      </td>
                    );
                  })}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Room to bargain
                  </th>
                  {items.map((item, idx) => {
                    const ins = insightsByItem[idx];
                    return (
                      <td key={item.id}>
                        <div className="compare-stack-cell">
                          <span className={`compare-bargain-pill is-${ins.bargainLevel}`}>
                            {ins.bargainLabel}
                          </span>
                          <span className="compare-sub-text">{ins.bargainNote}</span>
                        </div>
                      </td>
                    );
                  })}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Condition
                  </th>
                  {items.map((item) => {
                    const cond = getConditionDisplay(item);
                    return (
                      <td key={item.id}>
                        <div className="compare-stack-cell">
                          <strong>{cond.label}</strong>
                          <span className="compare-sub-text">
                            {cond.status === 'unknown'
                              ? `Check listing for ${CONDITION_CLUE_WORDS.map((w) => `"${w}"`).join(', ')}.`
                              : cond.quote
                                ? `"${cond.quote}"`
                                : 'From listing wording'}
                          </span>
                        </div>
                      </td>
                    );
                  })}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Rough repair cost
                    <em className="compare-weight">Not a quote</em>
                  </th>
                  {items.map((item) => {
                    const ranges = resolveRepairRanges(item);
                    const comparison = buildResaleRepairComparison(ranges, item.nearby_resales);
                    const cond = getConditionDisplay(item);
                    return (
                      <td key={item.id}>
                        {ranges ? (
                          <div className="compare-stack-cell">
                            <span>
                              {REPAIR_CONFIG.jobs.light_update.label}:{' '}
                              <strong>{formatRepairRange(ranges.lightLow, ranges.lightHigh)}</strong>
                            </span>
                            <span>
                              {REPAIR_CONFIG.jobs.mid_range.label}:{' '}
                              <strong>{formatRepairRange(ranges.midLow, ranges.midHigh)}</strong>
                            </span>
                            <span className="compare-sub-text">{REPAIR_DISCLAIMER}</span>
                            {comparison && <span className="compare-sub-text">{comparison}</span>}
                          </div>
                        ) : (
                          <span className="compare-sub-text">
                            {cond.status === 'remodeled'
                              ? 'Not shown (listing says remodeled)'
                              : 'Size unavailable'}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Home size
                  </th>
                  {items.map((item) => (
                    <td key={item.id}>
                      <div className="compare-stack-cell">
                        <strong>
                          {item.beds != null ? `${item.beds} bd` : '—'} ·{' '}
                          {item.baths != null ? `${item.baths} ba` : '—'}
                        </strong>
                        <span className="compare-sub-text">
                          {item.sqft != null ? `${item.sqft.toLocaleString('en-US')} sq ft` : '—'}
                          {item.built != null ? ` · built ${item.built}` : ''}
                        </span>
                      </div>
                    </td>
                  ))}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Open yard &amp; est. rent
                  </th>
                  {items.map((item, idx) => {
                    const freeYard = computeFreeYard(item);
                    const ins = insightsByItem[idx];
                    return (
                      <td key={item.id} className={best.freeYard === idx ? 'is-best' : undefined}>
                        <div className="compare-metric-cell">
                          <strong>
                            {freeYard != null
                              ? `${Math.max(0, freeYard).toLocaleString('en-US')} sq ft`
                              : 'Shared / none'}
                          </strong>
                          {best.freeYard === idx && (
                            <span className="compare-best-pill">Most space</span>
                          )}
                        </div>
                        {freeYard != null && freeYard >= 2500 && (
                          <span className="compare-sub-text">Room for a backyard unit (ADU)</span>
                        )}
                        {(ins.rentHouse != null || ins.rentAdu != null) && (
                          <span className="compare-sub-text">
                            {ins.rentIsRoughGuess ? 'Rent (rough guess): ' : 'Est. rent: '}
                            {ins.rentHouseLow != null && ins.rentHouseHigh != null
                              ? `${fmtFullPrice(ins.rentHouseLow)}–${fmtMonthly(ins.rentHouseHigh)}`
                              : ins.rentHouse != null
                                ? fmtMonthly(ins.rentHouse)
                                : ''}
                            {ins.rentHouse != null && ins.rentAdu != null ? ' + ' : ''}
                            {ins.rentAdu != null ? `${fmtMonthly(ins.rentAdu)} backyard unit` : ''}
                            {ins.rentAdu != null && ins.aduBuildCost != null
                              ? ` (assumes borrowing ${fmtFullPrice(ins.aduBuildCost)} at ${
                                  rateMode === 'now' ? `${ins.rateNow}%` : `${ins.rateLow}%`
                                }: ~${fmtMonthly(
                                  rateMode === 'now' ? ins.aduLoanMonthlyNow : ins.aduLoanMonthlyLow,
                                )} ADU loan)`
                              : ''}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>

                {/* Seven weighted checks (canonical positive titles + score + gradeWord) */}
                {CHECK_META.map((meta, metaIdx) => (
                  <tr key={meta.key}>
                    <th scope="row" className="compare-row-label">
                      <span>
                        {meta.label} ({meta.weight})
                      </span>
                    </th>
                    {items.map((item, colIdx) => {
                      const check = checksByItem[colIdx][metaIdx];
                      const gKey = gradeKey(check.score);
                      const gWord = check.score != null ? gradeWord(check.score) : 'No data';
                      return (
                        <td key={item.id}>
                          <div className="compare-check-cell">
                            <div className="compare-check-top">
                              <span className="compare-check-track" aria-hidden="true">
                                <span
                                  style={{
                                    width:
                                      check.score != null
                                        ? `${Math.max(0, Math.min(100, check.score))}%`
                                        : '0%',
                                    backgroundColor: gradeColorVar(check.score),
                                  }}
                                />
                              </span>
                              <span className={`compare-check-badge grade-fill-${gKey}`}>
                                {check.score != null ? `${check.score} ${gWord}` : '— No data'}
                              </span>
                            </div>
                            <span className="compare-sub-text">{check.reason}</span>
                          </div>
                        </td>
                      );
                    })}
                  </tr>
                ))}

                <tr>
                  <th scope="row" className="compare-row-label">
                    Tags
                  </th>
                  {items.map((item) => {
                    const tags = getListingTags(item);
                    const priceFlag = resolvePriceFlag(item);
                    return (
                      <td key={item.id}>
                        <div className="compare-tags">
                          {priceFlag === 'too_cheap' && (
                            <span className="compare-tag is-warn">
                              {PRICE_FLAG_COPY.too_cheap.heading}
                            </span>
                          )}
                          {priceFlag === 'low' && (
                            <span className="compare-tag is-caution">
                              {PRICE_FLAG_COPY.low.heading}
                            </span>
                          )}
                          {tags.map((tag) => (
                            <span key={tag.label} className={`compare-tag is-${tag.variant}`}>
                              {tag.label}
                            </span>
                          ))}
                          {!priceFlag && tags.length === 0 && (
                            <span className="compare-sub-text">No special flags</span>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>

                <tr>
                  <th scope="row" className="compare-row-label">
                    Listing
                  </th>
                  {items.map((item) => (
                    <td key={item.id}>
                      <div className="compare-col-actions">
                        {item.url ? (
                          <a
                            className="compare-open-btn"
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            <span>{listingSourceLabel(item.url)}</span>
                            <ExternalLinkIcon size={14} />
                          </a>
                        ) : (
                          <button type="button" className="compare-open-btn" disabled>
                            Link unavailable
                          </button>
                        )}
                        <button
                          type="button"
                          className="compare-map-btn"
                          onClick={() => {
                            setSelectedId(item.id);
                            setShowCompare(false);
                            setActiveTab('map');
                          }}
                        >
                          <MapIcon size={15} />
                          <span>Map</span>
                        </button>
                      </div>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
