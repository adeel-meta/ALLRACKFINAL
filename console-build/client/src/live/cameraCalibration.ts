import { NATIVE_H, NATIVE_W, type LabZones } from './pipeline';

export const CAM04_OVERRIDE_KEY = 'allrack-cam04-zone-override-v1';

export function parseCameraProfile(value: unknown): { zones: LabZones; signature: string } {
  if (!value || typeof value !== 'object') throw new Error('Invalid CAM 04 calibration.');
  const data = value as Record<string, unknown>;
  const native = data.native as { w?: unknown; h?: unknown } | undefined;
  if (native?.w !== NATIVE_W || native?.h !== NATIVE_H) throw new Error('CAM 04 calibration dimensions do not match this camera.');
  const polygon = (points: unknown) => Array.isArray(points) && points.length >= 3 && points.length <= 100
    && points.every(p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
      && p[0] >= 0 && p[0] <= NATIVE_W && p[1] >= 0 && p[1] <= NATIVE_H);
  if (!polygon(data.rackMain) || !polygon(data.rackCenter) || !polygon(data.mirror)) throw new Error('Invalid CAM 04 zone boundaries.');
  const zones: LabZones = { rackMain: data.rackMain as LabZones['rackMain'],
    rackCenter: data.rackCenter as LabZones['rackCenter'], mirror: data.mirror as LabZones['mirror'], machines: [] };
  return { zones, signature: JSON.stringify(zones) };
}

/** Browser edits belong to the camera profile they were based on. Legacy
 * global defaults are preserved in storage, but cannot replace a new profile. */
export function cameraOverride(raw: string | null, signature: string): LabZones | null {
  try {
    const value = JSON.parse(raw ?? 'null');
    if (value?.profile !== signature || !value.zones) return null;
    const zones = parseCameraProfile({ native: { w: NATIVE_W, h: NATIVE_H }, ...value.zones }).zones;
    const machines = value.zones.machines ?? [];
    if (!Array.isArray(machines) || !machines.every(m => typeof m?.name === 'string' && m.name.trim()
      && ['bench', 'machine'].includes(m.type) && parseCameraProfile({ native: { w: NATIVE_W, h: NATIVE_H },
        rackMain: m.points, rackCenter: zones.rackCenter, mirror: zones.mirror }))) return null;
    return { ...zones, machines };
  } catch { return null; }
}
