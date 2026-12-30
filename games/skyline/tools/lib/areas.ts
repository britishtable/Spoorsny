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
  // The smallest area round the place says the most about it.
  return (lon, lat) => { const a = shapes.find((s) => s.polys.some((p) => inside(p, lon, lat)))?.area; return a && { id: a.id, name: a.name }; };
}
