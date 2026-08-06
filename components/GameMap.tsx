"use client";

import { useEffect, useRef, useState } from "react";
import type { FeatureCollection, Geometry } from "geojson";
import type { GlobeInstance } from "globe.gl";
import type { Object3D } from "three";
import { feature as topojsonFeature } from "topojson-client";
import countriesTopology from "world-atlas/countries-110m.json";
import type { Guess, Region } from "@/lib/game";
import {
  consumePreparedPopulationOverlay,
  disposePopulationOverlay,
  preparePopulationOverlay,
  type PopulationCityLeader,
  type PopulationCityLabel
} from "@/lib/population-overlay";

type GameMapProps = {
  region: Region;
  nextRegion?: Region;
  selectedPoint: [number, number] | null;
  result: Guess | null;
  onSelect: (point: [number, number]) => void;
  reviewMode?: boolean;
};

type NativePoint = {
  kind: "guess" | "center-halo" | "center";
  lat: number;
  lng: number;
  label: string;
  color: string;
};

type NativePath = {
  kind: "region" | "result" | "city-label";
  points: [number, number, number][];
};

type NativeHtmlLabel = PopulationCityLabel & {
  element: HTMLDivElement;
  role: "label" | "city-pin";
};

const SATELLITE_TILE_URL = (x: number, y: number, level: number) =>
  `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${level}/${y}/${x}.jpg`;
const TOP_CITY_LABEL_ALTITUDE = 0.5;
const ALL_CITY_LABELS_ALTITUDE = 0.3;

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
  const clampedAltitude = Math.max(0.35, Math.min(2.05, altitude));
  const zoomAdjustedRadius = Math.max(
    0.08,
    Math.min(1, 0.08 + 0.22 * clampedAltitude ** 2)
  );

  if (kind === "center-halo") return zoomAdjustedRadius * 1.42;
  if (kind === "center") return zoomAdjustedRadius * 1.08;
  return zoomAdjustedRadius;
}

function updateCityLabelScale(
  container: HTMLDivElement,
  altitude: number
) {
  const zoomProgress = Math.max(
    0,
    Math.min(1, (altitude - 0.65) / (2.05 - 0.65))
  );
  const scale = 1 - zoomProgress * 0.3;
  container.style.setProperty("--city-label-scale", scale.toFixed(3));
}

function updateCityLabelVisibility(
  container: HTMLDivElement,
  altitude: number
) {
  container.classList.toggle(
    "top-city-label-visible",
    altitude <= TOP_CITY_LABEL_ALTITUDE
  );
  container.classList.toggle(
    "all-city-labels-visible",
    altitude < ALL_CITY_LABELS_ALTITUDE
  );
  container.dataset.cameraAltitude = altitude.toFixed(2);
}

function updateCityLabelCollisions(
  container: HTMLDivElement,
  altitude: number
) {
  const showAllCities = altitude < ALL_CITY_LABELS_ALTITUDE;
  const showTopCity = altitude <= TOP_CITY_LABEL_ALTITUDE;
  const cityElements = Array.from(
    container.querySelectorAll<HTMLElement>(
      ".city-html-label, .city-html-pin"
    )
  );

  cityElements.forEach((element) =>
    element.classList.remove("city-label-collision-hidden")
  );

  const labels = cityElements
    .filter((element) => element.classList.contains("city-html-label"))
    .filter(
      (element) =>
        showAllCities ||
        (showTopCity && element.dataset.topCity === "true")
    )
    .filter((element) => element.style.visibility !== "hidden")
    .sort(
      (first, second) =>
        Number(second.dataset.population) -
        Number(first.dataset.population)
    );
  const populationCenterLabel = container.querySelector<HTMLElement>(
    ".population-center-html-label"
  );
  const populationCenterContent =
    populationCenterLabel?.querySelector<HTMLElement>(
      ".population-html-label-content"
    );
  const occupiedRects: DOMRect[] =
    populationCenterLabel &&
    populationCenterLabel.style.visibility !== "hidden"
      ? [
          (
            populationCenterContent ?? populationCenterLabel
          ).getBoundingClientRect()
        ]
      : [];
  const hiddenCityIds = new Set<string>();

  labels.forEach((label) => {
    const content = label.querySelector<HTMLElement>(
      ".population-html-label-content"
    );
    const bounds = (content ?? label).getBoundingClientRect();
    if (bounds.width === 0 || bounds.height === 0) return;

    const overlapsMorePopulousLabel = occupiedRects.some(
      (occupied) =>
        bounds.left < occupied.right &&
        bounds.right > occupied.left &&
        bounds.top < occupied.bottom &&
        bounds.bottom > occupied.top
    );

    if (overlapsMorePopulousLabel) {
      label.classList.add("city-label-collision-hidden");
      if (label.dataset.cityId) hiddenCityIds.add(label.dataset.cityId);
      return;
    }

    occupiedRects.push(bounds);
  });

  cityElements.forEach((element) => {
    if (
      element.dataset.cityId &&
      hiddenCityIds.has(element.dataset.cityId)
    ) {
      element.classList.add("city-label-collision-hidden");
    }
  });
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
          ([lng, lat]) => [lat, lng, 0.002] as [number, number, number]
        )
      }))
  );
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
        [result.point[0], result.point[1], 0.0045],
        [region.center[0], region.center[1], 0.0045]
      ]
    });
  }

  return paths;
}

function createCityLeaderPaths(
  leaders: PopulationCityLeader[]
): NativePath[] {
  return leaders.map(({ start, end }) => ({
    kind: "city-label",
    points: [
      [start[0], start[1], 0.00325],
      [end[0], end[1], 0.00325]
    ]
  }));
}

function createPopulationCenterLabels(
  region: Region
): PopulationCityLabel[] {
  const labelLatitude =
    region.center[0] > 88.8
      ? region.center[0] - 0.28
      : region.center[0] + 0.28;
  const baseLabel = {
    id: `${region.id}-population-center`,
    name: "Population center",
    kind: "population-center" as const,
    lat: labelLatitude,
    lng: region.center[1],
    actualLat: region.center[0],
    actualLng: region.center[1],
    population: 0
  };

  return [baseLabel];
}

function createPopulationHtmlLabels(
  labels: PopulationCityLabel[]
): NativeHtmlLabel[] {
  const topCity = labels
    .filter((label) => label.kind === "city")
    .reduce<PopulationCityLabel | null>(
      (largest, label) =>
        largest === null || label.population > largest.population
          ? label
          : largest,
      null
    );

  return labels.flatMap((label) => {
    const element = document.createElement("div");
    const isTopCity = label.kind === "city" && label.id === topCity?.id;
    element.className = `population-html-label ${
      label.kind === "population-center"
        ? "population-center-html-label"
        : `city-html-label${isTopCity ? " top-city-html-label" : ""}`
    }`;
    element.setAttribute("aria-hidden", "true");
    element.dataset.cityId = label.id;
    element.dataset.population = String(label.population);
    element.dataset.topCity = String(isTopCity);

    const content = document.createElement("div");
    content.className = "population-html-label-content";

    const name = document.createElement("strong");
    name.className = "population-html-label-name";
    name.textContent = label.name;
    content.append(name);

    if (label.kind === "city") {
      const population = document.createElement("span");
      population.className = "population-html-label-population";
      population.textContent = `(${label.population.toLocaleString("en-US")})`;
      content.append(population);
    }

    element.append(content);
    const labelElement: NativeHtmlLabel = {
      ...label,
      element,
      role: "label"
    };
    if (label.kind !== "city") return [labelElement];

    const pinElement = document.createElement("div");
    pinElement.className = `city-html-pin${
      isTopCity ? " top-city-html-pin" : ""
    }`;
    pinElement.setAttribute("aria-hidden", "true");
    pinElement.dataset.cityId = label.id;
    pinElement.dataset.population = String(label.population);
    pinElement.dataset.topCity = String(isTopCity);
    const pinDot = document.createElement("span");
    pinDot.className = "city-html-pin-dot";
    pinElement.append(pinDot);

    return [
      labelElement,
      {
        ...label,
        lat: label.actualLat,
        lng: label.actualLng,
        element: pinElement,
        role: "city-pin"
      }
    ];
  });
}

export default function GameMap({
  region,
  nextRegion,
  selectedPoint,
  result,
  onSelect,
  reviewMode = false
}: GameMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const globeRef = useRef<GlobeInstance | null>(null);
  const regionRef = useRef(region);
  const resultRef = useRef(result);
  const onSelectRef = useRef(onSelect);
  const reviewModeRef = useRef(reviewMode);
  const populationOverlayRef = useRef<Object3D[]>([]);
  const cityLeaderPathsRef = useRef<NativePath[]>([]);
  const [globeReady, setGlobeReady] = useState(false);
  const [activePointLabel, setActivePointLabel] = useState<string | null>(null);

  regionRef.current = region;
  resultRef.current = result;
  onSelectRef.current = onSelect;
  reviewModeRef.current = reviewMode;

  useEffect(() => {
    let disposed = false;
    let resizeObserver: ResizeObserver | null = null;
    let collisionFrame: number | null = null;
    let controlsChangeHandler: (() => void) | null = null;
    const container = containerRef.current;
    if (!container) return;
    if (
      new URLSearchParams(window.location.search).has("debugZoom")
    ) {
      container.classList.add("show-zoom-debug");
    }

    void import("globe.gl").then(({ default: Globe }) => {
      if (disposed) return;

      const view = getRegionView(regionRef.current);
      const altitude = getCameraAltitude(regionRef.current);
      updateCityLabelScale(container, altitude);
      updateCityLabelVisibility(container, altitude);
      const globe = new Globe(container, {
        animateIn: false,
        waitForGlobeReady: true
      });
      const scheduleCityCollisionUpdate = (cameraAltitude: number) => {
        if (collisionFrame !== null) cancelAnimationFrame(collisionFrame);
        collisionFrame = requestAnimationFrame(() => {
          collisionFrame = requestAnimationFrame(() => {
            collisionFrame = null;
            updateCityLabelCollisions(container, cameraAltitude);
          });
        });
      };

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
        .polygonAltitude(0.00075)
        .polygonsTransitionDuration(0)
        .customLayerData([])
        .customThreeObject((object) => object as Object3D)
        .customThreeObjectUpdate(() => undefined)
        .htmlElementsData([])
        .htmlLat("lat")
        .htmlLng("lng")
        .htmlAltitude(0.004)
        .htmlElement((label: object) =>
          (label as NativeHtmlLabel).element
        )
        .htmlElementVisibilityModifier((element, isVisible) => {
          element.style.visibility = isVisible ? "visible" : "hidden";
        })
        .htmlTransitionDuration(0)
        .pathPoints("points")
        .pathPointLat((point: [number, number, number]) => point[0])
        .pathPointLng((point: [number, number, number]) => point[1])
        .pathPointAlt((point: [number, number, number]) => point[2])
        .pathColor((path: object) => {
          const kind = (path as NativePath).kind;
          if (kind === "region") return "#ffd447";
          if (kind === "city-label") return "#050608";
          return "#fff9ec";
        })
        .pathStroke((path: object) => {
          const kind = (path as NativePath).kind;
          if (kind === "region") return 2.58;
          if (kind === "city-label") return 0.07;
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
          if (kind === "center-halo") return 0.004625;
          if (kind === "center") return 0.004875;
          return 0.0045;
        })
        .pointRadius((point) =>
          getMarkerRadius(altitude, (point as NativePoint).kind)
        )
        .pointResolution(24)
        .pointsTransitionDuration(0)
        .onZoom(({ altitude: zoomAltitude }) => {
          globe.pointRadius((point) =>
            getMarkerRadius(zoomAltitude, (point as NativePoint).kind)
          );
          updateCityLabelScale(container, zoomAltitude);
          updateCityLabelVisibility(container, zoomAltitude);
          scheduleCityCollisionUpdate(zoomAltitude);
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
          if (!resultRef.current && !reviewModeRef.current) {
            onSelectRef.current([lat, lng]);
          }
        })
        .onPolygonClick((_polygon, _event, { lat, lng }) => {
          if (!resultRef.current && !reviewModeRef.current) {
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
      controlsChangeHandler = () => {
        scheduleCityCollisionUpdate(globe.pointOfView().altitude);
      };
      controls.addEventListener("change", controlsChangeHandler);

      resizeObserver = new ResizeObserver(() => {
        globe
          .width(container.clientWidth)
          .height(container.clientHeight);
        scheduleCityCollisionUpdate(globe.pointOfView().altitude);
      });
      resizeObserver.observe(container);
      globeRef.current = globe;
      setGlobeReady(true);
    });

    return () => {
      disposed = true;
      if (collisionFrame !== null) cancelAnimationFrame(collisionFrame);
      resizeObserver?.disconnect();
      if (controlsChangeHandler) {
        globeRef.current
          ?.controls()
          .removeEventListener("change", controlsChangeHandler);
      }
      disposePopulationOverlay(populationOverlayRef.current);
      populationOverlayRef.current = [];
      cityLeaderPathsRef.current = [];
      globeRef.current?._destructor();
      globeRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (reviewMode) return;
    let cancelled = false;

    void preparePopulationOverlay(region)
      .then(() => {
        if (!cancelled && nextRegion) {
          void preparePopulationOverlay(nextRegion).catch((error: unknown) => {
            if (!cancelled) {
              console.error(
                "Unable to prepare the next population overlay.",
                error
              );
            }
          });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error(
            "Unable to prepare the current population overlay.",
            error
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [nextRegion, region, reviewMode]);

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
    let cancelled = false;

    disposePopulationOverlay(populationOverlayRef.current);
    populationOverlayRef.current = [];
    cityLeaderPathsRef.current = [];
    globe
      .customLayerData([])
      .htmlElementsData([])
      .pathsData(createPaths(region, result));
    if (!result) return;

    void consumePreparedPopulationOverlay(region)
      .then(({ objects, labels, leaders }) => {
        if (cancelled) {
          disposePopulationOverlay(objects);
          return;
        }
        const cityLeaderPaths = createCityLeaderPaths(leaders);
        const centerLabels = createPopulationCenterLabels(region);
        const centerLatitude = centerLabels[0].lat;
        cityLeaderPaths.push({
          kind: "city-label",
          points: [
            [region.center[0], region.center[1], 0.00325],
            [centerLatitude, region.center[1], 0.00325]
          ]
        });
        const htmlLabels = createPopulationHtmlLabels([
          ...labels,
          ...centerLabels
        ]);
        populationOverlayRef.current = objects;
        cityLeaderPathsRef.current = cityLeaderPaths;
        globe
          .customLayerData(objects)
          .htmlElementsData(htmlLabels)
          .pathsData([
            ...createPaths(region, result),
            ...cityLeaderPaths
          ]);
        requestAnimationFrame(() => {
          if (!cancelled && containerRef.current) {
            updateCityLabelCollisions(
              containerRef.current,
              globe.pointOfView().altitude
            );
          }
        });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          console.error("Unable to load population reveal overlay.", error);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [globeReady, region, result]);

  return (
    <div className={`map-wrap globe-wrap ${result ? "revealed" : ""} ${reviewMode ? "review-map-mode" : ""}`}>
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
    </div>
  );
}
