"use client";

import { useMemo, useRef, useState } from "react";
import GameMap, {
  type GameMapHandle,
  type MapMode
} from "@/components/GameMap";
import gameData from "@/data/game-data.json";
import {
  formatDistance,
  MAX_ROUND_SCORE,
  ROUND_COUNT,
  scoreGuess,
  scoreTone,
  shuffle,
  type Guess,
  type Region,
  type RoundResult
} from "@/lib/game";

type Screen = "landing" | "playing" | "summary";

const allRegions = gameData.regions as Region[];

export default function Game() {
  const [screen, setScreen] = useState<Screen>("landing");
  const [rounds, setRounds] = useState<Region[]>([]);
  const [roundIndex, setRoundIndex] = useState(0);
  const [selectedPoint, setSelectedPoint] = useState<[number, number] | null>(null);
  const [currentResult, setCurrentResult] = useState<Guess | null>(null);
  const [results, setResults] = useState<RoundResult[]>([]);
  const [showHowTo, setShowHowTo] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [mapMode, setMapMode] = useState<MapMode>("hard");
  const gameMapRef = useRef<GameMapHandle | null>(null);

  const region = rounds[roundIndex];
  const totalScore = useMemo(
    () => results.reduce((total, result) => total + result.guess.score, 0),
    [results]
  );

  function startGame() {
    setRounds(shuffle(allRegions).slice(0, ROUND_COUNT));
    setRoundIndex(0);
    setSelectedPoint(null);
    setCurrentResult(null);
    setResults([]);
    setScreen("playing");
    setShowHowTo(false);
    setShowAbout(false);
    setMapMode("hard");
  }

  function submitGuess() {
    if (!region || !selectedPoint || currentResult) return;
    const guess = scoreGuess(region, selectedPoint);

    setCurrentResult(guess);
    setResults((current) => [...current, { region, guess }]);
  }

  function continueGame() {
    if (roundIndex === ROUND_COUNT - 1) {
      setScreen("summary");
      return;
    }

    const nextRegion = rounds[roundIndex + 1];
    if (nextRegion) {
      gameMapRef.current?.showRegion(nextRegion);
    }
    setRoundIndex((current) => current + 1);
    setSelectedPoint(null);
    setCurrentResult(null);
  }

  function goHome() {
    setScreen("landing");
    setShowHowTo(false);
    setShowAbout(false);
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
            <span>Den<span className="city-accent">city</span></span>
            <span>Guessr</span>
          </h1>
          <div className="hero-actions">
            <button className="primary-button hero-button" onClick={startGame}>
              Play random game
              <span aria-hidden="true">→</span>
            </button>
            <button className="secondary-button" onClick={() => setShowHowTo(true)}>
              How to play
            </button>
          </div>
        </div>
      </section>

      {screen === "playing" && region && (
        <section className="game-screen">
          <header className="game-header">
            <button className="logo-button" onClick={goHome} aria-label="Return home">
              <span className="brand-mark"><span /></span>
              <strong>Den<span className="city-accent">city</span> Guessr</strong>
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
              <div>
                <p className="eyebrow">Round {roundIndex + 1} of {ROUND_COUNT}</p>
                {currentResult ? (
                  <>
                    <h2>{currentResult.score.toLocaleString()} <small>/ {MAX_ROUND_SCORE.toLocaleString()}</small></h2>
                    <p className={`result-callout ${scoreTone(currentResult.score)}`}>
                      {formatDistance(currentResult.distanceKm)} from the center
                    </p>
                    <p className="support-copy">
                      The yellow marker is the population-weighted center. Your blue marker was the guess.
                    </p>
                  </>
                ) : (
                  <>
                    <h2>Where is the population center of the highlighted region?</h2>
                    <p className="support-copy">
                      Place your marker inside the highlighted boundary.
                    </p>
                  </>
                )}
              </div>

              <div className="prompt-actions">
                {currentResult ? (
                  <button className="primary-button full-button" onClick={continueGame}>
                    {roundIndex === ROUND_COUNT - 1 ? "See final score" : "Next region"}
                    <span aria-hidden="true">→</span>
                  </button>
                ) : (
                  <button
                    className="primary-button full-button"
                    onClick={submitGuess}
                    disabled={!selectedPoint}
                  >
                    Lock in guess
                    <span aria-hidden="true">◎</span>
                  </button>
                )}
              </div>
            </section>

            <section className="map-card glass-panel" aria-label={`Map of ${region.name}`}>
              <GameMap
                key={mapMode}
                ref={gameMapRef}
                region={region}
                selectedPoint={selectedPoint}
                result={currentResult}
                mapMode={mapMode}
                onSelect={setSelectedPoint}
                onMapModeChange={setMapMode}
              />
            </section>
          </div>
        </section>
      )}

      {screen === "summary" && (
        <section className="summary-screen">
          <div className="summary-card glass-panel">
            <p className="eyebrow">Game complete</p>
            <h2>{totalScore.toLocaleString()}</h2>
            <p className="score-out-of">out of 5,000 points</p>
            <div className="score-bar">
              <span style={{ width: `${(totalScore / 5000) * 100}%` }} />
            </div>
            <ol className="results-list">
              {results.map((result, index) => (
                <li key={result.region.id}>
                  <span>{index + 1}</span>
                  <div>
                    <strong>{formatDistance(result.guess.distanceKm)} away</strong>
                  </div>
                  <b className={scoreTone(result.guess.score)}>
                    {result.guess.score.toLocaleString()}
                  </b>
                </li>
              ))}
            </ol>
            <div className="summary-actions">
              <button className="primary-button" onClick={startGame}>
                Play again <span aria-hidden="true">↻</span>
              </button>
              <button className="secondary-button" onClick={goHome}>Home</button>
            </div>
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
              Population density is uneven. In this example, brighter colors show
              where more people live. The population center is the point where all
              of those people would balance on the map.
            </p>
            <p>
              In each round, select where you think the population center of the
              highlighted region is located. There are five rounds. Each round is
              worth up to 1,000 points, and closer guesses earn more points.
            </p>
            <p>
              Hard mode is the default: it shows satellite imagery and country
              outlines, but no city names. Easy mode keeps the satellite imagery
              and adds city and place labels that update as you zoom. Drag the
              globe to spin it, and switch modes at any time using the map control.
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
            at 1 km resolution. Each target is the population-weighted center of
            every GHSL raster cell inside its generated region. Country outlines
            come from{" "}
            <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">
              Natural Earth
            </a>{" "}
            satellite imagery comes from{" "}
            <a href="https://cloudless.eox.at/" target="_blank" rel="noreferrer">
              EOxCloudless
            </a>{" "}
            using modified Copernicus Sentinel data from 2020. The Easy-mode
            label overlay uses{" "}
            <a href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">
              OpenStreetMap
            </a>{" "}
            data rendered by EOX and MapServer.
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
        <g className="density-center-marker" transform="translate(337 170)">
          <circle r="14" fill="#ffd447" stroke="#202431" strokeWidth="5" />
          <circle r="3.5" fill="#202431" />
        </g>
        <path d="M346 164 391 139" stroke="#fff9ec" strokeWidth="2" />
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
      <figcaption>Illustrative population density—not a real region</figcaption>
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
