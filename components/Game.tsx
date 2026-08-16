"use client";

import { useEffect, useMemo, useState } from "react";
import GameMap from "@/components/GameMap";
import borderGameData from "@/data/border-game-data.json";
import retiredBorderRegions from "@/data/retired-border-regions.json";
import { hydrateRegions } from "@/lib/region-geometry-client";
import {
  formatDistance,
  createCenterMixRounds,
  MAX_ROUND_SCORE,
  ROUND_COUNT,
  scoreGuess,
  scoreTone,
  type Guess,
  type Region,
  type RoundResult
} from "@/lib/game";

type Screen = "landing" | "playing" | "summary" | "recap";
type Area =
  | "whole-world"
  | "usa"
  | "north-america"
  | "south-america"
  | "europe"
  | "africa"
  | "asia"
  | "oceania";
type SessionType = "standard" | "daily";
type StoredDailyResult = {
  regionId: string;
  guess: Guess;
};
type SavedDailyResult = StoredDailyResult | RoundResult;

const areaOptions: { value: Area; label: string }[] = [
  { value: "whole-world", label: "Whole World" },
  { value: "usa", label: "USA" },
  { value: "north-america", label: "North America" },
  { value: "south-america", label: "South America" },
  { value: "europe", label: "Europe" },
  { value: "africa", label: "Africa" },
  { value: "asia", label: "Asia" },
  { value: "oceania", label: "Oceania" }
];

const MINIMUM_BORDER_REGION_AREA_KM2 = 100_000;
const borderRegions = (borderGameData.regions as Region[]).filter(
  ({ areaKm2 }) => areaKm2 >= MINIMUM_BORDER_REGION_AREA_KM2
);
const retiredRegions = retiredBorderRegions.regions as Region[];
const allRegionsById = new Map(
  [...borderRegions, ...retiredRegions].map((region) => [region.id, region])
);

function easternDateKey(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function displayDate(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    day: "numeric",
    timeZone: "America/New_York"
  }).format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function dailyStorageKey(dateKey: string): string {
  return `dencity-drop:daily:${dateKey}`;
}

function getDeviceId(): string {
  const key = "dencity-drop:device-id";
  const existing = localStorage.getItem(key);
  if (existing) return existing;
  const id = crypto.randomUUID();
  localStorage.setItem(key, id);
  return id;
}

function shareEmoji(score: number): string {
  if (score >= 950) return "🎯";
  if (score >= 800) return "🔥";
  if (score >= 600) return "😁";
  if (score >= 350) return "😐";
  return "😞";
}

async function hydrateDailyResults(stored: SavedDailyResult[]): Promise<RoundResult[]> {
  const availableResults = stored.flatMap((storedResult) => {
    const regionId =
      "regionId" in storedResult ? storedResult.regionId : storedResult.region.id;
    const { guess } = storedResult;
    const savedRegion = allRegionsById.get(regionId);
    return savedRegion ? [{ region: savedRegion, guess }] : [];
  });
  const hydratedRegions = await hydrateRegions(
    availableResults.map(({ region }) => region)
  );
  return availableResults.map((result, index) => ({
    ...result,
    region: hydratedRegions[index]
  }));
}

export default function Game() {
  const [screen, setScreen] = useState<Screen>("landing");
  const [rounds, setRounds] = useState<Region[]>([]);
  const [roundIndex, setRoundIndex] = useState(0);
  const [selectedPoint, setSelectedPoint] = useState<[number, number] | null>(null);
  const [currentResult, setCurrentResult] = useState<Guess | null>(null);
  const [results, setResults] = useState<RoundResult[]>([]);
  const [showHowTo, setShowHowTo] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [area, setArea] = useState<Area>("whole-world");
  const [showAreaMenu, setShowAreaMenu] = useState(false);
  const [sessionType, setSessionType] = useState<SessionType>("standard");
  const [dailyComplete, setDailyComplete] = useState(false);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [dailyError, setDailyError] = useState("");
  const [shareStatus, setShareStatus] = useState("");
  const dailyDate = easternDateKey();

  const region = rounds[roundIndex];
  const totalScore = useMemo(
    () => results.reduce((total, result) => total + result.guess.score, 0),
    [results]
  );

  useEffect(() => {
    const localComplete = Boolean(
      localStorage.getItem(dailyStorageKey(dailyDate))
    );
    setDailyComplete(localComplete);

    fetch("/api/daily/status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ deviceId: getDeviceId() })
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((status) => {
        if (status?.completed) setDailyComplete(true);
      })
      .catch(() => undefined);
  }, [dailyDate]);

  function regionsForArea(regions: Region[], selectedArea: Area): Region[] {
    if (selectedArea === "whole-world") return regions;
    return regions.filter((candidate) =>
      candidate.areas?.includes(selectedArea)
    );
  }

  async function beginSession(
    nextSessionType: SessionType,
    selectedArea = area,
    fixedRegionIds?: string[]
  ) {
    const eligibleRegions = regionsForArea(borderRegions, selectedArea);
    const selectedRegions = fixedRegionIds
      ? fixedRegionIds.flatMap((id) => {
          const fixedRegion = allRegionsById.get(id);
          return fixedRegion ? [fixedRegion] : [];
        })
      : createCenterMixRounds(eligibleRegions);

    if (selectedRegions.length < ROUND_COUNT) {
      if (nextSessionType === "daily") {
        setDailyError("Today's daily challenge contains a region that is unavailable in this deployment.");
      }
      return;
    }
    setSessionLoading(true);
    try {
      const nextRounds = await hydrateRegions(selectedRegions);
      setArea(selectedArea);
      setSessionType(nextSessionType);
      setRounds(nextRounds);
      setRoundIndex(0);
      setSelectedPoint(null);
      setCurrentResult(null);
      setResults([]);
      setScreen("playing");
      setShowHowTo(false);
      setShowAbout(false);
      setShowAreaMenu(false);
      setShareStatus("");
      setDailyError("");
    } catch (error) {
      setDailyError(
        error instanceof Error ? error.message : "Unable to load region outlines."
      );
    } finally {
      setSessionLoading(false);
    }
  }

  async function startGame() {
    if (sessionLoading) return;
    await beginSession("standard");
  }

  async function startAreaGame(selectedArea: Area) {
    if (sessionLoading) return;
    await beginSession("standard", selectedArea);
  }

  async function openSavedDaily(savedResults: SavedDailyResult[]) {
    const hydratedResults = await hydrateDailyResults(savedResults);
    setResults(hydratedResults);
    setRounds(hydratedResults.map(({ region: savedRegion }) => savedRegion));
    setSessionType("daily");
    setScreen("summary");
    setShareStatus("");
  }

  async function openDailyChallenge() {
    if (dailyLoading) return;
    setDailyLoading(true);
    setDailyError("");

    const localRecord = localStorage.getItem(dailyStorageKey(dailyDate));
    if (localRecord) {
      await openSavedDaily(JSON.parse(localRecord).results);
      setDailyLoading(false);
      return;
    }

    try {
      const response = await fetch("/api/daily/status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceId: getDeviceId() })
      });
      const status = await response.json();
      if (!response.ok) {
        throw new Error(status.error ?? "Unable to load the daily challenge.");
      }
      if (status.completed && status.results) {
        await openSavedDaily(status.results);
        return;
      }
      if (!status.available || !Array.isArray(status.regionIds)) {
        throw new Error(status.error ?? "Today's daily challenge is not available yet.");
      }
      await beginSession("daily", "whole-world", status.regionIds);
    } catch (error) {
      setDailyError(
        error instanceof Error ? error.message : "Unable to load the daily challenge."
      );
    } finally {
      setDailyLoading(false);
    }
  }

  function submitGuess() {
    if (!region || !selectedPoint || currentResult) return;
    const guess = scoreGuess(region, selectedPoint);

    setCurrentResult(guess);
    setResults((current) => [...current, { region, guess }]);
  }

  function openRoundRecap(result: RoundResult, index: number) {
    setRoundIndex(index);
    setSelectedPoint(result.guess.point);
    setCurrentResult(result.guess);
    setScreen("recap");
  }

  function returnToSummary() {
    setSelectedPoint(null);
    setCurrentResult(null);
    setScreen("summary");
  }

  async function continueGame() {
    if (roundIndex === ROUND_COUNT - 1) {
      if (sessionType === "daily") {
        const storedResults = results.map(({ region: playedRegion, guess }) => ({
          regionId: playedRegion.id,
          guess
        }));
        const record = { date: dailyDate, results: storedResults };
        localStorage.setItem(dailyStorageKey(dailyDate), JSON.stringify(record));
        setDailyComplete(true);
        try {
          const response = await fetch("/api/daily/complete", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              deviceId: getDeviceId(),
              results: storedResults,
              totalScore
            })
          });
          if (response.status === 409) {
            const existing = await response.json();
            if (existing.results) {
              await openSavedDaily(existing.results);
            }
          }
        } catch {
          // The local record will be synchronized after Supabase is configured.
        }
      }
      setScreen("summary");
      return;
    }

    setRoundIndex((current) => current + 1);
    setSelectedPoint(null);
    setCurrentResult(null);
  }

  function goHome() {
    setScreen("landing");
    setShowHowTo(false);
    setShowAbout(false);
    setShowAreaMenu(false);
  }

  async function shareScore() {
    const title =
      sessionType === "daily"
        ? `www.dencitydrop.com Daily Challenge ${displayDate(dailyDate)}`
        : `www.dencitydrop.com ${displayDate(dailyDate)}`;
    const roundLine = results
      .map(({ guess }) => `${guess.score}${shareEmoji(guess.score)}`)
      .join(" ");
    const shareText = `${title}\n${roundLine}\nFinal score: ${totalScore.toLocaleString()} / 5,000`;

    try {
      await navigator.clipboard.writeText(shareText);
      setShareStatus("Score copied!");
    } catch {
      window.prompt("Copy your score:", shareText);
      setShareStatus("Score ready to copy");
    }
  }

  return (
    <main className={`app-shell screen-${screen}`}>
      <section className="landing-screen" aria-hidden={screen !== "landing"}>
        <div className="hero">
          <div className="hero-orbit" aria-hidden="true">
            <span className="orbit-dot" />
            <div className="brand-mark large">
              <span />
            </div>
          </div>
          <p className="eyebrow">A world population game</p>
          <h1>
            <span>Den<span className="city-accent">City</span></span>
            <span>Drop</span>
          </h1>
          <p className="hero-tagline">
            Drop your pin on each region&apos;s population center!
          </p>
          <div className="hero-actions landing-actions">
            <button
              className="primary-button hero-button"
              onClick={openDailyChallenge}
              disabled={dailyLoading || sessionLoading}
            >
              {dailyLoading
                ? "Checking…"
                : dailyComplete
                  ? "View daily result"
                  : "Play daily challenge"}
              <span aria-hidden="true">→</span>
            </button>
            <div className="world-region-menu">
              <button
                type="button"
                className="secondary-button"
                aria-expanded={showAreaMenu}
                aria-controls="world-region-options"
                onClick={() => setShowAreaMenu((current) => !current)}
                disabled={sessionLoading}
              >
                {sessionLoading ? "Loading outlines…" : "Play world region"}
                <span aria-hidden="true">⌄</span>
              </button>
              {showAreaMenu && (
                <div
                  id="world-region-options"
                  className="world-region-options"
                  role="menu"
                >
                  {areaOptions.map((option) => (
                    <button
                      type="button"
                      role="menuitem"
                      key={option.value}
                      onClick={() => startAreaGame(option.value)}
                      disabled={sessionLoading}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              className="secondary-button"
              onClick={() => {
                setShowAreaMenu(false);
                setShowHowTo(true);
              }}
            >
              How to play
            </button>
          </div>
          {dailyError && (
            <p className="daily-error" role="alert">{dailyError}</p>
          )}
        </div>
      </section>

      {(screen === "playing" || screen === "recap") && region && (
        <section className="game-screen">
          <header className="game-header">
            <button className="logo-button" onClick={goHome} aria-label="Return home">
              <span className="brand-mark"><span /></span>
              <strong>Den<span className="city-accent">City</span> Drop</strong>
            </button>
            <div className="round-dots" aria-label={`Round ${roundIndex + 1} of ${ROUND_COUNT}`}>
              {Array.from({ length: ROUND_COUNT }).map((_, index) => {
                const result = results[index];
                return (
                  <span
                    key={index}
                    className={`${index === roundIndex ? "active" : ""} ${result ? scoreTone(result.guess.score) : ""}`}
                  >
                    {result ? result.guess.score : index + 1}
                  </span>
                );
              })}
            </div>
            <button className="icon-button" onClick={() => setShowHowTo(true)} aria-label="How to play">
              ?
            </button>
          </header>

          <div className="game-layout">
            <section className="prompt-card glass-panel">
              <p className="round-title">
                Round {roundIndex + 1} of {ROUND_COUNT}{screen === "recap" ? " recap" : ""}
              </p>
              <p className="round-prompt">
                {screen === "recap"
                  ? "Review your guess and the region's population center."
                  : "Select the population center of the outlined region."}
              </p>
            </section>

            <section className="map-card glass-panel" aria-label={`Map of ${region.name}`}>
              <GameMap
                key={`${region.id}:${screen}`}
                region={region}
                nextRegion={screen === "playing" ? rounds[roundIndex + 1] : undefined}
                selectedPoint={selectedPoint}
                result={currentResult}
                onSelect={setSelectedPoint}
              />
              <div className="map-controls">
                {currentResult ? (
                  <>
                    <div
                      className={`map-result-pill ${scoreTone(currentResult.score)}`}
                      aria-live="polite"
                    >
                      {currentResult.score.toLocaleString()} /{" "}
                      {MAX_ROUND_SCORE.toLocaleString()} ·{" "}
                      {formatDistance(currentResult.distanceKm)} away
                    </div>
                    {screen === "recap" ? (
                      <button
                        className="primary-button map-action-button"
                        onClick={returnToSummary}
                      >
                        Back to summary <span aria-hidden="true">→</span>
                      </button>
                    ) : (
                      <button
                        className="primary-button map-action-button"
                        onClick={continueGame}
                      >
                        {roundIndex === ROUND_COUNT - 1
                          ? "See final score"
                          : "Next region"}
                        <span aria-hidden="true">→</span>
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <div className="map-instruction" aria-live="polite">
                      {selectedPoint
                        ? "Drag to spin · Tap elsewhere to adjust"
                        : "Drag to spin · Tap anywhere to place your guess"}
                    </div>
                    <button
                      className="primary-button map-action-button map-lock-button"
                      onClick={submitGuess}
                      disabled={!selectedPoint}
                    >
                      Lock in guess
                      <span aria-hidden="true">◎</span>
                    </button>
                  </>
                )}
              </div>
            </section>
          </div>
        </section>
      )}

      {screen === "summary" && (
        <section className="summary-screen">
          <div className="summary-card glass-panel">
            <p className="eyebrow">Game complete</p>
            {sessionType === "daily" && (
              <p className="daily-summary-label">
                Daily challenge · {displayDate(dailyDate)}
              </p>
            )}
            <h2>{totalScore.toLocaleString()}</h2>
            <p className="score-out-of">out of 5,000 points</p>
            <div className="score-bar">
              <span style={{ width: `${(totalScore / 5000) * 100}%` }} />
            </div>
            <ol className="results-list">
              {results.map((result, index) => (
                <li key={result.region.id}>
                  <button
                    type="button"
                    className="summary-round-button"
                    onClick={() => openRoundRecap(result, index)}
                    aria-label={`Review round ${index + 1}: ${formatDistance(result.guess.distanceKm)} away, ${result.guess.score} points`}
                  >
                    <span>{index + 1}</span>
                    <div>
                      <strong>{formatDistance(result.guess.distanceKm)} away</strong>
                    </div>
                    <b className={scoreTone(result.guess.score)}>
                      {result.guess.score.toLocaleString()}
                    </b>
                  </button>
                </li>
              ))}
            </ol>
            <div className="summary-actions">
              {sessionType !== "daily" && (
                <button
                  className="primary-button"
                  onClick={startGame}
                  disabled={sessionLoading}
                >
                  Play again <span aria-hidden="true">↻</span>
                </button>
              )}
              <button className="secondary-button" onClick={goHome}>Home</button>
              <button className="secondary-button" onClick={shareScore}>
                Share score
              </button>
            </div>
            {shareStatus && (
              <p className="share-status" role="status">{shareStatus}</p>
            )}
          </div>
        </section>
      )}

      <footer className="site-footer">
        <button onClick={() => setShowAbout(true)}>About the data</button>
        <span>Population data: GHSL, European Commission JRC</span>
      </footer>

      {showHowTo && (
        <Modal title="How to play" onClose={() => setShowHowTo(false)}>
          <DensityExample />
          <div className="how-explanation">
            <p>
              Your goal is to drop your pin on the region&apos;s population center.
              This is <strong className="how-highlight">NOT</strong> the most
              populous city. Instead, picture a flat, weightless map where each
              person is represented by an identical weight. {" "}
              <strong className="how-highlight">
                The population center is the exact spot where this map would
                balance perfectly without tipping.
              </strong>
            </p>
            <p>
              In each round, select where you think the population center of the
              highlighted region is located. You may select land or water because
              a region&apos;s population-weighted center can fall outside its
              borders. There are five rounds, each round is worth up to 1,000
              points, and closer guesses earn more points. After you lock in a
              guess, the region reveals its population-density heatmap and the
              actual population center.
            </p>
            <p>
              The Daily Challenge gives everyone the same five Whole World
              rounds. It resets at midnight Eastern Time and can be played once
              per day. After finishing, reopen it from the home screen to view
              and share your result.
            </p>
          </div>
          <button className="primary-button full-button" onClick={() => setShowHowTo(false)}>
            Got it
          </button>
        </Modal>
      )}

      {showAbout && (
        <Modal title="About the data" onClose={() => setShowAbout(false)}>
          <p className="modal-copy">
            Population targets are calculated from the 2020 resident-population
            grid in{" "}
            <a
              href="https://doi.org/10.2905/2FF68A52-5B5B-4A22-8F40-C41DA8332CFE"
              target="_blank"
              rel="noreferrer"
            >
              GHS-POP R2023A
            </a>{" "}
            at 1 km resolution. Each target is the population-weighted center
            calculated from GHSL raster cells inside its region. Country outlines
            come from{" "}
            <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">
              Natural Earth
            </a>{" "}
            worldwide state and province boundaries also come from Natural
            Earth. U.S. state boundaries come from the U.S. Census Bureau
            through the us-atlas dataset. Urban-centre labels and their 2020
            populations come from the{" "}
            <a
              href="https://human-settlement.emergency.copernicus.eu/ghs_ucdb_2024.php"
              target="_blank"
              rel="noreferrer"
            >
              GHSL Urban Centre Database
            </a>
            , with GeoNames used only when a region has no qualifying urban
            centre.{" "}
            Satellite imagery comes from{" "}
            <a href="https://cloudless.eox.at/" target="_blank" rel="noreferrer">
              EOxCloudless
            </a>{" "}
            using modified Copernicus Sentinel data from 2020.
          </p>
          <p className="modal-note">
            Source: Schiavina, Freire, Carioli &amp; MacManus, GHS-POP R2023A,
            European Commission, Joint Research Centre. The game transforms and
            simplifies the source data into playable regions.
          </p>
        </Modal>
      )}
    </main>
  );
}

function DensityExample() {
  return (
    <figure className="density-example">
      <svg
        viewBox="0 0 640 360"
        role="img"
        aria-label="Illustrative region with a population-density gradient and its population center marked"
      >
        <defs>
          <clipPath id="example-density-clip">
            <path d="M82 91 137 72 198 79 249 65 302 80 354 71 407 80 454 75 492 95 535 99 558 123 548 149 566 171 549 193 523 198 510 225 491 251 465 263 443 245 417 235 393 213 363 220 338 210 313 226 283 218 256 232 224 218 193 222 169 205 142 198 123 174 99 164 94 139 72 123Z" />
          </clipPath>
          <radialGradient id="density-east">
            <stop offset="0" stopColor="#fff6a8" stopOpacity="1" />
            <stop offset=".34" stopColor="#ff8a3d" stopOpacity=".95" />
            <stop offset="1" stopColor="#8b3dd9" stopOpacity="0" />
          </radialGradient>
          <radialGradient id="density-city">
            <stop offset="0" stopColor="#fffbd1" />
            <stop offset=".26" stopColor="#ffd447" stopOpacity=".95" />
            <stop offset="1" stopColor="#f04f45" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="density-base" x1="0" x2="1">
            <stop stopColor="#26385e" />
            <stop offset=".55" stopColor="#6d3ca7" />
            <stop offset="1" stopColor="#b54a66" />
          </linearGradient>
        </defs>

        <g clipPath="url(#example-density-clip)">
          <rect x="60" y="55" width="520" height="220" fill="url(#density-base)" />
          <circle cx="489" cy="129" r="130" fill="url(#density-east)" />
          <circle cx="520" cy="122" r="54" fill="url(#density-city)" />
          <circle cx="461" cy="147" r="45" fill="url(#density-city)" />
          <circle cx="411" cy="126" r="46" fill="url(#density-city)" />
          <circle cx="354" cy="205" r="48" fill="url(#density-city)" />
          <circle cx="290" cy="161" r="38" fill="url(#density-city)" />
          <circle cx="151" cy="128" r="50" fill="url(#density-city)" />
          <circle cx="129" cy="170" r="40" fill="url(#density-city)" />
          <circle cx="477" cy="230" r="45" fill="url(#density-city)" />
        </g>
        <path
          d="M82 91 137 72 198 79 249 65 302 80 354 71 407 80 454 75 492 95 535 99 558 123 548 149 566 171 549 193 523 198 510 225 491 251 465 263 443 245 417 235 393 213 363 220 338 210 313 226 283 218 256 232 224 218 193 222 169 205 142 198 123 174 99 164 94 139 72 123Z"
          fill="none"
          stroke="#fff9ec"
          strokeWidth="4"
          strokeLinejoin="round"
        />
        <g className="density-center-marker" transform="translate(390 170)">
          <circle r="14" fill="#ffd447" stroke="#202431" strokeWidth="5" />
          <circle r="3.5" fill="#202431" />
        </g>
        <path d="M399 164 421 147" stroke="#fff9ec" strokeWidth="2" />
        <rect x="387" y="111" width="152" height="36" rx="12" fill="#202431" />
        <text x="463" y="134" textAnchor="middle" fill="#fff9ec" fontSize="14" fontWeight="800">
          Population center
        </text>
        <g transform="translate(92 292)">
          <rect width="232" height="12" rx="6" fill="url(#density-base)" />
          <text y="34" fill="#fff9ec" fontSize="13">Lower density</text>
          <text x="232" y="34" textAnchor="end" fill="#fff9ec" fontSize="13">Higher density</text>
        </g>
      </svg>
    </figure>
  );
}

function Modal({
  title,
  children,
  onClose
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
}) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="modal-card glass-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <p className="eyebrow" id="modal-title">{title}</p>
          <button className="modal-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        {children}
      </section>
    </div>
  );
}
