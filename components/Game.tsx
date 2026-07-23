"use client";

import { useMemo, useState } from "react";
import GameMap from "@/components/GameMap";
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
          <h1>Pop<br />Dense</h1>
          <p className="hero-copy">
            Find the invisible point where a country&apos;s population balances.
            Five countries. Five chances to read the map.
          </p>
          <div className="hero-actions">
            <button className="primary-button hero-button" onClick={startGame}>
              Play random game
              <span aria-hidden="true">→</span>
            </button>
            <button className="secondary-button" onClick={() => setShowHowTo(true)}>
              How to play
            </button>
          </div>
          <div className="hero-meta" aria-label="Game details">
            <span><b>{allRegions.length}</b> countries</span>
            <span><b>5</b> rounds</span>
            <span><b>5,000</b> points</span>
          </div>
        </div>
      </section>

      {screen === "playing" && region && (
        <section className="game-screen">
          <header className="game-header">
            <button className="logo-button" onClick={goHome} aria-label="Return home">
              <span className="brand-mark"><span /></span>
              <strong>Pop Dense</strong>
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
                    <h2>Where do the people of <strong>{region.name}</strong> balance?</h2>
                    <p className="support-copy">
                      Place your marker inside the highlighted boundary.
                    </p>
                  </>
                )}
              </div>

              <div className="prompt-actions">
                {currentResult ? (
                  <button className="primary-button full-button" onClick={continueGame}>
                    {roundIndex === ROUND_COUNT - 1 ? "See final score" : "Next country"}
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
                region={region}
                selectedPoint={selectedPoint}
                result={currentResult}
                onSelect={setSelectedPoint}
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
                    <strong>{result.region.name}</strong>
                    <small>{formatDistance(result.guess.distanceKm)} away</small>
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
        <span>Built with GeoNames + Natural Earth</span>
      </footer>

      {showHowTo && (
        <Modal title="How to play" onClose={() => setShowHowTo(false)}>
          <ol className="how-list">
            <li><b>1</b><span><strong>Read the region</strong>We&apos;ll highlight one random country.</span></li>
            <li><b>2</b><span><strong>Place your guess</strong>Tap where you think its population balances.</span></li>
            <li><b>3</b><span><strong>Score the distance</strong>Closer guesses earn up to 1,000 points.</span></li>
          </ol>
          <button className="primary-button full-button" onClick={() => setShowHowTo(false)}>
            Got it
          </button>
        </Modal>
      )}

      {showAbout && (
        <Modal title="About the data" onClose={() => setShowAbout(false)}>
          <p className="modal-copy">
            This MVP calculates each target as the population-weighted spherical
            centroid of populated places with at least 15,000 residents in the
            <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
              GeoNames
            </a>{" "}
            dataset. Country outlines come from{" "}
            <a href="https://www.naturalearthdata.com/" target="_blank" rel="noreferrer">
              Natural Earth
            </a>{" "}
            and the map comes from{" "}
            <a href="https://www.openstreetmap.org/" target="_blank" rel="noreferrer">
              OpenStreetMap
            </a>.
          </p>
          <p className="modal-note">
            It is a fast, globally consistent settlement-based approximation—not
            yet a full gridded-population census model.
          </p>
        </Modal>
      )}
    </main>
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
