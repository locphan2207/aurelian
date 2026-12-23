import { useMemo } from 'react';
import type { GradeListing } from '@/types/listing';
import {
  buildResaleRepairComparison,
  CONDITION_CLUE_WORDS,
  formatRepairRange,
  getConditionDisplay,
  REPAIR_CONFIG,
  REPAIR_DISCLAIMER,
  resolveRepairRanges,
} from '@/lib/repairs';
import './ConditionRepairsCard.css';

export interface ConditionRepairsCardProps {
  listing: GradeListing;
}

export function ConditionRepairsCard({ listing }: ConditionRepairsCardProps) {
  const condition = useMemo(() => getConditionDisplay(listing), [listing]);
  const repairRanges = useMemo(() => resolveRepairRanges(listing), [listing]);
  const resaleComparison = useMemo(
    () => buildResaleRepairComparison(repairRanges, listing.nearby_resales),
    [repairRanges, listing.nearby_resales],
  );

  return (
    <section
      className="condition-repairs-card"
      aria-label="Condition and rough repair cost"
    >
      <div className="condition-repairs-head">
        <span className="condition-repairs-title">Condition &amp; rough repair cost</span>
        <span className={`condition-status-pill is-${condition.status}`}>
          {condition.label}
        </span>
      </div>

      {condition.status === 'unknown' ? (
        <p className="condition-clues-copy">
          Online data does not say what shape the inside is in. When you open the listing, look
          for words like{' '}
          {CONDITION_CLUE_WORDS.map((word, idx) => (
            <span key={word}>
              {idx > 0 && idx === CONDITION_CLUE_WORDS.length - 1 ? ', or ' : idx > 0 ? ', ' : ''}
              <strong className="condition-clue-word">&ldquo;{word}&rdquo;</strong>
            </span>
          ))}
          .
        </p>
      ) : condition.quote ? (
        <p className="condition-clues-copy">
          Listing wording: <strong className="condition-clue-word">&ldquo;{condition.quote}&rdquo;</strong>
        </p>
      ) : null}

      {repairRanges && (
        <div className="repair-ranges-block">
          <div className="repair-range-row">
            <div className="repair-range-meta">
              <strong className="repair-range-name">{REPAIR_CONFIG.jobs.light_update.label}</strong>
              <span className="repair-range-desc">
                Paint, flooring, fixtures &amp; cosmetic refresh
              </span>
            </div>
            <strong className="repair-range-value">
              {formatRepairRange(repairRanges.lightLow, repairRanges.lightHigh)}
            </strong>
          </div>

          <div className="repair-range-row">
            <div className="repair-range-meta">
              <strong className="repair-range-name">{REPAIR_CONFIG.jobs.mid_range.label}</strong>
              <span className="repair-range-desc">
                New kitchen, baths, flooring &amp; partial electrical/plumbing
              </span>
            </div>
            <strong className="repair-range-value">
              {formatRepairRange(repairRanges.midLow, repairRanges.midHigh)}
            </strong>
          </div>

          <p className="repair-disclaimer">{REPAIR_DISCLAIMER}</p>

          {resaleComparison && (
            <p className="repair-resale-compare">{resaleComparison}</p>
          )}
        </div>
      )}
    </section>
  );
}
