import { pointInPolygon, type Det } from "./pipeline";
export type EquipmentZone = {
  id: string;
  name: string;
  type: "bench" | "machine" | "plate_rack";
  points: Array<[number, number]>;
};
export function validEquipmentZones(value: unknown): value is EquipmentZone[] {
  return Array.isArray(value) && value.length <= 100 && value.every(zone => zone && typeof zone.id === "string" && typeof zone.name === "string" && zone.name.trim().length > 0 && zone.name.length <= 80 && (zone.type === "bench" || zone.type === "machine" || zone.type === "plate_rack") && Array.isArray(zone.points) && zone.points.length >= 3 && zone.points.every((p: unknown) => Array.isArray(p) && p.length === 2 && p.every(n => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1))) && new Set(value.map(zone => zone.id)).size === value.length;
}
export function countZonePlates(plates: Det[], zones: EquipmentZone[], width: number, height: number) {
  const counts = Object.fromEntries(zones.map(zone => [zone.id, 0]));
  let unassigned = 0;
  for (const plate of plates) {
    const x = (plate.x0 + plate.x1) / (2 * width);
    const y = (plate.y0 + plate.y1) / (2 * height);
    const matches = zones.filter(zone => pointInPolygon(x, y, zone.points));
    if (matches.length === 1) counts[matches[0]!.id]!++;else unassigned++;
  }
  return {
    counts,
    unassigned
  };
}

export function equipmentCalibration(zones: EquipmentZone[], width: number, height: number) {
  const points = (zone: EquipmentZone): Array<[number, number]> => zone.points.map(([x,y]) => [x*2560,y*1440]);
  return {
    version: 1, width, height, zones, native: { w: 2560, h: 1440 },
    machines: zones.filter(zone => zone.type !== "plate_rack").map(zone => ({
      name: zone.name, type: zone.type as "bench" | "machine", points: points(zone),
    })),
    plateRacks: zones.filter(zone => zone.type === "plate_rack").map(zone => ({ name: zone.name, points: points(zone) })),
  };
}
