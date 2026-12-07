/** Runtime no-op; Hatch macros fill min/max/step at build time in hosted spaces. */
const emptyField = {};
const fieldProxy = new Proxy({} as Record<string, typeof emptyField>, {
  get: () => emptyField,
});

export function actionFields<_T>(): Record<string, Record<string, typeof emptyField>> {
  return new Proxy({} as Record<string, Record<string, typeof emptyField>>, {
    get: () => fieldProxy,
  });
}