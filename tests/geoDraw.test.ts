import { describe, expect, it } from "vitest";
import { freehandToPolygon, geometryBounds, geometryCentroid, ringsToGeometry, simplifyDouglasPeucker } from "../src/features/pricing/geoDraw.ts";

describe("geoDraw", () => {
  it("simplifies collinear points but keeps corners", () => {
    const pts: [number, number][] = [[45, -74], [45.0005, -74], [45.001, -74], [45.001, -73.999], [45.001, -73.998]];
    const out = simplifyDouglasPeucker(pts, 20);
    expect(out).toEqual([[45, -74], [45.001, -74], [45.001, -73.998]]);
  });
  it("keeps everything with a tiny tolerance and handles short input", () => {
    const pts: [number, number][] = [[45, -74], [45.0005, -74.0005], [45.001, -74]];
    expect(simplifyDouglasPeucker(pts, 0.1)).toHaveLength(3);
    expect(simplifyDouglasPeucker([[1, 2], [3, 4]], 10)).toHaveLength(2);
  });
  it("closes a freehand path into a [lng,lat] polygon", () => {
    const g = freehandToPolygon([{ lat: 45, lng: -74 }, { lat: 45, lng: -73.9 }, { lat: 45.1, lng: -73.9 }, { lat: 45.1, lng: -74 }], 100)!;
    expect(g.type).toBe("Polygon");
    const ring = (g as { coordinates: number[][][] }).coordinates[0];
    expect(ring[0]).toEqual(ring[ring.length - 1]);
    expect(ring[0][0]).toBeCloseTo(-74);
    expect(ring).toHaveLength(5);
  });
  it("returns null for degenerate input", () => {
    expect(freehandToPolygon([], 100)).toBeNull();
    expect(freehandToPolygon([{ lat: 45, lng: -74 }, { lat: 45, lng: -74 }], 100)).toBeNull();
    expect(freehandToPolygon([{ lat: 45, lng: -74 }, { lat: 45.1, lng: -74.1 }, { lat: 45.2, lng: -74.2 }], 500)).toBeNull();
  });
  it("builds geometries from rings, centroid and bounds", () => {
    const sq = [{ lat: 0, lng: 0 }, { lat: 0, lng: 2 }, { lat: 2, lng: 2 }, { lat: 2, lng: 0 }];
    const g = ringsToGeometry([[sq]])!;
    expect(g.type).toBe("Polygon");
    expect(geometryCentroid(g)).toEqual({ lat: 1, lng: 1 });
    expect(geometryBounds(g)).toEqual([[0, 0], [2, 2]]);
    const m = ringsToGeometry([[sq], [sq]])!;
    expect(m.type).toBe("MultiPolygon");
    expect(ringsToGeometry([])).toBeNull();
  });
});
