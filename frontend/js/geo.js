// Funzioni geometriche minime per capire quali rischi tocca un percorso.
// Usano una proiezione equirettangolare locale: precisione più che
// sufficiente per distanze di pochi km (non serve una libreria GIS).

const KM_PER_DEG_LAT = 111.32;

function toXY([lon, lat], lat0) {
  return [lon * KM_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180), lat * KM_PER_DEG_LAT];
}

// Distanza in km tra un punto e un segmento [a, b] (coordinate [lon, lat]).
function pointSegmentKm(p, a, b) {
  const lat0 = (a[1] + b[1] + p[1]) / 3;
  const [px, py] = toXY(p, lat0);
  const [ax, ay] = toXY(a, lat0);
  const [bx, by] = toXY(b, lat0);
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function pointLineKm(p, line) {
  let min = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    min = Math.min(min, pointSegmentKm(p, line[i], line[i + 1]));
  }
  return line.length === 1 ? pointSegmentKm(p, line[0], line[0]) : min;
}

function pointInRing(p, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Poligono con eventuali buchi: [anelloEsterno, buco1, ...]
function pointInPolygon(p, rings) {
  if (!pointInRing(p, rings[0])) return false;
  return !rings.slice(1).some((hole) => pointInRing(p, hole));
}

function segmentsCross(a, b, c, d) {
  const o = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a);
  const d2 = o(c, d, b);
  const d3 = o(a, b, c);
  const d4 = o(a, b, d);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function lineTouchesPolygon(line, rings) {
  if (line.some((p) => pointInPolygon(p, rings))) return true;
  for (const ring of rings) {
    for (let i = 0; i < line.length - 1; i++) {
      for (let j = 0; j < ring.length - 1; j++) {
        if (segmentsCross(line[i], line[i + 1], ring[j], ring[j + 1])) return true;
      }
    }
  }
  return false;
}

// Restituisce true se la geometria del rischio tocca il percorso.
// line: coordinate [lon, lat] del percorso; bufferKm: tolleranza per punti e linee.
export function riskTouchesRoute(geometry, line, bufferKm) {
  if (!geometry) return false;
  const { type, coordinates } = geometry;
  switch (type) {
    case "Point":
      return pointLineKm(coordinates, line) <= bufferKm;
    case "MultiPoint":
      return coordinates.some((p) => pointLineKm(p, line) <= bufferKm);
    case "LineString":
      return coordinates.some((p) => pointLineKm(p, line) <= bufferKm) ||
        line.some((p) => pointLineKm(p, coordinates) <= bufferKm);
    case "MultiLineString":
      return coordinates.some((l) => riskTouchesRoute({ type: "LineString", coordinates: l }, line, bufferKm));
    case "Polygon":
      return lineTouchesPolygon(line, coordinates);
    case "MultiPolygon":
      return coordinates.some((rings) => lineTouchesPolygon(line, rings));
    default:
      return false;
  }
}

// Coordinate del percorso come unica lista (gestisce anche MultiLineString).
export function routeCoords(geometry) {
  if (geometry.type === "LineString") return geometry.coordinates;
  if (geometry.type === "MultiLineString") return geometry.coordinates.flat();
  return [];
}
