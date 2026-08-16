# DenCity Drop

DenCity Drop is a five-round geography game. Each round highlights a random
region and asks the player to place the point where they think that region's
population balances. A distance-scaled score awards up to 1,000 points per
round.

## Run locally

```bash
npm install
npm run dev
```

Then open `http://localhost:3000`.

## Daily challenge setup

The Daily Challenge uses Supabase so a completion survives cleared browser
storage and can be reopened later. The server stores a daily salted hash of the
browser's anonymous device ID, a separate daily salted hash of the connecting
IP address, and the five compact results. The device hash is the completion
identity; the non-unique IP hash is retained only for aggregate abuse
monitoring. Raw IP addresses are never stored.

1. Create a Supabase project.
2. Open its SQL Editor and run `supabase/schema.sql`.
3. Copy `.env.example` to `.env.local`.
4. Add the project URL and a server-only `sb_secret_...` key from Supabase.
5. Generate `DAILY_HASH_SECRET` with:

   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

6. Restart `npm run dev`.

Daily region IDs are prepared before the day begins and stored in
`public.daily_challenges`. A Netlify Scheduled Function runs at both possible
UTC equivalents of 11:55 p.m. Eastern, checks the actual Eastern clock, and
creates the following day's five-region lock. Player requests only read this
row; they never generate or replace it.

Each newly prepared challenge excludes any region whose equal-area territory
cells overlap significantly with a region in any of the previous seven stored
challenges.
It then minimizes overlap among its own five rounds while retaining at least
three far-offset regions and one near-offset region.

Generate a separate scheduler secret and add it to both `.env.local` and the
Netlify site's environment variables as `DAILY_SCHEDULER_SECRET`:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

For an existing Supabase project, run
`supabase/migrations/20260806_lock_daily_region_ids.sql` in the SQL Editor
before deploying this version. The Netlify schedule only runs on published
production deploys. To create the initial current-day row after the first
deployment, make one authenticated POST to `/api/daily/prepare` with a JSON
body containing the Eastern date. Subsequent days are created automatically.

For a Supabase project created before shared-IP support was added, run
`supabase/migrations/20260803_allow_shared_daily_ip.sql` once in the Supabase
SQL Editor. This removes the old per-IP uniqueness constraint without deleting
existing completions.

Never expose `SUPABASE_SECRET_KEY` in a variable whose name starts with
`NEXT_PUBLIC_`. The legacy `SUPABASE_SERVICE_ROLE_KEY` is also accepted by the
server routes. When deploying to Netlify, add the same three variables in the
site's environment-variable settings. The challenge date is calculated in
`America/New_York`, so it resets at midnight Eastern Time.

## Data methodology

The active game catalog contains 919 playable border regions, each covering at
least 100,000 km². Another 849 retired regions remain available only for stored
daily challenges and completed-round recaps. There are no single-country or
single-state rounds. The catalogue
supports Whole World, USA, North America, South America, Europe, Africa, Asia,
and Oceania filters; Antarctica is omitted. Shared TopoJSON arcs are merged so
combined regions retain only their exterior perimeter, and enclosed areas are
included rather than exported as confusing holes. Players may guess anywhere
on the globe because a population-weighted center can fall over water or
outside an island region.

The active and retired catalogs store only lightweight region metadata. Full
GeoJSON outlines live as individual minified assets under
`public/region-geometries/`; Netlify can compress these JSON responses in
transit. A game selects its five region IDs first and fetches only those five
outlines, which are cached for subsequent rounds. The local reviewer loads an
outline only as its card approaches the viewport. Run
`npm run split:region-geometries` after any direct data edit; the standard
generation commands already run this finalization step automatically.

Territory overlap is measured with a fixed 100 km equal-area grid in the World
Mollweide projection. Each region stores the grid cells whose centers fall
inside its boundary. Two regions' overlap score is their shared cell count
divided by the smaller region's cell count; a score of 35% or more is treated
as significant. This weights shared land by area rather than treating Russia
and a small country as equivalent members. Rebuild these cells independently
with `npm run generate:overlap-cells`; all region-generation commands run the
same step automatically.

Run `npm run audit:region-overlap` to rebuild the catalog overlap report. The
audit flags pairs with at least 60% containment, classifies near-duplicates at
80% containment plus 60% Jaccard similarity, groups them into connected
clusters, and produces a non-destructive keep/retire recommendation. Manually
approved regions are always recommended to keep. The local `/review-regions`
page can filter to this retirement queue; actual rejection still uses the
daily-challenge lock and moves the region into the retired catalog.

`npm run retire:recommended-overlap:dry-run` prints the current retirement set
without changing files. `npm run retire:recommended-overlap` applies that exact
set, moves it to the retired catalog, and rebuilds the overlap audit. Retired
regions and their city labels remain bundled so an already stored daily
challenge cannot be changed or broken by catalog cleanup.

A fast post-generation filter removes regions containing multiple substantial
land clusters separated by more than 600 km of open water. This prevents
overseas territories from making unrelated landmasses appear adjacent without
recalculating any population centers. Run it independently with:

```bash
npm run filter:regions
```

Every target is calculated from the 2020 GHS-POP R2023A 1 km population raster.
Border regions use adaptive sampling of that raster for practical generation
times.

Each Borders region also stores an unweighted spherical geographic centroid.
The population-center offset is stored in kilometers and normalized by the
region's equivalent radius. The catalogue is divided into near, middle, and far
thirds by that normalized offset. Five-round sessions are sampled randomly,
with rejection sampling used to require at least three far-offset regions and
one near-offset region. For a small geographic pool, the same mix is calculated
relative to that pool. The remaining slot and all boundary types remain random.

The raw GeoTIFF is intentionally ignored by Git. Download
`GHS_POP_E2020_GLOBE_R2023A_54009_1000_V1_0.tif` into
`data/raw/GHS_POP_E2020_1KM/`, then rebuild and filter the generated catalogue
with:

```bash
npm run generate:borders
```

Worldwide state/province generation also requires Natural Earth's 10m Admin-1
shapefile extracted to `data/raw/NaturalEarth_Admin1/`.

To append 800 granular state/province groups without replacing the existing
catalogue, run:

```bash
npm run generate:granular:append
```

This mode builds connected groups of two or more Admin-1 subdivisions, permits
groups to cross land borders, enforces the same transoceanic filter and
100,000 km² minimum, and caps each granular region at 10,000,000 km². It caches
the expensive per-subdivision GHS-POP calculations locally, then combines those
statistics for candidate groups and rebuilds the city-label index.

Population reveal overlays are generated once as shared lossless raster tiles,
not separately for every playable region. Each colored source pixel retains the
population density of its underlying 1 km GHS-POP cell. At reveal time, the
browser loads only intersecting populated tiles and masks them to the selected
region before draping them over the globe.

City labels primarily use the 2020 population, names, and centroids from the
GHSL Urban Centre Database R2024A General Characteristics and GHSL themes.
Extract `GHS_UCDB_THEME_GHSL_GLOBE_R2024A.gpkg` to
`data/raw/GHSL_UCDB/`. GeoNames `cities500.txt`, stored in
`data/raw/GeoNames/`, supplies a single fallback label only when a playable
region contains no GHSL urban centre. Generate the shared population tiles and
the one-to-five largest urban-centre labels with:

```bash
npm run generate:population-tiles
```

The generated web assets are stored under `public/population-tiles/`; the raw
GHSL Urban Centre Database, GHS-POP, and GeoNames inputs remain ignored by Git.

To rebuild only the urban-centre labels without reading the GHS-POP raster or
rebuilding heatmap tiles, run:

```bash
npm run generate:city-labels
```

The game map uses Globe.GL's interactive 3D globe, combining Natural Earth
country outlines with an unlabeled 2020 EOxCloudless Sentinel-2 satellite
mosaic. Region outlines, guess markers, population-center markers, and result
paths are all rendered in the globe's 3D scene. On reveal, the population
raster and city labels are added to that same scene. Visual direction and
interaction patterns are based on
[Route Runner](https://github.com/mabode20/route-runner).
