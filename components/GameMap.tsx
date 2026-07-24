"use client";

import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import {
  type GeoJSONSource,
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
  Point,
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

const emptyPoint: FeatureCollection<Point> = {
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
      },
      centerPoint: {
        type: "geojson",
        data: emptyPoint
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
      },
      {
        id: "center-point",
        type: "circle",
        source: "centerPoint",
        paint: {
          "circle-radius": 10,
          "circle-color": "#ffd447",
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 4,
          "circle-opacity": 1,
          "circle-stroke-opacity": 1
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
  center: [number, number];
  longitudeSpan: number;
  minimumLatitude: number;
  maximumLatitude: number;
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
  const longitudeOffsets = positions.map(([longitude]) => {
    return ((longitude - circularLongitude + 540) % 360) - 180;
  });
  const latitudes = positions.map(([, latitude]) => latitude);
  const minimumLongitudeOffset = Math.min(...longitudeOffsets);
  const maximumLongitudeOffset = Math.max(...longitudeOffsets);
  const minimumLatitude = Math.min(...latitudes);
  const maximumLatitude = Math.max(...latitudes);
  const centerLongitude =
    ((circularLongitude +
      (minimumLongitudeOffset + maximumLongitudeOffset) / 2 +
      540) %
      360) -
    180;

  return {
    center: [
      centerLongitude,
      (minimumLatitude + maximumLatitude) / 2
    ],
    longitudeSpan: Math.max(
      0.5,
      maximumLongitudeOffset - minimumLongitudeOffset
    ),
    minimumLatitude,
    maximumLatitude
  };
}

function mercatorY(latitude: number): number {
  const clampedLatitude = Math.max(-85, Math.min(85, latitude));
  const radians = (clampedLatitude * Math.PI) / 180;

  return (
    (1 -
      Math.log(Math.tan(radians) + 1 / Math.cos(radians)) / Math.PI) /
    2
  );
}

function getTargetZoom(
  region: Region,
  viewportWidth: number,
  viewportHeight: number
): number {
  const view = getRegionView(region);
  const availableWidth = Math.max(180, viewportWidth - 176);
  const availableHeight = Math.max(180, viewportHeight - 176);
  const widthAtZoomZero = (view.longitudeSpan / 360) * 512;
  const heightAtZoomZero =
    Math.abs(
      mercatorY(view.maximumLatitude) -
        mercatorY(view.minimumLatitude)
    ) * 512;
  const horizontalZoom = Math.log2(
    availableWidth / Math.max(1, widthAtZoomZero)
  );
  const verticalZoom = Math.log2(
    availableHeight / Math.max(1, heightAtZoomZero)
  );

  return Math.max(
    0.65,
    Math.min(3.25, Math.min(horizontalZoom, verticalZoom) - 0.55)
  );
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

          for (let step = 0; step < 5; step += 1) {
            const progress = step / 5;
            sampledRing.push([
              startLongitude + longitudeDelta * progress,
              startLatitude + (endLatitude - startLatitude) * progress
            ]);
          }
        }

        const allVisible = sampledRing.every(([longitude, latitude]) =>
          isOnVisibleHemisphere(
            mapCenter.lng,
            mapCenter.lat,
            longitude,
            latitude
          )
        );
        let segmentOpen = false;

        const path = sampledRing
          .map(([longitude, latitude]) => {
            if (
              !isOnVisibleHemisphere(
                mapCenter.lng,
                mapCenter.lat,
                longitude,
                latitude
              )
            ) {
              segmentOpen = false;
              return "";
            }

            const projected = map.project([longitude, latitude]);
            const command = segmentOpen ? "L" : "M";
            segmentOpen = true;
            return `${command}${projected.x.toFixed(
              1
            )},${projected.y.toFixed(1)}`;
          })
          .filter(Boolean)
          .join(" ");

        return `${path}${allVisible ? " Z" : ""}`;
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
  element: SVGGElement | null,
  point: [number, number] | null
): void {
  if (!element || !point) {
    if (element) element.style.display = "none";
    return;
  }

  const [latitude, longitude] = point;
  const mapCenter = map.getCenter();

  if (
    !isOnVisibleHemisphere(
      mapCenter.lng,
      mapCenter.lat,
      longitude,
      latitude
    )
  ) {
    element.style.display = "none";
    return;
  }

  const projected = map.project([longitude, latitude]);
  element.style.display = "block";
  element.setAttribute(
    "transform",
    `translate(${projected.x.toFixed(1)} ${projected.y.toFixed(1)})`
  );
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
  const regionOutlineRef = useRef<SVGPathElement | null>(null);
  const guessPinRef = useRef<SVGGElement | null>(null);
  const centerPinRef = useRef<SVGGElement | null>(null);
  const updateMapOverlayRef = useRef<() => void>(() => {});
  const regionRef = useRef(region);
  const selectedPointRef = useRef(selectedPoint);
  const centerPointRef = useRef<[number, number] | null>(
    result ? region.center : null
  );
  const resultRef = useRef(result);
  const onSelectRef = useRef(onSelect);
  const [mapReady, setMapReady] = useState(false);
  const [openPin, setOpenPin] = useState<"guess" | "center" | null>(
    null
  );

  regionRef.current = region;
  selectedPointRef.current = selectedPoint;
  centerPointRef.current = result ? region.center : null;
  resultRef.current = result;
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!containerRef.current) return;

    const initialView = getRegionView(regionRef.current);
    const initialZoom = getTargetZoom(
      regionRef.current,
      containerRef.current.clientWidth,
      containerRef.current.clientHeight
    );

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: createGlobeStyle(regionRef.current, mapMode),
      center: initialView.center,
      zoom: initialZoom,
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

    const updateMapOverlay = () => {
      regionOutlineRef.current?.setAttribute(
        "d",
        createProjectedRegionPath(map, regionRef.current)
      );
      positionProjectedPin(
        map,
        guessPinRef.current,
        selectedPointRef.current
      );
      positionProjectedPin(
        map,
        centerPinRef.current,
        centerPointRef.current
      );
    };
    updateMapOverlayRef.current = updateMapOverlay;

    map.on("load", () => {
      setMapReady(true);
      updateMapOverlay();
    });
    map.on("render", updateMapOverlay);
    map.on("resize", updateMapOverlay);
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
      map.remove();
      mapRef.current = null;
      updateMapOverlayRef.current = () => {};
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

    updateMapOverlayRef.current();
    map.triggerRepaint();
  }, [mapReady, selectedPoint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    let nextFrame = 0;

    centerPointRef.current = result ? region.center : null;
    const updateCenterPin = () => {
      positionProjectedPin(
        map,
        centerPinRef.current,
        centerPointRef.current
      );
    };

    if (result) {
      const centerPoint: Feature<Point> = {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Point",
          coordinates: [region.center[1], region.center[0]]
        }
      };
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
      (map.getSource("centerPoint") as GeoJSONSource).setData(
        centerPoint
      );
      (map.getSource("resultLine") as GeoJSONSource).setData(line);
    } else {
      (map.getSource("centerPoint") as GeoJSONSource).setData(
        emptyPoint
      );
      (map.getSource("resultLine") as GeoJSONSource).setData(emptyLine);
    }
    updateCenterPin();
    updateMapOverlayRef.current();
    map.triggerRepaint();

    nextFrame = requestAnimationFrame(() => {
      updateCenterPin();
      map.triggerRepaint();
    });
    map.once("idle", updateCenterPin);

    return () => {
      cancelAnimationFrame(nextFrame);
      map.off("idle", updateCenterPin);
    };
  }, [mapReady, region, result]);

  return (
    <div className={`map-wrap globe-wrap ${result ? "revealed" : ""}`}>
      <div ref={containerRef} className="globe-map" aria-label="Interactive globe" />
      <svg className="globe-region-outline">
        <path ref={regionOutlineRef} aria-hidden="true" />
        <g
          ref={guessPinRef}
          className={`globe-map-pin guess ${
            openPin === "guess" ? "is-label-visible" : ""
          }`}
          role="button"
          tabIndex={0}
          aria-label="Your guess"
          onClick={(event) => {
            event.stopPropagation();
            setOpenPin((current) =>
              current === "guess" ? null : "guess"
            );
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            setOpenPin((current) =>
              current === "guess" ? null : "guess"
            );
          }}
        >
          <circle className="pin-halo" r="13" />
          <circle className="pin-dot" r="8" />
          <g className="pin-label guess-label" transform="translate(-42 -48)">
            <rect width="84" height="28" rx="8" />
            <text x="42" y="18">Your guess</text>
          </g>
        </g>
        <g
          ref={centerPinRef}
          className={`globe-map-pin center ${
            openPin === "center" ? "is-label-visible" : ""
          }`}
          role="button"
          tabIndex={0}
          aria-label="Population center"
          onClick={(event) => {
            event.stopPropagation();
            setOpenPin((current) =>
              current === "center" ? null : "center"
            );
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== " ") return;
            event.preventDefault();
            setOpenPin((current) =>
              current === "center" ? null : "center"
            );
          }}
        >
          <circle className="pin-hit-target" r="14" />
          <g className="pin-label center-label" transform="translate(-65 -50)">
            <rect width="130" height="30" rx="8" />
            <text x="65" y="19">Population center</text>
          </g>
        </g>
      </svg>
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
