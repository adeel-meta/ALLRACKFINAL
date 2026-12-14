import { QueryClient } from "@tanstack/react-query";

/** Shared QueryClient instance (hosted spaces use the SDK singleton). */
export const spaceQueryClient = new QueryClient();

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
    this.name = "HttpError";
  }
}

/** Keep sign-in recovery consistent for RPC, media and analysis requests. */
export async function authenticatedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status === 401 && typeof window !== "undefined") {
    window.dispatchEvent(new Event("allrack-auth-required"));
  }
  return response;
}

export type ApiRequest<TActions, TName extends keyof TActions> = TActions[TName] extends {
  request: { _input: infer O };
}
  ? O
  : never;

export type ApiResponse<TActions, TName extends keyof TActions> = TActions[TName] extends {
  response: { _output: infer O };
}
  ? O
  : never;

type ActionClient<TActions> = {
  [K in keyof TActions]: (args: ApiRequest<TActions, K>) => Promise<ApiResponse<TActions, K>>;
};

async function postAction(action: string, args: unknown): Promise<unknown> {
  const res = await authenticatedFetch("./actions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, args }),
  });
  const json = (await res.json()) as { data?: unknown; error?: string };
  if (!res.ok || json.error) {
    throw new HttpError(res.status, json.error ?? `Action ${action} failed (${res.status})`);
  }
  return json.data;
}

export function createActionClient<TActions>(): ActionClient<TActions> {
  return new Proxy({} as ActionClient<TActions>, {
    get(_t, prop) {
      const action = String(prop);
      return (args: unknown) => postAction(action, args);
    },
  });
}
