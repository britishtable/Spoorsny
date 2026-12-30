/** The guide's area a place lies in: the app opens on it at spoorsny.app/?area=<id>. */
interface Area { id: string; name: string }
interface Feature { properties: { areaId: string }; geometry: { type: string; coordinates: any } }
export function areaFinder(areas: Area[], features: Feature[]): (lon: number, lat: number) => Area | undefined {
  const shapes = features.map((f) => {
    const polys: [number, number][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates[0]] : f.geometry.coordinates.map((p: any) => p[0]);
    const size = polys.reduce((s, p) => s + Math.abs(p.reduce((t, [x, y], i) => { const [u, v] = p[(i + 1) % p.length]; return t + x * v - u * y; }, 0)), 0);
    return { polys, size, area: areas.find((a) => a.id === f.properties.areaId) };
  }).filter((s) => s.area).sort((a, b) => a.size - b.size);
  const inside = (p: [number, number][], x: number, y: number) => {
    let is = false;
    for (let i = 0, j = p.length - 1; i < p.length; j = i++) if (p[i][1] > y !== p[j][1] > y && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) is = !is;
    return is;
  };
  // The smallest area round the place says the most about it. The areas are drawn round routes, so a
  // summit can lie just outside: within a kilometre of an area's edge still counts.
  const off = (p: [number, number][], x: number, y: number) => {
    const k = Math.cos((y * Math.PI) / 180) * 111.195, m = 111.195;
    return Math.min(...p.slice(1).map(([u, v], i) => {
      const ax = (p[i][0] - x) * k, ay = (p[i][1] - y) * m, dx = (u - x) * k - ax, dy = (v - y) * m - ay, t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      return Math.hypot(ax + dx * t, ay + dy * t);
    }));
  };
  return (lon, lat) => {
    let s = shapes.find((q) => q.polys.some((p) => inside(p, lon, lat)));
    if (!s) { const near = shapes.map((q) => ({ q, km: Math.min(...q.polys.map((p) => off(p, lon, lat))) })).sort((a, b) => a.km - b.km)[0]; if (near && near.km < 1) s = near.q; }
    return s?.area && { id: s.area.id, name: s.area.name };
  };
}
