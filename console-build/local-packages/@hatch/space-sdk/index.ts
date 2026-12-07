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

export function defineAction<Request extends z.ZodType, Response extends z.ZodType>(spec: {
  description?: string;
  request: Request;
  response: Response;
  handler: (ctx: Ctx, args: z.output<Request>) => Promise<z.output<Response>>;
}) {
  return spec;
}