import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useAppState } from '@/context/AppStateContext';
import type { GradeListing, SortOption } from '@/types/listing';
import {
  fmtShortPrice,
  gradeKey,
  gradeWord,
  listingSourceLabel,
  PRICE_FLAG_COPY,
  resolvePriceFlag,
  vsEstimatePct,
} from '@/lib/format';
import { DetailPanel } from '@/components/DetailPanel';
import { FilterPopover } from '@/components/allhomes/FilterPopover';
import {
  buildTableFooterText,
  CORE_OC_CITIES,
  formatAddressMeta,
  formatDaysOnMarketCell,
  formatGradeFilterLabel,
  formatHouseAreaCell,
  formatLotAreaCell,
  formatPricePerSqftCell,
  formatPriceRangeToken,
  SORT_OPTIONS,
} from '@/components/allhomes/plainText';
import {
  AlertTriangleIcon,
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  ExternalLinkIcon,
  HeartIcon,
  InfoIcon,
  LoaderIcon,
  PlusIcon,
  SearchIcon,
} from '@/components/Icons';
import './AllHomesView.css';

interface FilterTokenItem {
  id: string;
  label: string;
  onRemove: () => void;
}

export function AllHomesView() {
  const {
    filteredListings,
    listings,
    loading,
    error,
    firebaseConfigured,
    selectedId,
    setSelectedId,
    phoneDetailRequestId,
    savedIds,
    toggleSave,
    newTodayListings,
    filters,
    setFilters,
    resetFilters,
    sortBy,
    setSortBy,
    mapViewIds,
    setMapViewIds,
    openCheckAddress,
    openHowScoring,
    activeAddressCheck,
  } = useAppState();

  const [filterOpen, setFilterOpen] = useState(false);
  const [phoneDetailOpen, setPhoneDetailOpen] = useState(false);

  const selectedListing = useMemo(
    () => filteredListings.find((item) => item.id === selectedId) ?? filteredListings[0] ?? null,
    [filteredListings, selectedId],
  );

  // Open mobile detail sheet immediately when jumped to from CheckAddressModal on phone.
  useEffect(() => {
    if (phoneDetailRequestId > 0 && typeof window !== 'undefined' && window.innerWidth < 900) {
      setPhoneDetailOpen(true);
    }
  }, [phoneDetailRequestId]);

  // Close mobile detail sheet on Escape
  useEffect(() => {
    if (!phoneDetailOpen) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setPhoneDetailOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phoneDetailOpen]);

  // Close mobile detail sheet if selectedListing becomes null
  useEffect(() => {
    if (!selectedListing) {
      setPhoneDetailOpen(false);
    }
  }, [selectedListing]);

  const availableCities = useMemo(() => {
    const citySet = new Set<string>(CORE_OC_CITIES);
    for (const item of listings) {
      if (item.city) citySet.add(item.city);
    }
    return [...citySet].sort((a, b) => a.localeCompare(b));
  }, [listings]);

  const activeTokens = useMemo<FilterTokenItem[]>(() => {
    const tokens: FilterTokenItem[] = [];

    if (mapViewIds !== null) {
      tokens.push({
        id: 'map-view',
        label: 'In map view',
        onRemove: () => setMapViewIds(null),
      });
    }

    for (const city of filters.cities) {
      tokens.push({
        id: `city-${city}`,
        label: city,
        onRemove: () =>
          setFilters((prev) => ({
            ...prev,
            cities: prev.cities.filter((c) => c !== city),
          })),
      });
    }

    for (const type of filters.types) {
      tokens.push({
        id: `type-${type}`,
        label: type,
        onRemove: () =>
          setFilters((prev) => ({
            ...prev,
            types: prev.types.filter((t) => t !== type),
          })),
      });
    }

    if (filters.minPrice != null || filters.maxPrice != null) {
      tokens.push({
        id: 'price-range',
        label: formatPriceRangeToken(filters.minPrice, filters.maxPrice),
        onRemove: () =>
          setFilters((prev) => ({
            ...prev,
            minPrice: null,
            maxPrice: null,
          })),
      });
    }

    if (filters.minBeds != null) {
      tokens.push({
        id: 'min-beds',
        label: `${filters.minBeds}+ beds`,
        onRemove: () => setFilters((prev) => ({ ...prev, minBeds: null })),
      });
    }

    if (filters.minFreeYard != null) {
      tokens.push({
        id: 'min-yard',
        label: `${filters.minFreeYard.toLocaleString('en-US')}+ sq ft yard`,
        onRemove: () => setFilters((prev) => ({ ...prev, minFreeYard: null })),
      });
    }

    if (filters.minScore != null) {
      tokens.push({
        id: 'min-score',
        label: `Score ${filters.minScore}+`,
        onRemove: () => setFilters((prev) => ({ ...prev, minScore: null })),
      });
    }

    for (const grade of filters.grades) {
      tokens.push({
        id: `grade-${grade}`,
        label: formatGradeFilterLabel(grade),
        onRemove: () =>
          setFilters((prev) => ({
            ...prev,
            grades: prev.grades.filter((g) => g !== grade),
          })),
      });
    }

    if (!filters.includeUnscored) {
      tokens.push({
        id: 'graded-only',
        label: 'Graded only',
        onRemove: () => setFilters((prev) => ({ ...prev, includeUnscored: true })),
      });
    }

    if (filters.hideBusyRoad) {
      tokens.push({
        id: 'hide-busy-road',
        label: 'No busy roads',
        onRemove: () => setFilters((prev) => ({ ...prev, hideBusyRoad: false })),
      });
    }

    if (filters.hideFlood) {
      tokens.push({
        id: 'hide-flood',
        label: 'No flood zones',
        onRemove: () => setFilters((prev) => ({ ...prev, hideFlood: false })),
      });
    }

    if (filters.hideTooCheap) {
      tokens.push({
        id: 'hide-too-cheap',
        label: 'No too-cheap',
        onRemove: () => setFilters((prev) => ({ ...prev, hideTooCheap: false })),
      });
    }

    if (filters.strongBargainOnly) {
      tokens.push({
        id: 'strong-bargain-only',
        label: 'Strong room to bargain',
        onRemove: () => setFilters((prev) => ({ ...prev, strongBargainOnly: false })),
      });
    }

    if (filters.hideRecentFlips) {
      tokens.push({
        id: 'hide-recent-flips',
        label: 'No quick markups',
        onRemove: () => setFilters((prev) => ({ ...prev, hideRecentFlips: false })),
      });
    }

    if (filters.topSchoolsOnly) {
      tokens.push({
        id: 'top-schools-only',
        label: 'Top-rated schools (80+)',
        onRemove: () => setFilters((prev) => ({ ...prev, topSchoolsOnly: false })),
      });
    }

    if (filters.hideNuisances) {
      tokens.push({
        id: 'hide-nuisances',
        label: 'No trains, towers, wells, or industrial',
        onRemove: () => setFilters((prev) => ({ ...prev, hideNuisances: false })),
      });
    }

    if (filters.searchQuery.trim()) {
      tokens.push({
        id: 'search',
        label: `Search: ${filters.searchQuery.trim()}`,
        onRemove: () => setFilters((prev) => ({ ...prev, searchQuery: '' })),
      });
    }

    return tokens;
  }, [filters, mapViewIds, setFilters, setMapViewIds]);

  const hasActiveFilters = activeTokens.length > 0;

  const footerText = useMemo(
    () =>
      buildTableFooterText({
        shown: filteredListings.length,
        allListings: listings,
        filters,
        sortBy,
        mapViewActive: mapViewIds !== null,
      }),
    [filteredListings.length, listings, filters, sortBy, mapViewIds],
  );

  const phoneCountText = useMemo(() => {
    if (loading) return 'Loading...';
    if (filters.cities.length === 1) {
      return `${filteredListings.length} in ${filters.cities[0]}`;
    }
    if (hasActiveFilters) {
      return `${filteredListings.length} of ${listings.length}`;
    }
    return `${listings.length} active`;
  }, [loading, filters.cities, filteredListings.length, hasActiveFilters, listings.length]);

  const handleRowSelect = (item: GradeListing) => {
    setSelectedId(item.id);
    if (typeof window !== 'undefined' && window.innerWidth < 900) {
      setPhoneDetailOpen(true);
    }
  };

  const handleRowKeyDown = (e: KeyboardEvent<HTMLLIElement>, item: GradeListing) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleRowSelect(item);
    }
  };

  const handleResetAll = () => {
    resetFilters();
    setMapViewIds(null);
  };

  return (
    <section className="all-homes" aria-label="All homes">
      <div className="all-homes-left">
        <div className="all-homes-phone-head">
          <h1>All homes</h1>
          <div className="all-homes-phone-head-meta">
            <span>{phoneCountText}</span>
            <button
              type="button"
              className="all-homes-phone-guide-btn"
              onClick={openHowScoring}
              aria-label="How scores work"
            >
              <InfoIcon size={18} />
            </button>
          </div>
        </div>

        <div className="all-homes-toolbar">
          <div className="all-homes-filters-anchor">
            <div className="all-homes-filters">
              {activeTokens.map((token) => (
                <span key={token.id} className="all-homes-token">
                  <span className="all-homes-token-label">{token.label}</span>
                  <button
                    type="button"
                    className="all-homes-token-remove"
                    onClick={token.onRemove}
                    aria-label={`Remove ${token.label} filter`}
                  >
                    <CloseIcon size={12} />
                  </button>
                </span>
              ))}

              <button
                type="button"
                className={`all-homes-add-filter${filterOpen ? ' is-open' : ''}`}
                data-filter-trigger="true"
                aria-expanded={filterOpen}
                aria-haspopup="dialog"
                onClick={() => setFilterOpen((prev) => !prev)}
              >
                <PlusIcon size={14} />
                <span>Filter</span>
              </button>

              {firebaseConfigured && (() => {
                const checkStatus = activeAddressCheck?.status ?? null;
                const isChecking = checkStatus === 'starting' || checkStatus === 'running';
                const isCheckReady = checkStatus === 'ok';
                const isCheckProblem = checkStatus === 'not_found' || checkStatus === 'error';
                const checkBtnLabel = isChecking
                  ? 'Checking…'
                  : isCheckReady
                    ? 'Check ready'
                    : isCheckProblem
                      ? 'Check failed'
                      : 'Check address';

                return (
                  <button
                    type="button"
                    className={`all-homes-check-btn${
                      isChecking
                        ? ' is-checking'
                        : isCheckReady
                          ? ' is-ready'
                          : isCheckProblem
                            ? ' is-problem'
                            : ''
                    }`}
                    onClick={openCheckAddress}
                  >
                    {isChecking ? (
                      <LoaderIcon size={14} className="all-homes-check-spin" />
                    ) : isCheckReady ? (
                      <CheckIcon size={14} />
                    ) : isCheckProblem ? (
                      <AlertTriangleIcon size={14} />
                    ) : (
                      <SearchIcon size={14} />
                    )}
                    <span>{checkBtnLabel}</span>
                  </button>
                );
              })()}

              <label className="all-homes-sort">
                <span className="all-homes-sort-prefix">Sort:</span>
                <span className="all-homes-sort-select-wrap">
                  <select
                    aria-label="Sort homes"
                    className="all-homes-sort-select"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as SortOption)}
                  >
                    {SORT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <ChevronDownIcon size={14} className="all-homes-sort-chevron" />
                </span>
              </label>
            </div>

            <FilterPopover
              open={filterOpen}
              onClose={() => setFilterOpen(false)}
              filters={filters}
              setFilters={setFilters}
              onReset={handleResetAll}
              availableCities={availableCities}
              matchCount={filteredListings.length}
              hasActiveFilters={hasActiveFilters}
            />
          </div>

          {newTodayListings.length > 0 && (
            <button
              type="button"
              className="all-homes-new-pill"
              onClick={() => setSortBy('newest')}
            >
              <span>{newTodayListings.length} new today · </span>
              <strong>newest first</strong>
            </button>
          )}
        </div>

        <div className="all-homes-frame">
          {!firebaseConfigured ? (
            <div className="all-homes-state">
              <p className="all-homes-state-title">Waiting for Firebase config</p>
              <p className="all-homes-state-copy">
                Add firebase-applet-config.json at the repository root (or VITE_FIREBASE_* env
                vars) to load live graded OC listings from Firestore.
              </p>
            </div>
          ) : loading ? (
            <div className="all-homes-state">
              <p className="all-homes-state-title">Loading graded homes...</p>
              <p className="all-homes-state-copy">
                Fetching active listings in Orange County from Firestore.
              </p>
            </div>
          ) : error ? (
            <div className="all-homes-state all-homes-state-error" role="alert">
              <AlertTriangleIcon size={18} />
              <div>
                <p className="all-homes-state-title">Could not load listings</p>
                <p className="all-homes-state-copy">{error}</p>
              </div>
            </div>
          ) : listings.length === 0 ? (
            <div className="all-homes-state">
              <p className="all-homes-state-title">No active listings right now</p>
              <p className="all-homes-state-copy">
                Check back after the next grading run to see active Orange County homes.
              </p>
            </div>
          ) : filteredListings.length === 0 ? (
            <div className="all-homes-state">
              <p className="all-homes-state-title">No homes match your filters</p>
              <p className="all-homes-state-copy">
                {hasActiveFilters
                  ? `Nothing matched ${activeTokens.map((t) => t.label).join(', ')}. Try loosening a filter or resetting.`
                  : 'No active listings matched the current view.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  className="all-homes-reset-btn"
                  onClick={handleResetAll}
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="all-homes-table-scroll">
                <div className="all-homes-table-inner">
                  <div className="all-homes-thead" role="row">
                    <button
                      type="button"
                      className={`all-homes-col-sort${sortBy === 'score_desc' ? ' is-active' : ''}`}
                      onClick={() => setSortBy('score_desc')}
                      aria-label="Sort by best score first"
                    >
                      <span>Score</span>
                      {sortBy === 'score_desc' && (
                        <ChevronDownIcon size={12} className="all-homes-col-chevron" />
                      )}
                    </button>

                    <span>Address</span>

                    <button
                      type="button"
                      className={`all-homes-col-sort${
                        sortBy === 'price_asc' || sortBy === 'price_desc' ? ' is-active' : ''
                      }`}
                      onClick={() =>
                        setSortBy(sortBy === 'price_asc' ? 'price_desc' : 'price_asc')
                      }
                      aria-label={
                        sortBy === 'price_asc'
                          ? 'Sort by highest asking price first'
                          : 'Sort by lowest asking price first'
                      }
                    >
                      <span>Price</span>
                      {(sortBy === 'price_asc' || sortBy === 'price_desc') && (
                        <ChevronDownIcon
                          size={12}
                          className={`all-homes-col-chevron${
                            sortBy === 'price_asc' ? ' is-asc' : ''
                          }`}
                        />
                      )}
                    </button>

                    <button
                      type="button"
                      className={`all-homes-col-sort is-right${
                        sortBy === 'sqft_desc' ? ' is-active' : ''
                      }`}
                      onClick={() => setSortBy('sqft_desc')}
                      aria-label="Sort by largest house area first"
                    >
                      <span>House</span>
                      {sortBy === 'sqft_desc' && (
                        <ChevronDownIcon size={12} className="all-homes-col-chevron" />
                      )}
                    </button>

                    <button
                      type="button"
                      className={`all-homes-col-sort is-right${
                        sortBy === 'lot_desc' ? ' is-active' : ''
                      }`}
                      onClick={() => setSortBy('lot_desc')}
                      aria-label="Sort by largest lot area first"
                    >
                      <span>Lot</span>
                      {sortBy === 'lot_desc' && (
                        <ChevronDownIcon size={12} className="all-homes-col-chevron" />
                      )}
                    </button>

                    <button
                      type="button"
                      className={`all-homes-col-sort is-right${
                        sortBy === 'newest' || sortBy === 'oldest' ? ' is-active' : ''
                      }`}
                      onClick={() => setSortBy(sortBy === 'newest' ? 'oldest' : 'newest')}
                      aria-label={
                        sortBy === 'newest'
                          ? 'Sort by longest on market first'
                          : 'Sort by newest on market first'
                      }
                      title="Days on market"
                    >
                      <span>On market</span>
                      {(sortBy === 'newest' || sortBy === 'oldest') && (
                        <ChevronDownIcon
                          size={12}
                          className={`all-homes-col-chevron${
                            sortBy === 'newest' ? ' is-asc' : ''
                          }`}
                        />
                      )}
                    </button>

                    <span aria-hidden="true" />
                  </div>

                  <ul className="all-homes-list" aria-label="Graded homes list">
                    {filteredListings.map((item) => {
                      const gKey = gradeKey(item.score);
                      const gWord = gradeWord(item.score);
                      const vs = vsEstimatePct(item.asking, item.estimate);
                      const priceFlag = resolvePriceFlag(item);
                      const saved = savedIds.has(item.id);
                      const isSelected = selectedListing?.id === item.id;
                      const addressMeta = formatAddressMeta(item);
                      const houseLabel = formatHouseAreaCell(item);
                      const perSqftLabel = formatPricePerSqftCell(item);
                      const lotLabel = formatLotAreaCell(item);
                      const daysLabel = formatDaysOnMarketCell(item.days_listed);

                      const vsBadge = vs ? (
                        <span
                          className={`all-homes-vs ${
                            priceFlag === 'too_cheap' || vs.direction === 'over'
                              ? 'is-problem'
                              : priceFlag === 'low'
                                ? 'is-caution'
                                : vs.direction === 'under'
                                  ? 'is-under'
                                  : 'is-at'
                          }`}
                          title={
                            priceFlag === 'too_cheap'
                              ? PRICE_FLAG_COPY.too_cheap.heading
                              : priceFlag === 'low'
                                ? PRICE_FLAG_COPY.low.heading
                                : undefined
                          }
                        >
                          {priceFlag === 'too_cheap' && <AlertTriangleIcon size={12} />}
                          {priceFlag === 'low' && <InfoIcon size={12} />}
                          <span>{vs.label}</span>
                        </span>
                      ) : (
                        <span className="all-homes-muted">No estimate</span>
                      );

                      return (
                        <li
                          key={item.id}
                          tabIndex={0}
                          className={`all-homes-row${isSelected ? ' is-selected' : ''}`}
                          aria-selected={isSelected}
                          onClick={() => handleRowSelect(item)}
                          onKeyDown={(e) => handleRowKeyDown(e, item)}
                        >
                          <span className="all-homes-grade">
                            <span className={`all-homes-chip grade-fill-${gKey}`}>
                              {item.score != null ? item.score : '—'}
                            </span>
                            <span className="all-homes-grade-word">{gWord}</span>
                          </span>

                          <div className="all-homes-addr">
                            <strong className="fit">{item.address}</strong>
                            <span className="all-homes-addr-city fit">{addressMeta}</span>
                            <span className="all-homes-addr-phone fit">
                              <em>{gWord}</em>
                              {item.beds != null ? ` · ${item.beds} bd` : ''}
                              {item.days_listed != null && item.days_listed >= 0
                                ? ` · ${
                                    Math.round(item.days_listed) === 0
                                      ? 'Today'
                                      : `${Math.round(item.days_listed)}d`
                                  }`
                                : ''}
                            </span>
                          </div>

                          <div className="all-homes-price-col">
                            <span className="all-homes-price">{fmtShortPrice(item.asking)}</span>
                            <span className="all-homes-vs-sub">{vsBadge}</span>
                          </div>

                          <div className="all-homes-metric all-homes-house-col">
                            <span className="all-homes-house-sqft">{houseLabel}</span>
                            {perSqftLabel && (
                              <span className="all-homes-house-per-sqft">{perSqftLabel}</span>
                            )}
                          </div>

                          <span className="all-homes-metric all-homes-lot">{lotLabel}</span>

                          <span className="all-homes-metric all-homes-days">{daysLabel}</span>

                          <div className="all-homes-row-actions">
                            {item.url && (
                              <a
                                className="all-homes-ext-link"
                                href={item.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                aria-label={listingSourceLabel(item.url)}
                                title={listingSourceLabel(item.url)}
                              >
                                <ExternalLinkIcon size={17} />
                              </a>
                            )}
                            <button
                              type="button"
                              className={`all-homes-heart${saved ? ' is-saved' : ''}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSave(item.id);
                              }}
                              aria-label={saved ? `Unsave ${item.address}` : `Save ${item.address}`}
                              aria-pressed={saved}
                            >
                              <HeartIcon size={17} filled={saved} />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              </div>

              <div className="all-homes-footer">{footerText}</div>
            </>
          )}
        </div>
      </div>

      <div className="all-homes-detail-slot">
        <DetailPanel listing={selectedListing} />
      </div>

      {phoneDetailOpen &&
        selectedListing &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="all-homes-phone-sheet-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label={`Details for ${selectedListing.address}`}
            onClick={() => setPhoneDetailOpen(false)}
          >
            <div
              className="all-homes-phone-sheet"
              onClick={(e) => e.stopPropagation()}
            >
              <DetailPanel
                listing={selectedListing}
                onClose={() => setPhoneDetailOpen(false)}
              />
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
}
