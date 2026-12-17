/** Pontos são [longitude, latitude], como no GeoJSON. */
export type Point = number[];
export type Ring = Point[];

export function inRing(lon: number, lat: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi
    ) {
      inside = !inside;
    }
  }
  return inside;
}

/** Dentro de algum polígono: anel externo, menos os furos. */
export function inPolygons(
  lon: number,
  lat: number,
  polygons: Ring[][],
): boolean {
  return polygons.some(
    ([outer, ...holes]) =>
      outer &&
      inRing(lon, lat, outer) &&
      !holes.some((hole) => inRing(lon, lat, hole)),
  );
}

/** [minLon, minLat, maxLon, maxLat] */
export type Box = [number, number, number, number];

export function boxOf(rings: Ring[]): Box {
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const ring of rings) {
    for (const [lon, lat] of ring) {
      if (lon < box[0]) box[0] = lon;
      if (lat < box[1]) box[1] = lat;
      if (lon > box[2]) box[2] = lon;
      if (lat > box[3]) box[3] = lat;
    }
  }
  return box;
}

export const boxesTouch = (a: Box, b: Box): boolean =>
  a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

export const inBox = (lon: number, lat: number, box: Box): boolean =>
  lon >= box[0] && lon <= box[2] && lat >= box[1] && lat <= box[3];

/**
 * Se a área do aviso pega algum pedaço do território: um vértice de um dentro
 * do outro. Basta para contornos densos como os das fontes.
 */
export function areasOverlap(areas: Ring[], territory: Ring[][]): boolean {
  if (areas.length === 0 || territory.length === 0) return false;
  const outers = territory.map((polygon) => polygon[0]).filter(Boolean);
  const territoryBox = boxOf(outers);
  return areas.some((area) => {
    if (!boxesTouch(boxOf([area]), territoryBox)) return false;
    return (
      area.some(([lon, lat]) => inPolygons(lon, lat, territory)) ||
      outers.some((ring) => ring.some(([lon, lat]) => inRing(lon, lat, area)))
    );
  });
}
