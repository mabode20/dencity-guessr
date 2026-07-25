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

The game has two region modes. Borders mode is the default and contains 500
regions: 160 individual countries, 260 connected country groups, and 80
connected groups of U.S. states. Every Borders round is sampled randomly from
the full catalogue. Shared TopoJSON arcs are merged so combined regions retain
only their exterior perimeter, and enclosed areas are included rather than
exported as confusing holes. Players may guess anywhere on the globe because a
population-weighted center can fall over water or outside an island region.
Random Shapes mode preserves 200 deterministic irregular regions distributed
around the globe, ranging from 100,000 to 10,000,000 km2.

Every target is calculated from the 2020 GHS-POP R2023A 1 km population raster.
Border regions use adaptive sampling of that raster for practical generation
times; Random Shapes regions use every included 1 km cell.

Each Borders region also stores an unweighted spherical geographic centroid.
The population-center offset is stored in kilometers and normalized by the
region's equivalent radius. The catalogue is divided into near, middle, and far
thirds by that normalized offset. Five-round sessions are sampled randomly,
with rejection sampling used to require at least three far-offset regions and
one near-offset region. The remaining slot and all boundary types remain
random.

The raw GeoTIFF is intentionally ignored by Git. Download
`GHS_POP_E2020_GLOBE_R2023A_54009_1000_V1_0.tif` into
`data/raw/GHS_POP_E2020_1KM/`, then rebuild the generated catalogue with:

```bash
npm run generate:data
npm run generate:borders
```

The game map uses Globe.GL's interactive 3D globe. Hard mode combines
Natural Earth country outlines with an unlabeled 2020 EOxCloudless Sentinel-2
satellite mosaic. Easy mode keeps that imagery and adds a zoom-responsive
set of native 3D city labels. Region outlines, guess markers, population-center
markers, and result paths are all rendered in the globe's 3D scene. Visual
direction and interaction patterns are based on
[Route Runner](https://github.com/mabode20/route-runner).
