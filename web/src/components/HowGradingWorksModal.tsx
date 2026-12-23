import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAppState } from '@/context/AppStateContext';
import { CHECK_META } from '@/components/allhomes/plainText';
import { AlertTriangleIcon, CloseIcon, InfoIcon } from '@/components/Icons';
import './HowGradingWorksModal.css';

const GRADE_GUIDE = [
  {
    key: 'excellent',
    range: '85+',
    word: 'Excellent',
    copy: 'Strong price compared to nearby sales and a clean, easy-to-resell spot.',
  },
  {
    key: 'good',
    range: '70–84',
    word: 'Good',
    copy: 'Solid deal worth touring in person.',
  },
  {
    key: 'fair',
    range: '55–69',
    word: 'Fair',
    copy: 'Normal price or a trade-off you should inspect closely.',
  },
  {
    key: 'weak',
    range: '40–54',
    word: 'Weak',
    copy: 'Overpriced or sitting on a tough trade-off.',
  },
  {
    key: 'avoid',
    range: 'Under 40',
    word: 'Avoid',
    copy: 'Major location, safety, or pricing red flag.',
  },
] as const;

export function HowGradingWorksModal() {
  const { howScoringOpen, closeHowScoring } = useAppState();

  useEffect(() => {
    if (!howScoringOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeHowScoring();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [closeHowScoring, howScoringOpen]);

  if (!howScoringOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="how-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="how-modal-title"
      onClick={closeHowScoring}
    >
      <div className="how-modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="how-modal-head">
          <div className="how-modal-head-copy">
            <div className="how-modal-eyebrow">
              <InfoIcon size={15} />
              <span>45-second plain-English guide</span>
            </div>
            <h2 id="how-modal-title">How scores work</h2>
          </div>
          <button
            type="button"
            className="how-modal-close"
            onClick={closeHowScoring}
            aria-label="Close guide"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="how-modal-scroll">
          {/* Step 1: Grades, safety caps, and too cheap to trust */}
          <section className="how-step">
            <div className="how-step-head">
              <span className="how-step-num">1</span>
              <h3>What the 5 grades mean &amp; why bad locations get capped</h3>
            </div>
            <p className="how-step-lead">
              Every home gets a 0–100 score. Higher out of 100 is always better.
            </p>
            <ul className="how-grade-list">
              {GRADE_GUIDE.map((item) => (
                <li key={item.key} className="how-grade-row">
                  <span className={`how-grade-chip grade-fill-${item.key}`}>
                    {item.range} {item.word}
                  </span>
                  <span className="how-grade-copy">{item.copy}</span>
                </li>
              ))}
            </ul>
            <div className="how-callout is-caution">
              <InfoIcon size={16} className="how-callout-icon" />
              <div className="how-callout-copy">
                <p>
                  <strong>Priced low — ask why (22%+ &amp; $260K+ below estimate):</strong> A calm
                  heads-up. The home could be priced low to spark a bidding war, have a dated
                  interior needing remodel work, or have a catch — ask the agent. It does not
                  penalize the price score and stays visible when you hide extreme discounts.
                </p>
              </div>
            </div>
            <div className="how-callout">
              <AlertTriangleIcon size={16} className="how-callout-icon" />
              <div className="how-callout-copy">
                <p>
                  <strong>Safety &amp; location caps:</strong> Some issues cannot be remodeled away
                  (mandatory flood insurance, or sitting right next to a freeway, oil well, train
                  tracks, or high-voltage power towers). Those homes are capped so a low price never
                  hides a permanent problem.
                </p>
                <p>
                  <strong>Too cheap to trust (30%+ &amp; $400K+ below estimate):</strong> Stronger
                  red warning. Extreme discounts usually hide major damage, leased land, unpermitted
                  work, or a title/tenant catch — the price score tapers toward 55, and you can hide
                  these with the filter.
                </p>
              </div>
            </div>
          </section>

          {/* Step 2: The 7 checks */}
          <section className="how-step">
            <div className="how-step-head">
              <span className="how-step-num">2</span>
              <h3>The 7 checks on every home card (100% total)</h3>
            </div>
            <ul className="how-checks-list">
              {CHECK_META.map((check) => (
                <li key={check.key} className="how-check-item">
                  <div className="how-check-top">
                    <strong>{check.label}</strong>
                    <span className="how-check-weight">{check.weightLabel}</span>
                  </div>
                  <p>{check.subtitle}</p>
                </li>
              ))}
            </ul>
            <p className="how-step-note">
              <strong>Schools, parks &amp; everyday shops:</strong> Each home is scored on its
              exact assigned Elementary, Middle, and High school ratings, neighborhood homeowner %,
              walkable parks, and a quick 0.2–1.2 mile trip to supermarkets and shopping centers.
              Backing directly onto a strip-mall parking lot or industrial warehouse lowers the
              score because noise, lights, and truck traffic hurt resale.
            </p>
            <p className="how-step-note">
              If fewer than 3 normal nearby home sales (skipping foreclosures and family hand-offs)
              closed within 1 mile in the past year, we show{' '}
              <strong>Not enough nearby sales to grade</strong> instead of guessing.
            </p>
          </section>

          {/* Step 3: High vs. low loan rates & bargaining */}
          <section className="how-step">
            <div className="how-step-head">
              <span className="how-step-num">3</span>
              <h3>How to use high vs. low loan rates to bargain</h3>
            </div>
            <ul className="how-bullet-list">
              <li>
                <strong>Worth about / Offer about:</strong> <em>Worth about</em> is what nearby
                sales suggest the home is worth; <em>Offer about</em> is a smart starting offer.{' '}
                <strong>Similar homes point to</strong> is the price range nearby sales suggest. It
                assumes average condition, which online data can&apos;t confirm.
              </li>
              <li>
                <strong>Ask for seller rate help, not just a price cut:</strong> Asking the seller
                to put <strong>$15,000</strong> toward lowering your loan rate can save about{' '}
                <strong>~$350/mo</strong> — roughly 3× more monthly relief than knocking $15,000 off
                the price (~$100/mo).
              </li>
              <li>
                <strong>Date the rate, keep the lower price:</strong> In California, your yearly
                property tax stays locked to the lower price you buy at today, even if you refinance
                when loan rates drop later.
              </li>
            </ul>
          </section>

          {/* Step 4: What the score cannot see */}
          <section className="how-step">
            <div className="how-step-head">
              <span className="how-step-num">4</span>
              <h3>What our score cannot see (check on your tour)</h3>
            </div>
            <ul className="how-bullet-list">
              <li>
                <strong>Inside condition:</strong> Roof age, AC, electrical panel, plumbing,
                kitchen, and bathrooms.
              </li>
              <li>
                <strong>City permits:</strong> Verify permits on any added rooms, patio enclosures,
                or garage conversions.
              </li>
              <li>
                <strong>Underground utility rules:</strong> Check for hidden underground pipe or
                wire rules on the property paperwork before planning a backyard unit (ADU — a small
                second home in the yard you can rent out).
              </li>
            </ul>
          </section>
        </div>

        <div className="how-modal-foot">
          <button type="button" className="how-modal-done" onClick={closeHowScoring}>
            Got it
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
