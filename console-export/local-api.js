const backend = process.env.BACKEND_INTERNAL_URL?.trim() || "http://127.0.0.1:8001";
const bridge = Bun.file(new URL("./native-ort-bridge.js", import.meta.url));

export async function localApi(request, url) {
  if (request.method === "GET" && url.pathname === "/native-ort-bridge.js") {
    return new Response(bridge, { headers: { "Content-Type": "text/javascript" } });
  }
  if (!url.pathname.startsWith("/api/")) return null;

  const headers = new Headers(request.headers);
  headers.delete("host");
  headers.delete("connection");
  try {
    return await fetch(new URL(url.pathname + url.search, backend), {
      method: request.method,
      headers,
      body: request.body,
      signal: request.signal,
      redirect: "manual",
    });
  } catch {
    return Response.json({ error: "Local backend is unavailable" }, { status: 502 });
  }
}
