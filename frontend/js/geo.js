// Funzioni geometriche minime per capire quali rischi tocca un percorso e in
// quale punto. Usano una proiezione equirettangolare locale: precisione più che
// sufficiente per distanze di pochi km (non serve una libreria GIS).
// Tutte le coordinate sono [lon, lat], come in GeoJSON.

const KM_PER_DEG_LAT = 111.32;

function toXY([lon, lat], lat0) {
  return [lon * KM_PER_DEG_LAT * Math.cos((lat0 * Math.PI) / 180), lat * KM_PER_DEG_LAT];
}

// Lunghezza in km del segmento [a, b].
export function segmentKm(a, b) {
  const lat0 = (a[1] + b[1]) / 2;
  const [ax, ay] = toXY(a, lat0);
  const [bx, by] = toXY(b, lat0);
  return Math.hypot(bx - ax, by - ay);
}

// Distanza in km tra un punto e un segmento [a, b].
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

// Distanza in km tra un punto e una linea (lista di punti).
export function pointLineKm(p, line) {
  if (line.length === 1) return pointSegmentKm(p, line[0], line[0]);
  let min = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    min = Math.min(min, pointSegmentKm(p, line[i], line[i + 1]));
  }
  return min;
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
export function pointInPolygon(p, rings) {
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

/* ---------- riquadri (bounding box) per scartare subito i casi lontani ---------- */

function allCoords(geometry) {
  const c = geometry.coordinates;
  switch (geometry.type) {
    case "Point": return [c];
    case "MultiPoint":
    case "LineString": return c;
    case "MultiLineString":
    case "Polygon": return c.flat(1);
    case "MultiPolygon": return c.flat(2);
    default: return [];
  }
}

function bbox(coords) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lon, lat] of coords) {
    if (lon < b[0]) b[0] = lon;
    if (lat < b[1]) b[1] = lat;
    if (lon > b[2]) b[2] = lon;
    if (lat > b[3]) b[3] = lat;
  }
  return b;
}

function expandBbox(b, km) {
  const dLat = km / KM_PER_DEG_LAT;
  const maxLat = Math.min(89, Math.max(Math.abs(b[1]), Math.abs(b[3])));
  const dLon = km / (KM_PER_DEG_LAT * Math.cos((maxLat * Math.PI) / 180));
  return [b[0] - dLon, b[1] - dLat, b[2] + dLon, b[3] + dLat];
}

const bboxOverlap = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/* ---------- un segmento del percorso tocca il rischio? ---------- */

function lineTouchesSegment(line, a, b, bufferKm) {
  if (line.some((p) => pointSegmentKm(p, a, b) <= bufferKm)) return true;
  if (pointLineKm(a, line) <= bufferKm || pointLineKm(b, line) <= bufferKm) return true;
  for (let i = 0; i < line.length - 1; i++) {
    if (segmentsCross(a, b, line[i], line[i + 1])) return true;
  }
  return false;
}

function polygonTouchesSegment(rings, a, b) {
  if (pointInPolygon(a, rings) || pointInPolygon(b, rings)) return true;
  for (const ring of rings) {
    for (let j = 0; j < ring.length - 1; j++) {
      if (segmentsCross(a, b, ring[j], ring[j + 1])) return true;
    }
  }
  return false;
}

function segmentTouches(a, b, geometry, bufferKm) {
  const c = geometry.coordinates;
  switch (geometry.type) {
    case "Point": return pointSegmentKm(c, a, b) <= bufferKm;
    case "MultiPoint": return c.some((p) => pointSegmentKm(p, a, b) <= bufferKm);
    case "LineString": return lineTouchesSegment(c, a, b, bufferKm);
    case "MultiLineString": return c.some((l) => lineTouchesSegment(l, a, b, bufferKm));
    case "Polygon": return polygonTouchesSegment(c, a, b);
    case "MultiPolygon": return c.some((rings) => polygonTouchesSegment(rings, a, b));
    default: return false;
  }
}

/* ---------- API usata dagli altri file ---------- */

// Prepara un percorso per i controlli: km progressivi di ogni punto e riquadro.
export function preparaPercorso(coords) {
  const cum = [0];
  for (let i = 1; i < coords.length; i++) cum.push(cum[i - 1] + segmentKm(coords[i - 1], coords[i]));
  return { coords, cum, km: cum[cum.length - 1] ?? 0, bbox: bbox(coords) };
}

// In quale tratto del percorso si incontra il rischio?
// Restituisce null se il rischio non tocca il percorso, altrimenti { da, a }:
// frazioni della lunghezza (0 = partenza, 1 = arrivo) del primo e dell'ultimo
// punto in cui il percorso è dentro la zona o entro bufferKm dall'evento.
export function riskSpanOnRoute(geometry, percorso, bufferKm) {
  if (!geometry || !Array.isArray(geometry.coordinates)) return null;
  const rischioBox = expandBbox(bbox(allCoords(geometry)), bufferKm);
  if (!bboxOverlap(rischioBox, percorso.bbox)) return null;

  const { coords, cum, km } = percorso;
  let da = null;
  let a = null;
  for (let i = 0; i < coords.length - 1; i++) {
    const p = coords[i];
    const q = coords[i + 1];
    const segBox = [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])];
    if (!bboxOverlap(segBox, rischioBox)) continue;
    if (segmentTouches(p, q, geometry, bufferKm)) {
      if (da === null) da = cum[i];
      a = cum[i + 1];
    }
  }
  if (da === null) return null;
  return km > 0 ? { da: da / km, a: a / km } : { da: 0, a: 0 };
}

// Coordinate del percorso come unica lista (gestisce anche MultiLineString).
export function routeCoords(geometry) {
  if (!geometry) return [];
  if (geometry.type === "LineString") return geometry.coordinates;
  if (geometry.type === "MultiLineString") return geometry.coordinates.flat();
  return [];
}
