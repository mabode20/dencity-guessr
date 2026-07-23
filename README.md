# Dencity Guessr

Dencity Guessr is a five-round geography game. Each round highlights a random
region and asks the player to place the point where they think that region's
population balances. A distance-scaled score awards up to 1,000 points per
round.

## Run locally

```bash
npm install
npm run dev
```

Then open `http://localhost:3000`.

## Data methodology

The MVP includes 200 deterministic, irregular regions distributed around the
globe. Their areas range from 100,000 to 10,000,000 km2. Each target is the
population-weighted geographic center of the 2020 GHS-POP R2023A 1 km raster
cells inside the region. Candidate regions must contain population and have an
estimated land fraction of at least 58%.

The raw GeoTIFF is intentionally ignored by Git. Download
`GHS_POP_E2020_GLOBE_R2023A_54009_1000_V1_0.tif` into
`data/raw/GHS_POP_E2020_1KM/`, then rebuild the generated catalogue with:

```bash
npm run generate:data
```

The game map uses CesiumJS's native 3D globe and camera flights. Hard mode
combines Natural Earth country outlines with an unlabeled 2020 EOxCloudless
Sentinel-2 satellite mosaic. Easy mode keeps that imagery and adds a
zoom-responsive OpenStreetMap label overlay rendered by EOX and MapServer.
Visual direction and interaction patterns are based on
[Route Runner](https://github.com/mabode20/route-runner).
