"use client";

import { useEffect, useRef, useState } from "react";
import type { FeatureCollection, Geometry } from "geojson";
import type { GlobeInstance } from "globe.gl";
import { feature as topojsonFeature } from "topojson-client";
import countriesTopology from "world-atlas/countries-110m.json";
import type { Guess, Region } from "@/lib/game";

export type MapMode = "hard" | "easy";

type GameMapProps = {
  region: Region;
  selectedPoint: [number, number] | null;
  result: Guess | null;
  mapMode: MapMode;
  onSelect: (point: [number, number]) => void;
  onMapModeChange: (mode: MapMode) => void;
};

type NativePoint = {
  kind: "guess" | "center-halo" | "center";
  lat: number;
  lng: number;
  label: string;
  color: string;
};

type NativePath = {
  kind: "region" | "result";
  points: [number, number, number][];
};

type CityLabel = {
  name: string;
  lat: number;
  lng: number;
  rank: 1 | 2 | 3;
};

const SATELLITE_TILE_URL = (x: number, y: number, level: number) =>
  `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${level}/${y}/${x}.jpg`;

const countryOutlines = topojsonFeature(
  countriesTopology as never,
  countriesTopology.objects.countries as never
) as unknown as FeatureCollection<Geometry>;

const countryPolygons = countryOutlines.features
  .filter(
    ({ geometry }) =>
      geometry.type === "Polygon" || geometry.type === "MultiPolygon"
  )
  .map(({ id, geometry }) => ({
    id: String(id).padStart(3, "0"),
    geometry
  }));

const cities: CityLabel[] = [
  { name: "New York", lat: 40.71, lng: -74.01, rank: 1 },
  { name: "Los Angeles", lat: 34.05, lng: -118.24, rank: 2 },
  { name: "Mexico City", lat: 19.43, lng: -99.13, rank: 1 },
  { name: "São Paulo", lat: -23.55, lng: -46.63, rank: 1 },
  { name: "Buenos Aires", lat: -34.6, lng: -58.38, rank: 1 },
  { name: "Lima", lat: -12.05, lng: -77.04, rank: 2 },
  { name: "Bogotá", lat: 4.71, lng: -74.07, rank: 2 },
  { name: "Toronto", lat: 43.65, lng: -79.38, rank: 2 },
  { name: "Chicago", lat: 41.88, lng: -87.63, rank: 2 },
  { name: "Vancouver", lat: 49.28, lng: -123.12, rank: 3 },
  { name: "London", lat: 51.51, lng: -0.13, rank: 1 },
  { name: "Paris", lat: 48.86, lng: 2.35, rank: 1 },
  { name: "Madrid", lat: 40.42, lng: -3.7, rank: 2 },
  { name: "Berlin", lat: 52.52, lng: 13.41, rank: 2 },
  { name: "Rome", lat: 41.9, lng: 12.5, rank: 2 },
  { name: "Amsterdam", lat: 52.37, lng: 4.9, rank: 3 },
  { name: "Moscow", lat: 55.76, lng: 37.62, rank: 1 },
  { name: "Istanbul", lat: 41.01, lng: 28.98, rank: 1 },
  { name: "Kyiv", lat: 50.45, lng: 30.52, rank: 3 },
  { name: "Cairo", lat: 30.04, lng: 31.24, rank: 1 },
  { name: "Lagos", lat: 6.52, lng: 3.38, rank: 1 },
  { name: "Kinshasa", lat: -4.33, lng: 15.31, rank: 2 },
  { name: "Johannesburg", lat: -26.2, lng: 28.05, rank: 2 },
  { name: "Nairobi", lat: -1.29, lng: 36.82, rank: 2 },
  { name: "Addis Ababa", lat: 9.03, lng: 38.74, rank: 3 },
  { name: "Casablanca", lat: 33.57, lng: -7.59, rank: 3 },
  { name: "Riyadh", lat: 24.71, lng: 46.68, rank: 2 },
  { name: "Dubai", lat: 25.2, lng: 55.27, rank: 2 },
  { name: "Tehran", lat: 35.69, lng: 51.39, rank: 2 },
  { name: "Delhi", lat: 28.61, lng: 77.21, rank: 1 },
  { name: "Mumbai", lat: 19.08, lng: 72.88, rank: 1 },
  { name: "Bengaluru", lat: 12.97, lng: 77.59, rank: 2 },
  { name: "Karachi", lat: 24.86, lng: 67.01, rank: 1 },
  { name: "Dhaka", lat: 23.81, lng: 90.41, rank: 1 },
  { name: "Colombo", lat: 6.93, lng: 79.86, rank: 3 },
  { name: "Beijing", lat: 39.9, lng: 116.41, rank: 1 },
  { name: "Shanghai", lat: 31.23, lng: 121.47, rank: 1 },
  { name: "Guangzhou", lat: 23.13, lng: 113.26, rank: 2 },
  { name: "Chengdu", lat: 30.57, lng: 104.07, rank: 2 },
  { name: "Tokyo", lat: 35.68, lng: 139.69, rank: 1 },
  { name: "Seoul", lat: 37.57, lng: 126.98, rank: 1 },
  { name: "Osaka", lat: 34.69, lng: 135.5, rank: 2 },
  { name: "Bangkok", lat: 13.76, lng: 100.5, rank: 1 },
  { name: "Ho Chi Minh City", lat: 10.82, lng: 106.63, rank: 2 },
  { name: "Manila", lat: 14.6, lng: 120.98, rank: 1 },
  { name: "Jakarta", lat: -6.21, lng: 106.85, rank: 1 },
  { name: "Singapore", lat: 1.35, lng: 103.82, rank: 2 },
  { name: "Kuala Lumpur", lat: 3.14, lng: 101.69, rank: 3 },
  { name: "Sydney", lat: -33.87, lng: 151.21, rank: 1 },
  { name: "Melbourne", lat: -37.81, lng: 144.96, rank: 2 },
  { name: "Perth", lat: -31.95, lng: 115.86, rank: 3 },
  { name: "Auckland", lat: -36.85, lng: 174.76, rank: 3 }
];

function getRegionView(region: Region) {
  const positions: number[][] = [];

  if (region.geometry.geometry.type === "Polygon") {
    region.geometry.geometry.coordinates.forEach((ring) =>
      positions.push(...ring)
    );
  } else {
    region.geometry.geometry.coordinates.forEach((polygon) =>
      polygon.forEach((ring) => positions.push(...ring))
    );
  }

  const longitudeVectors = positions.map(([longitude]) => {
    const radians = (longitude * Math.PI) / 180;
    return [Math.cos(radians), Math.sin(radians)];
  });
  const circularLongitude =
    (Math.atan2(
      longitudeVectors.reduce((sum, [, sine]) => sum + sine, 0),
      longitudeVectors.reduce((sum, [cosine]) => sum + cosine, 0)
    ) *
      180) /
    Math.PI;
  const longitudeOffsets = positions.map(
    ([longitude]) => ((longitude - circularLongitude + 540) % 360) - 180
  );
  const latitudes = positions.map(([, latitude]) => latitude);
  const minimumLongitude = Math.min(...longitudeOffsets);
  const maximumLongitude = Math.max(...longitudeOffsets);
  const minimumLatitude = Math.min(...latitudes);
  const maximumLatitude = Math.max(...latitudes);

  return {
    lat: (minimumLatitude + maximumLatitude) / 2,
    lng:
      ((circularLongitude +
        (minimumLongitude + maximumLongitude) / 2 +
        540) %
        360) -
      180,
    span: Math.max(
      maximumLongitude - minimumLongitude,
      maximumLatitude - minimumLatitude
    )
  };
}

function getCameraAltitude(region: Region): number {
  const { span } = getRegionView(region);
  return Math.max(0.62, Math.min(2.05, (0.58 + span / 34) * 0.86));
}

function getMarkerRadius(altitude: number, kind: NativePoint["kind"]): number {
  const wideViewBoost = Math.max(0, altitude - 0.9) * 0.17;
  const zoomAdjustedRadius = Math.max(
    0.09,
    Math.min(0.5, altitude * 0.185 + wideViewBoost)
  );

  if (kind === "center-halo") return zoomAdjustedRadius * 1.42;
  if (kind === "center") return zoomAdjustedRadius * 1.08;
  return zoomAdjustedRadius;
}

function createRegionPaths(region: Region): NativePath[] {
  const polygons =
    region.geometry.geometry.type === "Polygon"
      ? [region.geometry.geometry.coordinates]
      : region.geometry.geometry.coordinates;

  return polygons.flatMap((polygon) =>
    polygon.map((ring) => ({
        kind: "region" as const,
        points: ring.map(
          ([lng, lat]) => [lat, lng, 0.008] as [number, number, number]
        )
      }))
  );
}

function visibleCities(altitude: number): CityLabel[] {
  if (altitude > 1.65) return cities.filter(({ rank }) => rank === 1);
  if (altitude > 0.95) return cities.filter(({ rank }) => rank <= 2);
  return cities;
}

function createPoints(
  selectedPoint: [number, number] | null,
  result: Guess | null,
  region: Region
): NativePoint[] {
  const points: NativePoint[] = [];

  if (selectedPoint) {
    points.push({
      kind: "guess",
      lat: selectedPoint[0],
      lng: selectedPoint[1],
      label: "Your guess",
      color: "#2f6df6"
    });
  }

  if (result) {
    points.push({
      kind: "center-halo",
      lat: region.center[0],
      lng: region.center[1],
      label: "Population center",
      color: "#000000"
    });
    points.push({
      kind: "center",
      lat: region.center[0],
      lng: region.center[1],
      label: "Population center",
      color: "#ffd447"
    });
  }

  return points;
}

function createPaths(region: Region, result: Guess | null): NativePath[] {
  const paths = createRegionPaths(region);

  if (result) {
    paths.push({
      kind: "result",
      points: [
        [result.point[0], result.point[1], 0.018],
        [region.center[0], region.center[1], 0.018]
      ]
    });
  }

  return paths;
}

export default function GameMap({
  region,
  selectedPoint,
  result,
  mapMode,
  onSelect,
  onMapModeChange
}: GameMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const globeRef = useRef<GlobeInstance | null>(null);
  const regionRef = useRef(region);
  const resultRef = useRef(result);
  const onSelectRef = useRef(onSelect);
  const mapModeRef = useRef(mapMode);
  const [globeReady, setGlobeReady] = useState(false);
  const [activePointLabel, setActivePointLabel] = useState<string | null>(null);

  regionRef.current = region;
  resultRef.current = result;
  onSelectRef.current = onSelect;
  mapModeRef.current = mapMode;

  useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    const container = containerRef.current;
    if (!container) return;

    void import("globe.gl").then(({ default: Globe }) => {
      if (disposed) return;

      const view = getRegionView(regionRef.current);
      const altitude = getCameraAltitude(regionRef.current);
      const globe = new Globe(container, {
        animateIn: false,
        waitForGlobeReady: true
      });

      globe
        .width(container.clientWidth)
        .height(container.clientHeight)
        .backgroundColor("rgba(0,0,0,0)")
        .showAtmosphere(true)
        .atmosphereColor("#8bc8ff")
        .atmosphereAltitude(0.12)
        .globeTileEngineUrl(SATELLITE_TILE_URL)
        .globeTileEngineMaxLevel(8)
        .polygonsData(
          countryPolygons.filter(
            ({ id }) =>
              !regionRef.current.memberBoundaryIds?.includes(id)
          )
        )
        .polygonGeoJsonGeometry("geometry")
        .polygonCapColor("rgba(0,0,0,0)")
        .polygonSideColor("rgba(0,0,0,0)")
        .polygonStrokeColor("rgba(255,249,236,0.55)")
        .polygonAltitude(0.003)
        .polygonsTransitionDuration(0)
        .pathPoints("points")
        .pathPointLat((point: [number, number, number]) => point[0])
        .pathPointLng((point: [number, number, number]) => point[1])
        .pathPointAlt((point: [number, number, number]) => point[2])
        .pathColor((path: object) => {
          const kind = (path as NativePath).kind;
          if (kind === "region") return "#ffd447";
          return "#fff9ec";
        })
        .pathStroke((path: object) => {
          const kind = (path as NativePath).kind;
          if (kind === "region") return 2.58;
          return 0.16;
        })
        .pathDashLength((path: object) =>
          (path as NativePath).kind === "result" ? 0.35 : 1
        )
        .pathDashGap((path: object) =>
          (path as NativePath).kind === "result" ? 0.22 : 0
        )
        .pathTransitionDuration(0)
        .pathsData(createRegionPaths(regionRef.current))
        .pointLat("lat")
        .pointLng("lng")
        .pointColor("color")
        .pointLabel("label")
        .pointAltitude((point) => {
          const kind = (point as NativePoint).kind;
          if (kind === "center-halo") return 0.0185;
          if (kind === "center") return 0.0195;
          return 0.018;
        })
        .pointRadius((point) =>
          getMarkerRadius(altitude, (point as NativePoint).kind)
        )
        .pointResolution(24)
        .pointsTransitionDuration(0)
        .labelLat("lat")
        .labelLng("lng")
        .labelText("name")
        .labelColor("rgba(255,255,255,0.95)")
        .labelAltitude(0.018)
        .labelSize(0.55)
        .labelIncludeDot(true)
        .labelDotRadius(0.2)
        .labelResolution(3)
        .labelsTransitionDuration(0)
        .labelsData(
          mapModeRef.current === "easy" ? visibleCities(altitude) : []
        )
        .onZoom(({ altitude: zoomAltitude }) => {
          globe.pointRadius((point) =>
            getMarkerRadius(zoomAltitude, (point as NativePoint).kind)
          );
          if (mapModeRef.current === "easy") {
            globe.labelsData(visibleCities(zoomAltitude));
          }
        })
        .onPointClick((point) => {
          const marker = point as NativePoint;
          setActivePointLabel((current) =>
            current === marker.label ? null : marker.label
          );
        })
        .onPointHover((point) => {
          container.style.cursor = point ? "pointer" : "crosshair";
        })
        .onGlobeClick(({ lat, lng }) => {
          if (!resultRef.current) {
            onSelectRef.current([lat, lng]);
          }
        })
        .onPolygonClick((_polygon, _event, { lat, lng }) => {
          if (!resultRef.current) {
            onSelectRef.current([lat, lng]);
          }
        })
        .pointOfView({ lat: view.lat, lng: view.lng, altitude }, 0);

      const controls = globe.controls();
      controls.enablePan = false;
      controls.enableDamping = true;
      controls.dampingFactor = 0.08;
      controls.autoRotate = false;
      controls.minDistance = globe.getGlobeRadius() * 1.12;
      controls.maxDistance = globe.getGlobeRadius() * 4.2;

      resizeObserver = new ResizeObserver(() => {
        globe
          .width(container.clientWidth)
          .height(container.clientHeight);
      });
      resizeObserver.observe(container);
      globeRef.current = globe;
      setGlobeReady(true);
    });

    return () => {
      disposed = true;
      resizeObserver?.disconnect();
      globeRef.current?._destructor();
      globeRef.current = null;
    };
  }, []);

  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !globeReady) return;

    globe
      .pointsData(createPoints(selectedPoint, result, region))
      .pathsData(createPaths(region, result));

    setActivePointLabel(null);
  }, [globeReady, region, result, selectedPoint]);

  useEffect(() => {
    const globe = globeRef.current;
    if (!globe || !globeReady) return;

    const altitude = globe.pointOfView().altitude;
    globe.labelsData(mapMode === "easy" ? visibleCities(altitude) : []);
  }, [globeReady, mapMode]);

  return (
    <div className={`map-wrap globe-wrap ${result ? "revealed" : ""}`}>
      <div
        ref={containerRef}
        className="globe-map"
        aria-label="Interactive globe"
      />
      {activePointLabel && (
        <button
          type="button"
          className="point-click-label"
          onClick={() => setActivePointLabel(null)}
        >
          {activePointLabel}
        </button>
      )}
      {!result && (
        <div className="map-instruction" aria-live="polite">
          {selectedPoint
            ? "Drag to spin · Tap elsewhere to adjust"
            : "Drag to spin · Tap anywhere to place your guess"}
        </div>
      )}
      <div className="map-mode-toggle" aria-label="Map difficulty">
        <button
          type="button"
          className={mapMode === "hard" ? "active" : ""}
          aria-pressed={mapMode === "hard"}
          onClick={() => onMapModeChange("hard")}
        >
          Hard
          <small>Satellite</small>
        </button>
        <button
          type="button"
          className={mapMode === "easy" ? "active" : ""}
          aria-pressed={mapMode === "easy"}
          onClick={() => onMapModeChange("easy")}
        >
          Easy
          <small>Cities</small>
        </button>
      </div>
    </div>
  );
}
