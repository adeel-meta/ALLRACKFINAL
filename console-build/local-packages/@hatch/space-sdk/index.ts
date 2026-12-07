import { z } from "zod";

export { z };

export type Ctx = {
  slug: string;
  invocationId: string;
  spaceDir: string;
  db: <T>() => T;
  invalidateQueries: () => void;
  executePrivileged: (fn: unknown) => unknown;
  blobs: unknown;
};

export type ActionsModule = Record<
  string,
  {
    description?: string;
    request: z.ZodType;
    response: z.ZodType;
    handler: (ctx: Ctx, args: never) => Promise<unknown>;
  }
>;

export function defineAction<T extends ActionsModule[string]>(spec: T): T {
  return spec;
}