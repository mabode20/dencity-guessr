"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArcType,
  BoundingSphere,
  Cartesian2,
  Cartesian3,
  Cartographic,
  Color,
  EasingFunction,
  Entity,
  HeadingPitchRange,
  HorizontalOrigin,
  ImageryLayer,
  LabelStyle,
  Math as CesiumMath,
  PolylineDashMaterialProperty,
  PolylineGlowMaterialProperty,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
  UrlTemplateImageryProvider,
  VerticalOrigin,
  Viewer
} from "cesium";
import type { Geometry, MultiPolygon, Polygon } from "geojson";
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

type CountryFeature = {
  geometry: Geometry;
};

const countryOutlines = topojsonFeature(
  countriesTopology as never,
  countriesTopology.objects.countries as never
) as unknown as { features: CountryFeature[] };

const SATELLITE_URL =
  "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/{z}/{y}/{x}.jpg";
const LABELS_URL =
  "https://tiles.maps.eox.at/wmts/1.0.0/overlay_3857/default/g/{z}/{y}/{x}.png";
const OUTLINE_HEIGHT_METERS = 12_000;
const PIN_HEIGHT_METERS = 18_000;

function pointInRing(point: [number, number], ring: number[][]): boolean {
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

function getPolygonRings(
  geometry: Polygon | MultiPolygon
): number[][][] {
  if (geometry.type === "Polygon") {
    return geometry.coordinates;
  }

  return geometry.coordinates.flat();
}

function ringToPositions(
  ring: number[][],
  height = OUTLINE_HEIGHT_METERS
): Cartesian3[] {
  return ring.map(([longitude, latitude]) =>
    Cartesian3.fromDegrees(longitude, latitude, height)
  );
}

function addCountryOutlines(viewer: Viewer): void {
  const material = Color.fromCssColorString("#fff9ec").withAlpha(0.56);

  countryOutlines.features.forEach(({ geometry }) => {
    if (geometry.type !== "Polygon" && geometry.type !== "MultiPolygon") {
      return;
    }

    getPolygonRings(geometry).forEach((ring) => {
      if (ring.length < 2) return;

      viewer.entities.add({
        polyline: {
          positions: ringToPositions(ring, 4_000),
          width: 1,
          material,
          arcType: ArcType.GEODESIC
        }
      });
    });
  });
}

function addRegionOutline(viewer: Viewer, region: Region): Entity[] {
  const outlineEntities: Entity[] = [];
  const material = new PolylineGlowMaterialProperty({
    color: Color.fromCssColorString("#ffd447"),
    glowPower: 0.3,
    taperPower: 1
  });

  getPolygonRings(region.geometry.geometry).forEach((ring) => {
    if (ring.length < 2) return;

    outlineEntities.push(
      viewer.entities.add({
        id: `region-${region.id}-${outlineEntities.length}`,
        polyline: {
          positions: ringToPositions(ring),
          width: 8,
          material,
          arcType: ArcType.GEODESIC
        }
      })
    );
  });

  return outlineEntities;
}

function getRegionBoundingSphere(region: Region): BoundingSphere {
  const positions = getPolygonRings(region.geometry.geometry).flatMap((ring) =>
    ringToPositions(ring)
  );
  const fittedSphere = BoundingSphere.fromPoints(positions);

  return new BoundingSphere(fittedSphere.center, fittedSphere.radius * 1.45);
}

function flyToRegion(viewer: Viewer, region: Region): void {
  const boundingSphere = getRegionBoundingSphere(region);
  const peakHeight = Math.max(
    8_000_000,
    boundingSphere.radius * 3.2
  );

  viewer.camera.cancelFlight();
  viewer.camera.flyToBoundingSphere(boundingSphere, {
    duration: 1.65,
    offset: new HeadingPitchRange(0, -Math.PI / 2, 0),
    maximumHeight: peakHeight,
    pitchAdjustHeight: peakHeight * 0.65,
    easingFunction: EasingFunction.CUBIC_IN_OUT
  });
}

function addPin(
  viewer: Viewer,
  point: [number, number],
  kind: "guess" | "center",
  showLabel: boolean
): Entity {
  const isCenter = kind === "center";
  const label = isCenter ? "Population center" : "Your guess";
  const color = Color.fromCssColorString(isCenter ? "#ffd447" : "#2f6df6");

  return viewer.entities.add({
    position: Cartesian3.fromDegrees(
      point[1],
      point[0],
      PIN_HEIGHT_METERS
    ),
    point: {
      pixelSize: isCenter ? 18 : 16,
      color,
      outlineColor: Color.WHITE,
      outlineWidth: 3,
      disableDepthTestDistance: 0
    },
    label: {
      text: label,
      show: showLabel,
      font: "800 13px system-ui, sans-serif",
      fillColor: Color.WHITE,
      outlineColor: Color.fromCssColorString("#202431"),
      outlineWidth: 5,
      style: LabelStyle.FILL_AND_OUTLINE,
      horizontalOrigin: HorizontalOrigin.CENTER,
      verticalOrigin: VerticalOrigin.BOTTOM,
      pixelOffset: new Cartesian2(0, -18),
      disableDepthTestDistance: 0
    }
  });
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
  const viewerRef = useRef<Viewer | null>(null);
  const labelsLayerRef = useRef<ImageryLayer | null>(null);
  const regionEntitiesRef = useRef<Entity[]>([]);
  const guessEntityRef = useRef<Entity | null>(null);
  const centerEntityRef = useRef<Entity | null>(null);
  const resultLineEntityRef = useRef<Entity | null>(null);
  const regionRef = useRef(region);
  const resultRef = useRef(result);
  const onSelectRef = useRef(onSelect);
  const [mapReady, setMapReady] = useState(false);

  regionRef.current = region;
  resultRef.current = result;
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!containerRef.current) return;

    Reflect.set(window, "CESIUM_BASE_URL", "/cesium/");

    const satelliteProvider = new UrlTemplateImageryProvider({
      url: SATELLITE_URL,
      maximumLevel: 14,
      enablePickFeatures: false,
      credit:
        "EOX Sentinel-2 cloudless 2020 · modified Copernicus Sentinel data"
    });
    const viewer = new Viewer(containerRef.current, {
      animation: false,
      timeline: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      baseLayer: false,
      scene3DOnly: true,
      requestRenderMode: false,
      msaaSamples: 4
    });

    const satelliteLayer = viewer.imageryLayers.addImageryProvider(
      satelliteProvider
    );
    satelliteLayer.brightness = 0.78;
    satelliteLayer.contrast = 1.16;
    satelliteLayer.saturation = 0.88;

    const labelsLayer = viewer.imageryLayers.addImageryProvider(
      new UrlTemplateImageryProvider({
        url: LABELS_URL,
        maximumLevel: 18,
        enablePickFeatures: false,
        credit: "Labels © OpenStreetMap contributors, rendered by EOX"
      })
    );
    labelsLayer.show = mapMode === "easy";
    labelsLayerRef.current = labelsLayer;

    viewer.scene.globe.baseColor = Color.fromCssColorString("#141a24");
    viewer.scene.globe.depthTestAgainstTerrain = true;
    viewer.scene.backgroundColor = Color.fromCssColorString("#05080f");
    viewer.scene.screenSpaceCameraController.minimumZoomDistance = 300_000;
    viewer.scene.screenSpaceCameraController.maximumZoomDistance =
      45_000_000;
    viewer.scene.screenSpaceCameraController.enableTilt = false;
    viewer.scene.canvas.style.cursor = "crosshair";

    addCountryOutlines(viewer);

    const [centerLatitude, centerLongitude] = regionRef.current.center;
    viewer.camera.setView({
      destination: Cartesian3.fromDegrees(
        ((centerLongitude + 150 + 540) % 360) - 180,
        Math.max(-50, Math.min(50, -centerLatitude * 0.4)),
        22_000_000
      )
    });

    const clickHandler = new ScreenSpaceEventHandler(viewer.scene.canvas);
    clickHandler.setInputAction(
      (event: ScreenSpaceEventHandler.PositionedEvent) => {
        if (resultRef.current) return;

        const cartesian = viewer.camera.pickEllipsoid(
          event.position,
          viewer.scene.globe.ellipsoid
        );
        if (!cartesian) return;

        const cartographic = Cartographic.fromCartesian(cartesian);
        const longitude = CesiumMath.toDegrees(cartographic.longitude);
        const latitude = CesiumMath.toDegrees(cartographic.latitude);

        if (
          pointInGeometry(
            [longitude, latitude],
            regionRef.current.geometry.geometry
          )
        ) {
          onSelectRef.current([latitude, longitude]);
        }
      },
      ScreenSpaceEventType.LEFT_CLICK
    );

    const resizeObserver = new ResizeObserver(() => viewer.resize());
    resizeObserver.observe(containerRef.current);
    viewerRef.current = viewer;
    setMapReady(true);

    return () => {
      resizeObserver.disconnect();
      clickHandler.destroy();
      viewer.camera.cancelFlight();
      viewer.destroy();
      viewerRef.current = null;
      labelsLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !mapReady) return;

    regionEntitiesRef.current.forEach((entity) =>
      viewer.entities.remove(entity)
    );
    regionEntitiesRef.current = addRegionOutline(viewer, region);

    if (resultLineEntityRef.current) {
      viewer.entities.remove(resultLineEntityRef.current);
      resultLineEntityRef.current = null;
    }
    if (centerEntityRef.current) {
      viewer.entities.remove(centerEntityRef.current);
      centerEntityRef.current = null;
    }

    flyToRegion(viewer, region);
  }, [mapReady, region]);

  useEffect(() => {
    if (!labelsLayerRef.current) return;
    labelsLayerRef.current.show = mapMode === "easy";
  }, [mapMode, mapReady]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !mapReady) return;

    if (guessEntityRef.current) {
      viewer.entities.remove(guessEntityRef.current);
      guessEntityRef.current = null;
    }

    if (selectedPoint) {
      guessEntityRef.current = addPin(
        viewer,
        selectedPoint,
        "guess",
        Boolean(result)
      );
    }
  }, [mapReady, result, selectedPoint]);

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !mapReady) return;

    if (centerEntityRef.current) {
      viewer.entities.remove(centerEntityRef.current);
      centerEntityRef.current = null;
    }
    if (resultLineEntityRef.current) {
      viewer.entities.remove(resultLineEntityRef.current);
      resultLineEntityRef.current = null;
    }

    if (result) {
      centerEntityRef.current = addPin(
        viewer,
        region.center,
        "center",
        true
      );
      resultLineEntityRef.current = viewer.entities.add({
        polyline: {
          positions: [
            Cartesian3.fromDegrees(
              result.point[1],
              result.point[0],
              PIN_HEIGHT_METERS
            ),
            Cartesian3.fromDegrees(
              region.center[1],
              region.center[0],
              PIN_HEIGHT_METERS
            )
          ],
          width: 3,
          material: new PolylineDashMaterialProperty({
            color: Color.WHITE.withAlpha(0.9),
            dashLength: 18
          }),
          arcType: ArcType.GEODESIC
        }
      });
    }
  }, [mapReady, region, result]);

  return (
    <div className={`map-wrap globe-wrap ${result ? "revealed" : ""}`}>
      <div
        ref={containerRef}
        className="globe-map"
        aria-label="Interactive globe"
      />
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
