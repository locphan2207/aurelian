import { useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { createPortal } from 'react-dom';
import type { FilterState, GradeKey } from '@/types/listing';
import { CloseIcon, SearchIcon } from '@/components/Icons';
import { formatGradeFilterLabel, MIN_SCORE_OPTIONS } from '@/components/allhomes/plainText';
import './FilterPopover.css';

export interface FilterPopoverProps {
  open: boolean;
  onClose: () => void;
  filters: FilterState;
  setFilters: Dispatch<SetStateAction<FilterState>>;
  onReset: () => void;
  availableCities: string[];
  matchCount: number;
  hasActiveFilters: boolean;
}

const PROPERTY_TYPES = ['House', 'Townhouse'] as const;
const BED_OPTIONS = [null, 2, 3, 4] as const;
const YARD_OPTIONS = [null, 1500, 2500, 3500, 4500] as const;
const GRADE_OPTIONS: readonly GradeKey[] = ['excellent', 'good', 'fair', 'weak', 'avoid'];
const PRICE_PRESETS: readonly { label: string; min: number | null; max: number | null }[] = [
  { label: 'Under $850K', min: null, max: 850_000 },
  { label: 'Under $1M', min: null, max: 1_000_000 },
  { label: 'Under $1.25M', min: null, max: 1_250_000 },
  { label: '$1M+', min: 1_000_000, max: null },
];

function parseOptionalPrice(raw: string): number | null {
  const digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return null;
  const num = Number.parseInt(digits, 10);
  return Number.isNaN(num) ? null : num;
}

export function FilterPopover({
  open,
  onClose,
  filters,
  setFilters,
  onReset,
  availableCities,
  matchCount,
  hasActiveFilters,
}: FilterPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [isMobile, setIsMobile] = useState<boolean>(
    () => typeof window !== 'undefined' && window.innerWidth < 900,
  );

  useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < 900);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    if (!open) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };

    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest('[data-filter-trigger="true"]')) return;
      onClose();
    };

    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [open, onClose]);

  if (!open) return null;

  const toggleCity = (city: string) => {
    setFilters((prev) => ({
      ...prev,
      cities: prev.cities.includes(city)
        ? prev.cities.filter((c) => c !== city)
        : [...prev.cities, city],
    }));
  };

  const toggleType = (type: string) => {
    setFilters((prev) => ({
      ...prev,
      types: prev.types.includes(type)
        ? prev.types.filter((t) => t !== type)
        : [...prev.types, type],
    }));
  };

  const toggleGrade = (grade: GradeKey) => {
    setFilters((prev) => ({
      ...prev,
      grades: prev.grades.includes(grade)
        ? prev.grades.filter((g) => g !== grade)
        : [...prev.grades, grade],
    }));
  };

  const content = (
    <>
      <div className="filter-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        className="filter-popover"
        role="dialog"
        aria-label="Filter homes"
      >
        <div className="filter-popover-head">
          <h2>Filters</h2>
          <button
            type="button"
            className="filter-close-btn"
            onClick={onClose}
            aria-label="Close filters"
          >
            <CloseIcon size={18} />
          </button>
        </div>

        <div className="filter-popover-body">
          <div className="filter-section">
            <label className="filter-label" htmlFor="filter-search-input">
              Address or ZIP
            </label>
            <div className="filter-search-wrap">
              <SearchIcon size={16} />
              <input
                id="filter-search-input"
                type="search"
                className="filter-search-input"
                placeholder="Street name, city, or ZIP"
                value={filters.searchQuery}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, searchQuery: e.target.value }))
                }
              />
            </div>
          </div>

          <div className="filter-section">
            <span className="filter-label">City</span>
            <div className="filter-pills">
              {availableCities.map((city) => {
                const active = filters.cities.includes(city);
                return (
                  <button
                    key={city}
                    type="button"
                    className={`filter-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => toggleCity(city)}
                  >
                    {city}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="filter-section">
            <span className="filter-label">Home type</span>
            <div className="filter-pills">
              {PROPERTY_TYPES.map((type) => {
                const active = filters.types.includes(type);
                return (
                  <button
                    key={type}
                    type="button"
                    className={`filter-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => toggleType(type)}
                  >
                    {type}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="filter-section">
            <span className="filter-label">Asking price</span>
            <div className="filter-pills">
              {PRICE_PRESETS.map((preset) => {
                const active =
                  filters.minPrice === preset.min && filters.maxPrice === preset.max;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    className={`filter-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() =>
                      setFilters((prev) =>
                        active
                          ? { ...prev, minPrice: null, maxPrice: null }
                          : { ...prev, minPrice: preset.min, maxPrice: preset.max },
                      )
                    }
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
            <div className="filter-price-inputs">
              <label className="filter-input-group">
                <span>Min ($)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Any"
                  value={filters.minPrice != null ? String(filters.minPrice) : ''}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      minPrice: parseOptionalPrice(e.target.value),
                    }))
                  }
                />
              </label>
              <label className="filter-input-group">
                <span>Max ($)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="Any"
                  value={filters.maxPrice != null ? String(filters.maxPrice) : ''}
                  onChange={(e) =>
                    setFilters((prev) => ({
                      ...prev,
                      maxPrice: parseOptionalPrice(e.target.value),
                    }))
                  }
                />
              </label>
            </div>
          </div>

          <div className="filter-section">
            <span className="filter-label">Bedrooms</span>
            <div className="filter-pills">
              {BED_OPTIONS.map((beds) => {
                const active = filters.minBeds === beds;
                return (
                  <button
                    key={beds ?? 'any'}
                    type="button"
                    className={`filter-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setFilters((prev) => ({ ...prev, minBeds: beds }))}
                  >
                    {beds == null ? 'Any' : `${beds}+ bd`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="filter-section">
            <span className="filter-label">Minimum free yard (sq ft)</span>
            <div className="filter-pills">
              {YARD_OPTIONS.map((yard) => {
                const active = filters.minFreeYard === yard;
                return (
                  <button
                    key={yard ?? 'any'}
                    type="button"
                    className={`filter-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setFilters((prev) => ({ ...prev, minFreeYard: yard }))}
                  >
                    {yard == null ? 'Any' : `${yard.toLocaleString('en-US')}+`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="filter-section">
            <span className="filter-label">Minimum score</span>
            <div className="filter-pills">
              {MIN_SCORE_OPTIONS.map((score) => {
                const active = filters.minScore === score;
                return (
                  <button
                    key={score ?? 'all'}
                    type="button"
                    className={`filter-pill${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => setFilters((prev) => ({ ...prev, minScore: score }))}
                  >
                    {score == null ? 'All' : `${score}+`}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="filter-section">
            <span className="filter-label">Grade</span>
            <div className="filter-pills">
              {GRADE_OPTIONS.map((grade) => {
                const active = filters.grades.includes(grade);
                return (
                  <button
                    key={grade}
                    type="button"
                    className={`filter-pill filter-pill-grade${active ? ' is-active' : ''}`}
                    aria-pressed={active}
                    onClick={() => toggleGrade(grade)}
                  >
                    <span className={`filter-grade-dot grade-fill-${grade}`} aria-hidden="true" />
                    <span>{formatGradeFilterLabel(grade)}</span>
                  </button>
                );
              })}
            </div>
            <label className="filter-toggle-row">
              <input
                type="checkbox"
                checked={filters.includeUnscored}
                onChange={(e) =>
                  setFilters((prev) => ({ ...prev, includeUnscored: e.target.checked }))
                }
              />
              <span>Include unscored homes (fewer than 3 nearby sales)</span>
            </label>
          </div>

          <div className="filter-section">
            <span className="filter-label">Schools, bargain &amp; safety filters</span>
            <div className="filter-toggles">
              <label className="filter-toggle-row">
                <input
                  type="checkbox"
                  checked={filters.topSchoolsOnly}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, topSchoolsOnly: e.target.checked }))
                  }
                />
                <span>Top-rated assigned schools only (80+)</span>
              </label>
              <label className="filter-toggle-row">
                <input
                  type="checkbox"
                  checked={filters.strongBargainOnly}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, strongBargainOnly: e.target.checked }))
                  }
                />
                <span>Strong room to bargain only</span>
              </label>
              <label className="filter-toggle-row">
                <input
                  type="checkbox"
                  checked={filters.hideRecentFlips}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, hideRecentFlips: e.target.checked }))
                  }
                />
                <span>Hide quick investor markups</span>
              </label>
              <label className="filter-toggle-row">
                <input
                  type="checkbox"
                  checked={filters.hideNuisances}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, hideNuisances: e.target.checked }))
                  }
                />
                <span>Hide train tracks, power towers, oil wells &amp; industrial lots</span>
              </label>
              <label className="filter-toggle-row">
                <input
                  type="checkbox"
                  checked={filters.hideBusyRoad}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, hideBusyRoad: e.target.checked }))
                  }
                />
                <span>Hide busy roads (within 300 ft)</span>
              </label>
              <label className="filter-toggle-row">
                <input
                  type="checkbox"
                  checked={filters.hideFlood}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, hideFlood: e.target.checked }))
                  }
                />
                <span>Hide flood-insurance zones</span>
              </label>
              <label className="filter-toggle-row">
                <input
                  type="checkbox"
                  checked={filters.hideTooCheap}
                  onChange={(e) =>
                    setFilters((prev) => ({ ...prev, hideTooCheap: e.target.checked }))
                  }
                />
                <span>Hide too cheap to trust (30%+ &amp; $400K+ under)</span>
              </label>
            </div>
          </div>
        </div>

        <div className="filter-popover-foot">
          <button
            type="button"
            className="filter-reset-btn"
            onClick={onReset}
            disabled={!hasActiveFilters}
          >
            Reset all
          </button>
          <button type="button" className="filter-done-btn" onClick={onClose}>
            Show {matchCount} {matchCount === 1 ? 'home' : 'homes'}
          </button>
        </div>
      </div>
    </>
  );

  if (isMobile && typeof document !== 'undefined') {
    return createPortal(content, document.body);
  }
  return content;
}
