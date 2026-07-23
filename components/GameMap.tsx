"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import {
  type GeoJSONSource,
  type LngLatBoundsLike,
  type Map as MapLibreMap,
  type MapMouseEvent,
  type StyleSpecification
} from "maplibre-gl";
import type {
  Feature,
  FeatureCollection,
  Geometry,
  LineString,
  MultiPolygon,
  Polygon
} from "geojson";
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

const countryOutlines = topojsonFeature(
  countriesTopology as never,
  countriesTopology.objects.countries as never
) as unknown as FeatureCollection<Geometry>;

const emptyLine: FeatureCollection<LineString> = {
  type: "FeatureCollection",
  features: []
};

function createOutsideMask(region: Region): Feature<Polygon> {
  const regionRing =
    region.geometry.geometry.type === "Polygon"
      ? region.geometry.geometry.coordinates[0]
      : region.geometry.geometry.coordinates[0][0];

  return {
    type: "Feature",
    properties: {},
    geometry: {
      type: "Polygon",
      coordinates: [
        [
          [-180, -85],
          [180, -85],
          [180, 85],
          [-180, 85],
          [-180, -85]
        ],
        [...regionRing].reverse()
      ]
    }
  };
}

function createGlobeStyle(region: Region, mapMode: MapMode): StyleSpecification {
  const easyVisibility = mapMode === "easy" ? "visible" : "none";

  return {
    version: 8,
    projection: { type: "globe" },
    sky: {
      "atmosphere-blend": [
        "interpolate",
        ["linear"],
        ["zoom"],
        0,
        1,
        5,
        0.65,
        7,
        0
      ]
    },
    sources: {
      satellite: {
        type: "raster",
        tiles: [
          "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg"
        ],
        tileSize: 256,
        maxzoom: 14,
        attribution:
          '<a href="https://cloudless.eox.at/">EOxCloudless</a> by EOX IT Services GmbH (modified Copernicus Sentinel data 2020)'
      },
      labels: {
        type: "raster",
        tiles: [
          "https://tiles.maps.eox.at/wmts/1.0.0/overlay_3857/default/g/{z}/{y}/{x}.png"
        ],
        tileSize: 256,
        maxzoom: 18,
        attribution:
          'Labels: &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>, rendering &copy; EOX and MapServer'
      },
      countries: {
        type: "geojson",
        data: countryOutlines
      },
      outside: {
        type: "geojson",
        data: createOutsideMask(region)
      },
      region: {
        type: "geojson",
        data: region.geometry
      },
      resultLine: {
        type: "geojson",
        data: emptyLine
      }
    },
    layers: [
      {
        id: "satellite",
        type: "raster",
        source: "satellite",
        layout: { visibility: "visible" },
        paint: {
          "raster-opacity": 1,
          "raster-brightness-max": 0.76,
          "raster-contrast": 0.16,
          "raster-saturation": -0.12,
          "raster-fade-duration": 180
        }
      },
      {
        id: "countries-fill",
        type: "fill",
        source: "countries",
        paint: {
          "fill-color": "#1d2430",
          "fill-opacity": mapMode === "hard" ? 0.08 : 0.16
        }
      },
      {
        id: "countries-line",
        type: "line",
        source: "countries",
        paint: {
          "line-color": "rgba(255, 249, 236, 0.64)",
          "line-width": 1,
          "line-opacity": 0.88
        }
      },
      {
        id: "outside-mask",
        type: "fill",
        source: "outside",
        paint: {
          "fill-color": "#353b47",
          "fill-opacity": mapMode === "hard" ? 0.66 : 0.58
        }
      },
      {
        id: "region-fill",
        type: "fill",
        source: "region",
        paint: {
          "fill-color": "#21d98b",
          "fill-opacity": 0
        }
      },
      {
        id: "region-glow",
        type: "line",
        source: "region",
        paint: {
          "line-color": "#ffd447",
          "line-width": 12,
          "line-blur": 5,
          "line-opacity": 0.72
        }
      },
      {
        id: "region-line",
        type: "line",
        source: "region",
        paint: {
          "line-color": "#ffd447",
          "line-width": 5,
          "line-opacity": 1
        }
      },
      {
        id: "labels",
        type: "raster",
        source: "labels",
        layout: { visibility: easyVisibility },
        paint: {
          "raster-opacity": mapMode === "easy" ? 1 : 0,
          "raster-fade-duration": 120
        }
      },
      {
        id: "result-line",
        type: "line",
        source: "resultLine",
        paint: {
          "line-color": "#fff9ec",
          "line-width": 3,
          "line-opacity": 0.9,
          "line-dasharray": [2, 3]
        }
      }
    ]
  };
}

function pointInRing(
  point: [number, number],
  ring: number[][]
): boolean {
  let inside = false;

  for (
    let current = 0, previous = ring.length - 1;
    current < ring.length;
    previous = current, current += 1
  ) {
    const [currentLongitude, currentLatitude] = ring[current];
    const [previousLongitude, previousLatitude] = ring[previous];
    const intersects =
      currentLatitude > point[1] !== previousLatitude > point[1] &&
      point[0] <
        ((previousLongitude - currentLongitude) *
          (point[1] - currentLatitude)) /
          (previousLatitude - currentLatitude) +
          currentLongitude;

    if (intersects) inside = !inside;
  }

  return inside;
}

function pointInPolygon(
  point: [number, number],
  polygon: number[][][]
): boolean {
  const [outerRing, ...holes] = polygon;
  return (
    pointInRing(point, outerRing) &&
    !holes.some((hole) => pointInRing(point, hole))
  );
}

function pointInGeometry(
  point: [number, number],
  geometry: Polygon | MultiPolygon
): boolean {
  if (geometry.type === "Polygon") {
    return pointInPolygon(point, geometry.coordinates);
  }

  return geometry.coordinates.some((polygon) =>
    pointInPolygon(point, polygon)
  );
}

function getRegionView(region: Region): {
  bounds: LngLatBoundsLike;
  center: [number, number];
} {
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

  const longitudes = positions.map(([longitude]) => longitude);
  const latitudes = positions.map(([, latitude]) => latitude);
  const minimumLongitude = Math.min(...longitudes);
  const maximumLongitude = Math.max(...longitudes);
  const minimumLatitude = Math.min(...latitudes);
  const maximumLatitude = Math.max(...latitudes);

  return {
    bounds: [
      [minimumLongitude, minimumLatitude],
      [maximumLongitude, maximumLatitude]
    ],
    center: [
      (minimumLongitude + maximumLongitude) / 2,
      (minimumLatitude + maximumLatitude) / 2
    ]
  };
}

function focusRegion(
  map: MapLibreMap,
  region: Region,
  animationFrame: { current: number | null },
  duration = 1200
): void {
  const view = getRegionView(region);
  const fittedCamera = map.cameraForBounds(view.bounds, {
    padding: 88,
    maxZoom: 4.5
  });
  const fittedZoom = fittedCamera?.zoom ?? 1.5;

  const targetZoom = Math.max(0.45, Math.min(4.2, fittedZoom - 0.75));
  const startCenter = map.getCenter();
  const startZoom = map.getZoom();
  const longitudeDelta =
    ((view.center[0] - startCenter.lng + 540) % 360) - 180;
  const latitudeDelta = view.center[1] - startCenter.lat;
  const zoomDelta = targetZoom - startZoom;
  const startedAt = performance.now();

  if (animationFrame.current !== null) {
    cancelAnimationFrame(animationFrame.current);
  }

  const animate = (now: number) => {
    const progress = Math.min(1, (now - startedAt) / duration);
    const easedProgress = 1 - Math.pow(1 - progress, 3);

    map.jumpTo({
      center: [
        startCenter.lng + longitudeDelta * easedProgress,
        startCenter.lat + latitudeDelta * easedProgress
      ],
      zoom: startZoom + zoomDelta * easedProgress,
      bearing: 0,
      pitch: 0
    });

    if (progress < 1) {
      animationFrame.current = requestAnimationFrame(animate);
    } else {
      animationFrame.current = null;
    }
  };

  animationFrame.current = requestAnimationFrame(animate);
}

function createProjectedRegionPath(
  map: MapLibreMap,
  region: Region
): string {
  const mapCenter = map.getCenter();
  const polygons =
    region.geometry.geometry.type === "Polygon"
      ? [region.geometry.geometry.coordinates]
      : region.geometry.geometry.coordinates;

  return polygons
    .flatMap((polygon) =>
      polygon.map((ring) => {
        const sampledRing: number[][] = [];

        for (let index = 0; index < ring.length - 1; index += 1) {
          const [startLongitude, startLatitude] = ring[index];
          const [endLongitude, endLatitude] = ring[index + 1];
          const longitudeDelta =
            ((endLongitude - startLongitude + 540) % 360) - 180;
          const subdivisions = 5;

          for (let step = 0; step < subdivisions; step += 1) {
            const progress = step / subdivisions;
            sampledRing.push([
              startLongitude + longitudeDelta * progress,
              startLatitude + (endLatitude - startLatitude) * progress
            ]);
          }
        }

        const allPointsAreVisible = sampledRing.every(
          ([longitude, latitude]) =>
            isOnVisibleHemisphere(
              mapCenter.lng,
              mapCenter.lat,
              longitude,
              latitude
            )
        );
        let segmentIsOpen = false;

        const path = sampledRing
          .map(([longitude, latitude]) => {
            const isVisible = isOnVisibleHemisphere(
              mapCenter.lng,
              mapCenter.lat,
              longitude,
              latitude
            );

            if (!isVisible) {
              segmentIsOpen = false;
              return "";
            }

            const projected = map.project([longitude, latitude]);
            const command = segmentIsOpen ? "L" : "M";
            segmentIsOpen = true;

            return `${command}${projected.x.toFixed(
              1
            )},${projected.y.toFixed(1)}`;
          })
          .filter(Boolean)
          .join(" ")
          .concat(allPointsAreVisible ? " Z" : "");

        return path;
      })
    )
    .join(" ");
}

function isOnVisibleHemisphere(
  centerLongitude: number,
  centerLatitude: number,
  longitude: number,
  latitude: number
): boolean {
  const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
  const centerLatitudeRadians = toRadians(centerLatitude);
  const latitudeRadians = toRadians(latitude);
  const longitudeDeltaRadians = toRadians(longitude - centerLongitude);
  const facingDotProduct =
    Math.sin(centerLatitudeRadians) * Math.sin(latitudeRadians) +
    Math.cos(centerLatitudeRadians) *
      Math.cos(latitudeRadians) *
      Math.cos(longitudeDeltaRadians);

  return facingDotProduct > 0.015;
}

function positionProjectedPin(
  map: MapLibreMap,
  element: HTMLDivElement | null,
  point: [number, number] | null
): void {
  if (!element || !point) return;

  const mapCenter = map.getCenter();
  const [latitude, longitude] = point;
  const isVisible = isOnVisibleHemisphere(
    mapCenter.lng,
    mapCenter.lat,
    longitude,
    latitude
  );

  if (!isVisible) {
    element.style.opacity = "0";
    return;
  }

  const projected = map.project([longitude, latitude]);
  element.style.opacity = "1";
  element.style.transform = `translate3d(${projected.x.toFixed(
    1
  )}px, ${projected.y.toFixed(1)}px, 0) translate(-50%, -50%)`;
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
  const mapRef = useRef<MapLibreMap | null>(null);
  const cameraAnimationFrameRef = useRef<number | null>(null);
  const cameraStartTimeoutRef = useRef<number | null>(null);
  const regionOverlayRef = useRef<SVGPathElement | null>(null);
  const guessPinRef = useRef<HTMLDivElement | null>(null);
  const centerPinRef = useRef<HTMLDivElement | null>(null);
  const regionRef = useRef(region);
  const resultRef = useRef(result);
  const selectedPointRef = useRef(selectedPoint);
  const onSelectRef = useRef(onSelect);
  const [mapReady, setMapReady] = useState(false);

  regionRef.current = region;
  resultRef.current = result;
  selectedPointRef.current = selectedPoint;
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!containerRef.current) return;

    const initialView = getRegionView(regionRef.current);
    const initialLongitude =
      ((initialView.center[0] + 150 + 540) % 360) - 180;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: createGlobeStyle(regionRef.current, mapMode),
      center: [
        initialLongitude,
        Math.max(-55, Math.min(55, -initialView.center[1] * 0.45))
      ],
      zoom: 0.75,
      minZoom: 0,
      maxZoom: 8,
      pitch: 0,
      attributionControl: false,
      renderWorldCopies: false,
      canvasContextAttributes: { antialias: true }
    });

    map.addControl(
      new maplibregl.AttributionControl({ compact: true }),
      "bottom-right"
    );
    map.getCanvas().style.cursor = "crosshair";

    const updateRegionOverlay = () => {
      if (regionOverlayRef.current) {
        regionOverlayRef.current.setAttribute(
          "d",
          createProjectedRegionPath(map, regionRef.current)
        );
      }

      positionProjectedPin(
        map,
        guessPinRef.current,
        selectedPointRef.current
      );
      positionProjectedPin(
        map,
        centerPinRef.current,
        resultRef.current ? regionRef.current.center : null
      );
    };
    const cancelCameraAnimation = () => {
      if (cameraStartTimeoutRef.current !== null) {
        window.clearTimeout(cameraStartTimeoutRef.current);
        cameraStartTimeoutRef.current = null;
      }
      if (cameraAnimationFrameRef.current === null) return;
      cancelAnimationFrame(cameraAnimationFrameRef.current);
      cameraAnimationFrameRef.current = null;
    };

    map.on("load", () => {
      setMapReady(true);
      updateRegionOverlay();
    });
    map.on("render", updateRegionOverlay);
    map.on("resize", updateRegionOverlay);
    containerRef.current.addEventListener(
      "pointerdown",
      cancelCameraAnimation
    );

    map.on("click", (event: MapMouseEvent) => {
      if (resultRef.current) return;

      const point: [number, number] = [
        event.lngLat.lng,
        event.lngLat.lat
      ];

      if (pointInGeometry(point, regionRef.current.geometry.geometry)) {
        onSelectRef.current([event.lngLat.lat, event.lngLat.lng]);
      }
    });

    const resizeObserver = new ResizeObserver(() => map.resize());
    resizeObserver.observe(containerRef.current);
    mapRef.current = map;

    return () => {
      resizeObserver.disconnect();
      cancelCameraAnimation();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    (map.getSource("region") as GeoJSONSource).setData(region.geometry);
    (map.getSource("outside") as GeoJSONSource).setData(
      createOutsideMask(region)
    );
    (map.getSource("resultLine") as GeoJSONSource).setData(emptyLine);

    const beginCameraAnimation = () => {
      if (cameraStartTimeoutRef.current !== null) {
        window.clearTimeout(cameraStartTimeoutRef.current);
      }

      cameraStartTimeoutRef.current = window.setTimeout(() => {
        cameraStartTimeoutRef.current = null;
        focusRegion(map, region, cameraAnimationFrameRef, 1650);
      }, 300);
    };

    if (map.areTilesLoaded()) {
      beginCameraAnimation();
    } else {
      map.once("idle", beginCameraAnimation);
    }

    return () => {
      map.off("idle", beginCameraAnimation);
      if (cameraStartTimeoutRef.current !== null) {
        window.clearTimeout(cameraStartTimeoutRef.current);
        cameraStartTimeoutRef.current = null;
      }
    };
  }, [mapReady, region]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    map.setLayoutProperty(
      "labels",
      "visibility",
      mapMode === "easy" ? "visible" : "none"
    );
    map.setPaintProperty(
      "countries-fill",
      "fill-opacity",
      mapMode === "hard" ? 0.08 : 0.16
    );
    map.setPaintProperty(
      "outside-mask",
      "fill-opacity",
      mapMode === "hard" ? 0.66 : 0.58
    );
    map.setPaintProperty(
      "labels",
      "raster-opacity",
      mapMode === "easy" ? 1 : 0
    );
  }, [mapMode, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    if (result) {
      positionProjectedPin(map, centerPinRef.current, region.center);
      positionProjectedPin(map, guessPinRef.current, selectedPointRef.current);

      const line: Feature<LineString> = {
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: [
            [result.point[1], result.point[0]],
            [region.center[1], region.center[0]]
          ]
        }
      };
      (map.getSource("resultLine") as GeoJSONSource).setData(line);
    } else {
      (map.getSource("resultLine") as GeoJSONSource).setData(emptyLine);
    }

    map.triggerRepaint();
  }, [mapReady, region, result]);

  useEffect(() => {
    if (!mapReady) return;
    const map = mapRef.current;
    if (!map) return;

    positionProjectedPin(map, guessPinRef.current, selectedPoint);
    map.triggerRepaint();
  }, [mapReady, selectedPoint]);

  return (
    <div className={`map-wrap globe-wrap ${result ? "revealed" : ""}`}>
      <div ref={containerRef} className="globe-map" aria-label="Interactive globe" />
      <svg className="globe-region-overlay" aria-hidden="true">
        <path ref={regionOverlayRef} />
      </svg>
      {selectedPoint && (
        <div
          ref={guessPinRef}
          className="globe-overlay-pin guess"
          aria-label="Your guess"
        >
          <span aria-hidden="true" />
          <small>Your guess</small>
        </div>
      )}
      {result && (
        <div
          ref={centerPinRef}
          className="globe-overlay-pin center"
          aria-label="Population center"
        >
          <span aria-hidden="true" />
          <small>Population center</small>
        </div>
      )}
      {!result && (
        <div className="map-instruction" aria-live="polite">
          {selectedPoint
            ? "Drag to spin · Tap elsewhere to adjust"
            : "Drag to spin · Tap inside the highlighted region"}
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
