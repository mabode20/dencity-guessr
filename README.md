# Dencity Guessr

Dencity Guessr is a five-round geography game. Each round highlights a random
country and asks the player to place the point where they think that country's
population balances. A distance-scaled score awards up to 1,000 points per
round.

## Run locally

```bash
npm install
npm run dev
```

Then open `http://localhost:3000`.

## Data methodology

The MVP includes 147 playable country regions. Targets are generated as
population-weighted spherical centroids from populated places with at least
15,000 residents in the GeoNames export. Country boundaries are the Natural
Earth 1:110m dataset distributed through `world-atlas`.

This is a globally consistent settlement-based approximation. A later
production iteration should replace it with a gridded population surface such
as WorldPop or GHSL for full land-area coverage and census-calibrated weights.

To rebuild the generated dataset, point `GEONAMES_CITIES_PATH` to a parsed
GeoNames cities JSON file and run:

```bash
npm run generate:data
```

Map tiles and attribution are provided by OpenStreetMap. Visual direction and
interaction patterns are based on
[Route Runner](https://github.com/mabode20/route-runner).
