"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import GameMap from "@/components/GameMap";
import type { Region } from "@/lib/game";
import { hydrateRegion } from "@/lib/region-geometry-client";

type ReviewFilter = "pending" | "approved" | "all";
type OverlapScope =
  | "all"
  | "recommended-retire"
  | "near-duplicate"
  | "containment"
  | "manual-review";
type ContinentFilter =
  | "all"
  | "north-america"
  | "south-america"
  | "europe"
  | "africa"
  | "asia"
  | "oceania";

type ReviewPayload = {
  regions: Region[];
  approvedRegionIds: string[];
  protectedDatesByRegionId: Record<string, string[]>;
  overlapReport: {
    metadata: {
      generatedAt?: string;
      recommendedRetireCount?: number;
    };
    clusterIdByRegionId: Record<string, string>;
    recommendationsByRegionId: Record<string, OverlapRecommendation>;
    conflictCountByRegionId: Record<string, number>;
    conflictsByRegionId: Record<string, OverlapConflict[]>;
  } | null;
};

type OverlapConflict = {
  otherRegionId: string;
  containment: number;
  jaccard: number;
  classification: "near-duplicate" | "containment" | "review";
  recommendation: "keep" | "retire" | "manual-review";
};

type OverlapRecommendation = {
  action: "keep" | "retire";
  reason: string;
  comparedToRegionId: string | null;
  containment: number | null;
  jaccard: number | null;
};

const PAGE_SIZE = 12;
const continentOptions: Array<{ value: ContinentFilter; label: string }> = [
  { value: "all", label: "All continents" },
  { value: "north-america", label: "North America" },
  { value: "south-america", label: "South America" },
  { value: "europe", label: "Europe" },
  { value: "africa", label: "Africa" },
  { value: "asia", label: "Asia" },
  { value: "oceania", label: "Oceania" }
];
const overlapScopeOptions: Array<{ value: OverlapScope; label: string }> = [
  { value: "all", label: "All catalog regions" },
  { value: "recommended-retire", label: "Recommended retire" },
  { value: "near-duplicate", label: "Near duplicates" },
  { value: "containment", label: "Contained regions" },
  { value: "manual-review", label: "Moderate overlap" }
];

function updateOverlapReport(
  report: ReviewPayload["overlapReport"],
  regionId: string,
  decision: "approve" | "reject"
): ReviewPayload["overlapReport"] {
  if (!report) return report;
  if (decision === "approve") {
    return {
      ...report,
      recommendationsByRegionId: {
        ...report.recommendationsByRegionId,
        [regionId]: {
          action: "keep",
          reason: "manually-approved",
          comparedToRegionId: null,
          containment: null,
          jaccard: null
        }
      }
    };
  }

  return {
    ...report,
    clusterIdByRegionId: Object.fromEntries(
      Object.entries(report.clusterIdByRegionId).filter(([id]) => id !== regionId)
    ),
    recommendationsByRegionId: Object.fromEntries(
      Object.entries(report.recommendationsByRegionId).filter(
        ([id]) => id !== regionId
      )
    ),
    conflictCountByRegionId: Object.fromEntries(
      Object.entries(report.conflictCountByRegionId).flatMap(([id, count]) => {
        if (id === regionId) return [];
        const lostConflict = report.conflictsByRegionId[id]?.some(
          ({ otherRegionId }) => otherRegionId === regionId
        );
        return [[id, Math.max(0, count - (lostConflict ? 1 : 0))]];
      })
    ),
    conflictsByRegionId: Object.fromEntries(
      Object.entries(report.conflictsByRegionId).flatMap(([id, conflicts]) => {
        if (id === regionId) return [];
        const remaining = conflicts.filter(
          ({ otherRegionId }) => otherRegionId !== regionId
        );
        return remaining.length ? [[id, remaining]] : [];
      })
    )
  };
}

function LazyReviewMap({ region }: { region: Region }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isNearViewport, setIsNearViewport] = useState(false);
  const [hydratedRegion, setHydratedRegion] = useState<Region | null>(
    region.geometry ? region : null
  );
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new IntersectionObserver(
      ([entry]) => setIsNearViewport(entry.isIntersecting),
      { rootMargin: "500px 0px" }
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isNearViewport || hydratedRegion || loadError) return;
    let cancelled = false;
    hydrateRegion(region)
      .then((loadedRegion) => {
        if (!cancelled) setHydratedRegion(loadedRegion);
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoadError(
            error instanceof Error ? error.message : "Unable to load map preview."
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [hydratedRegion, isNearViewport, loadError, region]);

  return (
    <div className="region-review-map" ref={containerRef}>
      {isNearViewport && hydratedRegion ? (
        <GameMap
          key={hydratedRegion.id}
          region={hydratedRegion}
          selectedPoint={null}
          result={null}
          onSelect={() => undefined}
          reviewMode
        />
      ) : (
        <div className="review-map-placeholder" aria-label={`Map preview for ${region.id}`}>
          {loadError || (isNearViewport ? "Loading outline…" : "Map loads as you scroll")}
        </div>
      )}
    </div>
  );
}

type ReviewCardProps = {
  region: Region;
  position: number;
  total: number;
  approved: boolean;
  protectedDates: string[];
  clusterId?: string;
  recommendation?: OverlapRecommendation;
  conflicts: OverlapConflict[];
  conflictCount: number;
  saving: boolean;
  onDecide: (region: Region, decision: "approve" | "reject") => void;
};

function ReviewCard({
  region,
  position,
  total,
  approved,
  protectedDates,
  clusterId,
  recommendation,
  conflicts,
  conflictCount,
  saving,
  onDecide
}: ReviewCardProps) {
  const isDaily = protectedDates.length > 0;

  return (
    <article className="region-review-workspace">
      <LazyReviewMap region={region} />
      <aside className="region-review-panel glass-panel">
        <p className="review-progress">
          {position.toLocaleString()} of {total.toLocaleString()}
        </p>
        <h2>{region.id}</h2>
        <dl>
          <div><dt>Members</dt><dd>{region.memberCount ?? "—"}</dd></div>
          <div><dt>Area</dt><dd>{region.areaKm2.toLocaleString()} km²</dd></div>
          <div><dt>Population</dt><dd>{region.sampledPopulation.toLocaleString()}</dd></div>
          <div><dt>Areas</dt><dd>{region.areas?.join(", ") ?? "—"}</dd></div>
        </dl>
        {conflicts.length > 0 && (
          <section className="overlap-review-summary" aria-label="Overlap audit">
            <div className="overlap-review-heading">
              <strong>Overlap audit</strong>
              {clusterId && <span>{clusterId}</span>}
            </div>
            {recommendation?.action === "retire" ? (
              <p className="overlap-retire-recommendation">
                Recommended retire: overlaps {recommendation.comparedToRegionId} by{" "}
                {Math.round((recommendation.containment ?? 0) * 100)}%.
              </p>
            ) : recommendation?.action === "keep" ? (
              <p className="overlap-keep-recommendation">
                Recommended representative to keep.
              </p>
            ) : null}
            <ul>
              {conflicts.slice(0, 5).map((conflict) => (
                <li key={conflict.otherRegionId}>
                  <b>{conflict.otherRegionId}</b>
                  <span>{Math.round(conflict.containment * 100)}% contained</span>
                  <small>{conflict.classification.replace("-", " ")}</small>
                </li>
              ))}
            </ul>
            {conflictCount > 5 && (
              <p className="overlap-more-conflicts">
                +{conflictCount - 5} more high-overlap regions
              </p>
            )}
          </section>
        )}
        {isDaily && (
          <p className="daily-region-warning">
            In the {protectedDates.join(" and ")} daily challenge. Rejection is locked.
          </p>
        )}
        <div className="review-decisions">
          <button
            type="button"
            className="reject-region-button"
            onClick={() => onDecide(region, "reject")}
            disabled={saving || isDaily}
          >
            Reject & delete
          </button>
          <button
            type="button"
            className="approve-region-button"
            onClick={() => onDecide(region, "approve")}
            disabled={saving || approved}
          >
            {approved ? "Approved" : "Approve & keep"}
          </button>
        </div>
      </aside>
    </article>
  );
}

export default function RegionReviewer() {
  const [payload, setPayload] = useState<ReviewPayload | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>("pending");
  const [overlapScope, setOverlapScope] = useState<OverlapScope>("all");
  const [continent, setContinent] = useState<ContinentFilter>("all");
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [savingRegionId, setSavingRegionId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const loadMoreRef = useRef<HTMLDivElement>(null);

  const approvedIds = useMemo(
    () => new Set(payload?.approvedRegionIds ?? []),
    [payload?.approvedRegionIds]
  );

  const statusFilteredRegions = useMemo(() => {
    if (!payload) return [];
    if (filter === "pending") {
      return payload.regions.filter(({ id }) => !approvedIds.has(id));
    }
    if (filter === "approved") {
      return payload.regions.filter(({ id }) => approvedIds.has(id));
    }
    return payload.regions;
  }, [approvedIds, filter, payload]);

  const overlapFilteredRegions = useMemo(() => {
    if (!payload?.overlapReport || overlapScope === "all") {
      return statusFilteredRegions;
    }
    const { conflictsByRegionId, recommendationsByRegionId } = payload.overlapReport;
    if (overlapScope === "recommended-retire") {
      return statusFilteredRegions.filter(
        ({ id }) => recommendationsByRegionId[id]?.action === "retire"
      );
    }
    const classification = overlapScope === "manual-review" ? "review" : overlapScope;
    return statusFilteredRegions.filter(({ id }) =>
      conflictsByRegionId[id]?.some(
        (conflict) => conflict.classification === classification
      )
    );
  }, [overlapScope, payload?.overlapReport, statusFilteredRegions]);

  const displayedRegions = useMemo(
    () => {
      const regions =
        continent === "all"
          ? overlapFilteredRegions
          : overlapFilteredRegions.filter(({ areas }) => areas?.includes(continent));
      if (overlapScope === "all" || !payload?.overlapReport) return regions;
      const { clusterIdByRegionId, conflictsByRegionId } = payload.overlapReport;
      return [...regions].sort((first, second) => {
        const firstCluster = clusterIdByRegionId[first.id] ?? "zzzz";
        const secondCluster = clusterIdByRegionId[second.id] ?? "zzzz";
        const firstOverlap = conflictsByRegionId[first.id]?.[0]?.containment ?? 0;
        const secondOverlap = conflictsByRegionId[second.id]?.[0]?.containment ?? 0;
        return (
          firstCluster.localeCompare(secondCluster) ||
          secondOverlap - firstOverlap ||
          first.id.localeCompare(second.id)
        );
      });
    },
    [continent, overlapFilteredRegions, overlapScope, payload?.overlapReport]
  );
  const visibleRegions = displayedRegions.slice(0, visibleCount);

  const continentCounts = useMemo(
    () =>
      Object.fromEntries(
        continentOptions.map(({ value }) => [
          value,
          value === "all"
            ? overlapFilteredRegions.length
            : overlapFilteredRegions.filter(({ areas }) => areas?.includes(value)).length
        ])
      ) as Record<ContinentFilter, number>,
    [overlapFilteredRegions]
  );

  useEffect(() => {
    fetch("/api/region-review", { cache: "no-store" })
      .then(async (response) => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error ?? "Unable to load regions.");
        setPayload(data);
      })
      .catch((caught: unknown) =>
        setError(caught instanceof Error ? caught.message : "Unable to load regions.")
      );
  }, []);

  useEffect(
    () => setVisibleCount(PAGE_SIZE),
    [filter, continent, overlapScope]
  );

  useEffect(() => {
    const target = loadMoreRef.current;
    if (!target || visibleCount >= displayedRegions.length) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisibleCount((current) =>
            Math.min(current + PAGE_SIZE, displayedRegions.length)
          );
        }
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [displayedRegions.length, visibleCount]);

  async function decide(region: Region, decision: "approve" | "reject") {
    if (!payload || savingRegionId) return;
    if (
      decision === "reject" &&
      !window.confirm(
        `Delete ${region.id} from the playable catalog? This cannot be undone in the reviewer.`
      )
    ) {
      return;
    }

    setSavingRegionId(region.id);
    setError("");
    try {
      const response = await fetch("/api/region-review", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ regionId: region.id, decision })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Unable to save review.");

      setPayload((current) => {
        if (!current) return current;
        return decision === "approve"
          ? {
              ...current,
              approvedRegionIds: [...new Set([...current.approvedRegionIds, region.id])],
              overlapReport: updateOverlapReport(
                current.overlapReport,
                region.id,
                decision
              )
            }
          : {
              ...current,
              regions: current.regions.filter(({ id }) => id !== region.id),
              approvedRegionIds: current.approvedRegionIds.filter((id) => id !== region.id),
              overlapReport: updateOverlapReport(
                current.overlapReport,
                region.id,
                decision
              )
            };
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save review.");
    } finally {
      setSavingRegionId(null);
    }
  }

  if (error && !payload) {
    return <main className="review-loading"><p>{error}</p></main>;
  }
  if (!payload) {
    return <main className="review-loading"><p>Loading region catalog…</p></main>;
  }

  return (
    <main className="region-review-screen">
      <header className="region-review-header">
        <div>
          <p className="eyebrow">Local catalog tool</p>
          <h1>Region review</h1>
        </div>
        <a href="/">Return to game</a>
      </header>

      <section className="review-toolbar" aria-label="Region review filters">
        <nav className="review-filters" aria-label="Review status">
          {(["pending", "approved", "all"] as const).map((option) => (
            <button
              type="button"
              className={filter === option ? "active" : ""}
              key={option}
              onClick={() => setFilter(option)}
            >
              {option} ({({
                pending: payload.regions.length - approvedIds.size,
                approved: approvedIds.size,
                all: payload.regions.length
              } as const)[option].toLocaleString()})
            </button>
          ))}
        </nav>

        <div className="review-selectors">
          <label className="continent-filter">
            <span>Catalog view</span>
            <select
              value={overlapScope}
              onChange={(event) => setOverlapScope(event.target.value as OverlapScope)}
              disabled={!payload.overlapReport}
            >
              {overlapScopeOptions.map(({ value, label }) => (
                <option value={value} key={value}>{label}</option>
              ))}
            </select>
          </label>
          <label className="continent-filter">
            <span>Continent</span>
            <select
              value={continent}
              onChange={(event) => setContinent(event.target.value as ContinentFilter)}
            >
              {continentOptions.map(({ value, label }) => (
                <option value={value} key={value}>
                  {label} ({continentCounts[value].toLocaleString()})
                </option>
              ))}
            </select>
          </label>
        </div>
      </section>

      {payload.overlapReport && (
        <p className="overlap-report-note">
          Current dry-run recommends retiring{" "}
          {(payload.overlapReport.metadata.recommendedRetireCount ?? 0).toLocaleString()}{" "}
          near-duplicate regions. Run <code>npm run audit:region-overlap</code> after
          a review batch to recalculate the remaining recommendations.
        </p>
      )}

      {error && <p className="review-error review-page-error" role="alert">{error}</p>}

      {displayedRegions.length === 0 ? (
        <section className="review-empty glass-panel">
          <h2>No regions in this view</h2>
          <p>Choose another status or continent filter.</p>
        </section>
      ) : (
        <>
          <section className="region-review-list" aria-label="Regions to review">
            {visibleRegions.map((region, index) => (
              <ReviewCard
                key={region.id}
                region={region}
                position={index + 1}
                total={displayedRegions.length}
                approved={approvedIds.has(region.id)}
                protectedDates={payload.protectedDatesByRegionId[region.id] ?? []}
                clusterId={payload.overlapReport?.clusterIdByRegionId[region.id]}
                recommendation={
                  payload.overlapReport?.recommendationsByRegionId[region.id]
                }
                conflicts={
                  payload.overlapReport?.conflictsByRegionId[region.id] ?? []
                }
                conflictCount={
                  payload.overlapReport?.conflictCountByRegionId[region.id] ?? 0
                }
                saving={savingRegionId !== null}
                onDecide={(selectedRegion, decision) =>
                  void decide(selectedRegion, decision)
                }
              />
            ))}
          </section>
          <div className="review-load-more" ref={loadMoreRef} aria-live="polite">
            {visibleCount < displayedRegions.length
              ? `Loading more regions… ${visibleRegions.length.toLocaleString()} of ${displayedRegions.length.toLocaleString()}`
              : `All ${displayedRegions.length.toLocaleString()} regions shown`}
          </div>
        </>
      )}
    </main>
  );
}
