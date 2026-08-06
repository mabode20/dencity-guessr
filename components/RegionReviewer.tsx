"use client";

import { useEffect, useMemo, useState } from "react";
import GameMap from "@/components/GameMap";
import type { Region } from "@/lib/game";

type ReviewFilter = "pending" | "approved" | "all";
type ReviewPayload = {
  regions: Region[];
  approvedRegionIds: string[];
  currentDailyRegionIds: string[];
  currentDailyDate: string;
};

export default function RegionReviewer() {
  const [payload, setPayload] = useState<ReviewPayload | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>("pending");
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const approvedIds = useMemo(
    () => new Set(payload?.approvedRegionIds ?? []),
    [payload?.approvedRegionIds]
  );
  const displayedRegions = useMemo(() => {
    if (!payload) return [];
    if (filter === "pending") {
      return payload.regions.filter(({ id }) => !approvedIds.has(id));
    }
    if (filter === "approved") {
      return payload.regions.filter(({ id }) => approvedIds.has(id));
    }
    return payload.regions;
  }, [approvedIds, filter, payload]);
  const region = displayedRegions[Math.min(index, displayedRegions.length - 1)];
  const isDaily = Boolean(
    region && payload?.currentDailyRegionIds.includes(region.id)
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

  useEffect(() => setIndex(0), [filter]);

  async function decide(decision: "approve" | "reject") {
    if (!payload || !region || saving) return;
    if (
      decision === "reject" &&
      !window.confirm(
        `Delete ${region.id} from the playable catalog? This cannot be undone in the reviewer.`
      )
    ) {
      return;
    }

    setSaving(true);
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
              approvedRegionIds: [...current.approvedRegionIds, region.id]
            }
          : {
              ...current,
              regions: current.regions.filter(({ id }) => id !== region.id)
            };
      });
      setIndex((current) => Math.max(0, Math.min(current, displayedRegions.length - 2)));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Unable to save review.");
    } finally {
      setSaving(false);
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

      <nav className="review-filters" aria-label="Review filters">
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
            } as const)[option]})
          </button>
        ))}
      </nav>

      {!region ? (
        <section className="review-empty glass-panel">
          <h2>No regions in this view</h2>
          <p>Choose another filter or generate another batch.</p>
        </section>
      ) : (
        <section className="region-review-workspace">
          <div className="region-review-map">
            <GameMap
              key={region.id}
              region={region}
              selectedPoint={null}
              result={null}
              onSelect={() => undefined}
              reviewMode
            />
          </div>
          <aside className="region-review-panel glass-panel">
            <p className="review-progress">
              {index + 1} of {displayedRegions.length}
            </p>
            <h2>{region.id}</h2>
            <dl>
              <div><dt>Members</dt><dd>{region.memberCount ?? "—"}</dd></div>
              <div><dt>Area</dt><dd>{region.areaKm2.toLocaleString()} km²</dd></div>
              <div><dt>Population</dt><dd>{region.sampledPopulation.toLocaleString()}</dd></div>
              <div><dt>Areas</dt><dd>{region.areas?.join(", ") ?? "—"}</dd></div>
            </dl>
            {isDaily && (
              <p className="daily-region-warning">
                In the {payload.currentDailyDate} daily challenge. Rejection is locked today.
              </p>
            )}
            {error && <p className="review-error" role="alert">{error}</p>}
            <div className="review-navigation">
              <button
                type="button"
                onClick={() => setIndex((current) => Math.max(0, current - 1))}
                disabled={index === 0 || saving}
              >
                ← Previous
              </button>
              <button
                type="button"
                onClick={() =>
                  setIndex((current) =>
                    Math.min(displayedRegions.length - 1, current + 1)
                  )
                }
                disabled={index >= displayedRegions.length - 1 || saving}
              >
                Next →
              </button>
            </div>
            <div className="review-decisions">
              <button
                type="button"
                className="reject-region-button"
                onClick={() => void decide("reject")}
                disabled={saving || isDaily}
              >
                Reject & delete
              </button>
              <button
                type="button"
                className="approve-region-button"
                onClick={() => void decide("approve")}
                disabled={saving || approvedIds.has(region.id)}
              >
                {approvedIds.has(region.id) ? "Approved" : "Approve & keep"}
              </button>
            </div>
          </aside>
        </section>
      )}
    </main>
  );
}
