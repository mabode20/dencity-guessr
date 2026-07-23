"use client";

import { useEffect, useMemo, useRef } from "react";
import {
  CircleMarker,
  GeoJSON,
  MapContainer,
  Polyline,
  TileLayer,
  Tooltip,
  useMap,
  useMapEvents
} from "react-leaflet";
import type { GeoJSON as LeafletGeoJSON, LatLngBoundsExpression } from "leaflet";
import L from "leaflet";
import type { FeatureCollection, Geometry } from "geojson";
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

function MapController({ region }: { region: Region }) {
  const map = useMap();
  const regionLayer = useRef<LeafletGeoJSON | null>(null);

  useEffect(() => {
    if (!regionLayer.current) return;

    const bounds = regionLayer.current.getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds.pad(0.13), {
        animate: true,
        duration: 0.65,
        maxZoom: 7
      });
    }
  }, [map, region]);

  return (
    <GeoJSON
      key={region.id}
      ref={regionLayer}
      data={region.geometry}
      interactive={false}
      style={{
        color: "#ffd447",
        weight: 4,
        opacity: 1,
        fillColor: "#17b978",
        fillOpacity: 0.28,
        dashArray: "1 8",
        lineCap: "round"
      }}
    />
  );
}

function GuessPicker({
  region,
  disabled,
  onSelect
}: {
  region: Region;
  disabled: boolean;
  onSelect: (point: [number, number]) => void;
}) {
  useMapEvents({
    click(event) {
      if (disabled) return;

      const leafletPolygon = L.geoJSON(region.geometry);
      const point = L.latLng(event.latlng.lat, event.latlng.lng);
      let isInside = false;

      leafletPolygon.eachLayer((layer) => {
        if ("getLatLngs" in layer && pointInLayer(point, layer as L.Polygon)) {
          isInside = true;
        }
      });

      if (isInside) onSelect([event.latlng.lat, event.latlng.lng]);
    }
  });

  return null;
}

function pointInRing(point: L.LatLng, ring: L.LatLng[]): boolean {
  let inside = false;

  for (let current = 0, previous = ring.length - 1; current < ring.length; previous = current++) {
    const currentPoint = ring[current];
    const previousPoint = ring[previous];
    const intersects =
      currentPoint.lat > point.lat !== previousPoint.lat > point.lat &&
      point.lng <
        ((previousPoint.lng - currentPoint.lng) * (point.lat - currentPoint.lat)) /
          (previousPoint.lat - currentPoint.lat) +
          currentPoint.lng;

    if (intersects) inside = !inside;
  }

  return inside;
}

function pointInNestedRings(point: L.LatLng, rings: unknown): boolean {
  if (!Array.isArray(rings) || rings.length === 0) return false;

  if (rings[0] instanceof L.LatLng) {
    return pointInRing(point, rings as L.LatLng[]);
  }

  const nestedRings = rings as unknown[];

  if (
    Array.isArray(nestedRings[0]) &&
    (nestedRings[0] as unknown[])[0] instanceof L.LatLng
  ) {
    const polygonRings = nestedRings as L.LatLng[][];
    const [outerRing, ...holes] = polygonRings;

    return (
      pointInRing(point, outerRing) &&
      !holes.some((hole) => pointInRing(point, hole))
    );
  }

  return nestedRings.some((ring) => pointInNestedRings(point, ring));
}

function pointInLayer(point: L.LatLng, layer: L.Polygon): boolean {
  return pointInNestedRings(point, layer.getLatLngs());
}

export default function GameMap({
  region,
  selectedPoint,
  result,
  mapMode,
  onSelect,
  onMapModeChange
}: GameMapProps) {
  const initialBounds = useMemo<LatLngBoundsExpression>(
    () => [
      [-55, -120],
      [70, 120]
    ],
    []
  );

  return (
    <div className={`map-wrap ${result ? "revealed" : ""}`}>
      <MapContainer
        bounds={initialBounds}
        minZoom={2}
        maxZoom={10}
        zoomControl={false}
        attributionControl
        worldCopyJump
      >
        {mapMode === "easy" ? (
          <TileLayer
            attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            className="muted-map-tiles"
          />
        ) : (
          <GeoJSON
            data={countryOutlines}
            interactive={false}
            style={{
              color: "rgba(255, 249, 236, 0.56)",
              weight: 1,
              opacity: 0.9,
              fillColor: "#4b5261",
              fillOpacity: 0.72
            }}
          />
        )}
        <MapController region={region} />
        <GuessPicker region={region} disabled={Boolean(result)} onSelect={onSelect} />

        {selectedPoint && (
          <CircleMarker
            center={selectedPoint}
            radius={9}
            pathOptions={{
              color: "#ffffff",
              weight: 3,
              fillColor: "#2f6df6",
              fillOpacity: 1
            }}
          >
            <Tooltip direction="top" offset={[0, -8]} permanent={Boolean(result)}>
              Your guess
            </Tooltip>
          </CircleMarker>
        )}

        {result && (
          <>
            <Polyline
              positions={[result.point, region.center]}
              pathOptions={{
                color: "#fff9ec",
                weight: 3,
                opacity: 0.9,
                dashArray: "6 10"
              }}
            />
            <CircleMarker
              center={region.center}
              radius={10}
              pathOptions={{
                color: "#202431",
                weight: 3,
                fillColor: "#ffd447",
                fillOpacity: 1
              }}
            >
              <Tooltip direction="top" offset={[0, -8]} permanent>
                Population center
              </Tooltip>
            </CircleMarker>
          </>
        )}
      </MapContainer>
      {!result && (
        <div className="map-instruction" aria-live="polite">
          {selectedPoint ? "Tap elsewhere to adjust your guess" : "Tap inside the highlighted region"}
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
          <small>Outlines</small>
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
