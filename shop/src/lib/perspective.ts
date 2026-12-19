export type Point = { x: number; y: number };
export type Quad = [Point, Point, Point, Point];
export const clamp = (n: number, limit = 1) => Math.max(0, Math.min(limit, n));

export function initialCorners(floor: boolean): Quad {
  return floor
    ? [
        { x: 0.26, y: 0.46 },
        { x: 0.74, y: 0.46 },
        { x: 0.96, y: 0.94 },
        { x: 0.04, y: 0.94 },
      ]
    : [
        { x: 0.07, y: 0.08 },
        { x: 0.93, y: 0.08 },
        { x: 0.93, y: 0.92 },
        { x: 0.07, y: 0.92 },
      ];
}

// Clockwise, convex plane in photo space. Reject folds and near-zero triangles.
export function validPlane(points: Quad) {
  return points.every(({ x, y }, i) => {
    const b = points[(i + 1) % 4],
      c = points[(i + 2) % 4];
    return x >= 0 && x <= 1 && y >= 0 && y <= 1 && (b.x - x) * (c.y - y) - (b.y - y) * (c.x - x) > 0.003;
  });
}

// Project the unit square onto a photographed rectangle, including vanishing lines.
export function plane([p, q, r, s]: Quad) {
  const dx = q.x - r.x,
    dy = q.y - r.y,
    ex = s.x - r.x,
    ey = s.y - r.y;
  const vx = p.x - q.x + r.x - s.x,
    vy = p.y - q.y + r.y - s.y,
    det = dx * ey - ex * dy;
  const g = (vx * ey - ex * vy) / det,
    h = (dx * vy - vx * dy) / det;
  const a = q.x * (1 + g) - p.x,
    b = s.x * (1 + h) - p.x,
    d = q.y * (1 + g) - p.y,
    e = s.y * (1 + h) - p.y;
  return {
    project(x: number, y: number) {
      const w = 1 + g * x + h * y;
      return { x: (a * x + b * y + p.x) / w, y: (d * x + e * y + p.y) / w };
    },
    unproject(x: number, y: number) {
      const A = a - x * g,
        B = b - x * h,
        D = d - y * g,
        E = e - y * h,
        den = A * E - D * B;
      return { x: ((x - p.x) * E - (y - p.y) * B) / den, y: ((y - p.y) * A - (x - p.x) * D) / den };
    },
  };
}
