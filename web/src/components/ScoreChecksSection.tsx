import { useMemo } from 'react';
import type { GradeListing } from '@/types/listing';
import { useAppState } from '@/context/AppStateContext';
import { gradeColorVar, gradeKey, gradeWord } from '@/lib/format';
import { buildCheckRows, computeScoreCapInfo } from '@/components/allhomes/plainText';
import { AlertTriangleIcon, ArrowRightIcon } from '@/components/Icons';
import './ScoreChecksSection.css';

export interface ScoreChecksSectionProps {
  listing: GradeListing;
  compact?: boolean;
}

export function ScoreChecksSection({ listing, compact = false }: ScoreChecksSectionProps) {
  const { openHowScoring } = useAppState();
  const checks = useMemo(() => buildCheckRows(listing), [listing]);
  const capInfo = useMemo(() => computeScoreCapInfo(listing), [listing]);
  const isUnscored = listing.score == null;

  const headingText = isUnscored
    ? 'Score checks'
    : `How it got ${listing.score} out of 100`;

  const subtitleText = isUnscored
    ? 'Fewer than 3 normal nearby home sales within 1 mile in the past year'
    : 'Seven checks totaling 100% · Higher out of 100 is always better';

  return (
    <section
      className={`score-checks${compact ? ' is-compact' : ''}`}
      aria-label={headingText}
    >
      <div className="score-checks-head">
        <div className="score-checks-title-group">
          <h3 className="score-checks-title">{headingText}</h3>
          <p className="score-checks-sub">{subtitleText}</p>
        </div>
        <button
          type="button"
          className="score-checks-guide-btn"
          onClick={openHowScoring}
        >
          <span>How scores work</span>
          <ArrowRightIcon size={13} />
        </button>
      </div>

      {capInfo && (
        <div className="score-cap-banner" role="note">
          <AlertTriangleIcon size={17} className="score-cap-icon" />
          <p className="score-cap-copy">
            <strong>
              Overall score held to {capInfo.score} {capInfo.gradeLabel}:
            </strong>{' '}
            The 7 checks below add up to {capInfo.rawWeighted}, <strong>but</strong> homes{' '}
            {capInfo.reason} are capped at {capInfo.score} {capInfo.gradeLabel} because major
            location or safety issues are hard to fix later.
          </p>
        </div>
      )}

      <ul className="score-checks-list">
        {checks.map((check) => {
          const fillWidth = check.score != null ? Math.max(0, Math.min(100, check.score)) : 0;
          const gKey = gradeKey(check.score);
          const gWord = check.score != null ? gradeWord(check.score) : 'No data';

          return (
            <li key={check.key} className="score-check-card">
              <div className="score-check-top">
                <div className="score-check-label-wrap">
                  <strong className="score-check-title">{check.label}</strong>
                  <span className="score-check-weight">
                    {compact ? check.weight : check.weightLabel}
                  </span>
                </div>
                <span className={`score-check-badge grade-fill-${gKey}`}>
                  {check.score != null ? `${check.score} ${gWord}` : '— No data'}
                </span>
              </div>

              {!compact && <p className="score-check-subtitle">{check.subtitle}</p>}

              <span className="score-check-track" aria-hidden="true">
                <span
                  className="score-check-fill"
                  style={{
                    width: `${fillWidth}%`,
                    backgroundColor: gradeColorVar(check.score),
                  }}
                />
              </span>

              <p className="score-check-reason">{check.reason}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
