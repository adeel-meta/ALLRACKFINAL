import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { cameraOverride, parseCameraProfile } from '../src/live/cameraCalibration';

const profile = JSON.parse(readFileSync(new URL('../../../backend/pipeline/calibrations/cam04.json', import.meta.url),'utf8'));

test('stored CAM 04 profile preserves the imported rack and mirror boundaries', () => {
  const {zones} = parseCameraProfile(profile);
  expect(zones.rackMain[0]).toEqual([1924,540]);
  expect(zones.mirror[0]).toEqual([453,291]);
  expect(zones.rackCenter).toHaveLength(5);
  expect('slotBoxes' in zones).toBe(false);
});

test('rejects wrong native dimensions and malformed polygons', () => {
  expect(() => parseCameraProfile({...profile,native:{w:1280,h:720}})).toThrow();
  expect(() => parseCameraProfile({...profile,mirror:[[0,0],[1,1]]})).toThrow();
  expect(() => parseCameraProfile({...profile,mirror:[[0,0],[9999,1],[1,2]]})).toThrow();
});

test('legacy defaults and overrides from other profiles cannot replace server zones', () => {
  const { zones, signature } = parseCameraProfile(profile);
  expect(cameraOverride(JSON.stringify(zones),signature)).toBeNull();
  expect(cameraOverride(JSON.stringify({profile:'old',zones}),signature)).toBeNull();
  expect(cameraOverride('{invalid',signature)).toBeNull();
});

test('deliberate saved edits based on this camera profile survive refresh', () => {
  const { zones, signature } = parseCameraProfile(profile);
  const edited = {...zones, rackMain:[[1920,540],...zones.rackMain.slice(1)],
    machines:[{name:'Bench 1',type:'bench',points:[[10,10],[20,10],[20,20]]}]};
  expect(cameraOverride(JSON.stringify({profile:signature,zones:edited}),signature)).toEqual(edited);
  expect(cameraOverride(JSON.stringify({profile:signature,zones:{...edited,machines:[{name:'bad'}]}}),signature)).toBeNull();
});
