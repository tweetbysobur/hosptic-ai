// Same-origin proxy to the Hosptic backend. The browser calls /api/v1/*, this handler forwards the
// request with its cookies, CSRF header and body, and returns the backend response unchanged.
import { apiConfigured } from "@/lib/api/config";
import { resolveUpstream, buildUpstreamHeaders, buildDownstreamHeaders } from "@/lib/api/proxy";
import { CLIENT_HEADER, signClientIdentity, visitorAddress, requestIdFrom } from "@/lib/api/client-identity";

export const dynamic = "force-dynamic";

const UPSTREAM_TIMEOUT_MS = 180000; // Analyses can make two calls to the AI service.

function envelope(status, code, message) {
  return Response.json({ success: false, error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

async function proxy(request, context) {
  const { path } = await context.params;
  if (!apiConfigured()) return envelope(503, "NOT_CONNECTED", "The Hosptic service is not connected yet.");

  const url = resolveUpstream(process.env.HOSPTIC_API_URL, path, new URL(request.url).search);
  if (!url) return envelope(404, "NOT_FOUND", "Route not found");

  const hasBody = request.method !== "GET" && request.method !== "HEAD" && request.body !== null;
  const headers = buildUpstreamHeaders(request.headers);
  // One id for this request in the proxy's and the backend's logs, returned to the browser.
  const requestId = requestIdFrom(request.headers);
  headers.set("x-request-id", requestId);
  // Tells the backend who the visitor is, so rate limits count people rather than this proxy.
  const secret = process.env.CLIENT_SIGNING_SECRET;
  const address = secret ? visitorAddress(request.headers) : null;
  if (secret && address) headers.set(CLIENT_HEADER, signClientIdentity(secret, { address, method: request.method, path: new URL(url).pathname }));
  let upstream;
  try {
    upstream = await fetch(url, {
      method: request.method,
      headers,
      body: hasBody ? request.body : undefined,
      duplex: "half",
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch {
    return envelope(502, "UPSTREAM_UNAVAILABLE", "The Hosptic service could not be reached. Try again.");
  }

  const downstream = buildDownstreamHeaders(upstream.headers);
  downstream.set("x-request-id", upstream.headers.get("x-request-id") || requestId);
  return new Response(upstream.body, { status: upstream.status, headers: downstream });
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
