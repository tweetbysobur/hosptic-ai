// Browser API client. Cookies are HTTP-only and are never read or stored by this code. The one
// exception is csrf_token, which the contract defines as readable: it is copied into the
// X-CSRF-Token header on POST, PATCH and DELETE. No token is written to browser storage.

import { API_PREFIX, CSRF_COOKIE, CSRF_HEADER, CSRF_METHODS, DEFAULT_TIMEOUT_MS, ANALYSIS_TIMEOUT_MS, UPLOAD_TIMEOUT_MS } from "./config.js";
import { ENDPOINTS, pathFor } from "./endpoints.js";
import { ApiError, fromEnvelope, networkError, timeoutError } from "./errors.js";

// Requests that must never trigger a refresh attempt, to avoid loops.
const NO_REFRESH = [ENDPOINTS.login.path, ENDPOINTS.register.path, ENDPOINTS.registerPersonal.path, ENDPOINTS.refresh.path, ENDPOINTS.logout.path];

export function readBrowserCookie(name) {
  if (typeof document === "undefined") return null;
  const match = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

// File name from a Content-Disposition header. The UTF-8 `filename*` form (RFC 6266) wins over the
// ASCII `filename` fallback, so names with accents or other scripts survive.
export function fileNameFromDisposition(header) {
  const value = String(header || "");
  const extended = value.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1];
  if (extended) {
    try { return decodeURIComponent(extended.trim().replace(/^"|"$/g, "")); } catch { /* fall back to the ASCII name */ }
  }
  return value.match(/filename\s*=\s*"([^"]+)"/i)?.[1] || value.match(/filename\s*=\s*([^";]+)/i)?.[1]?.trim() || null;
}

export function createApiClient({ fetchImpl, readCookie = readBrowserCookie, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const doFetch = fetchImpl ?? ((url, init) => fetch(url, init));
  let refreshInFlight = null;

  async function send(method, path, { body, form, retry = true, timeout = timeoutMs, raw = false } = {}) {
    const headers = { Accept: raw ? "*/*" : "application/json" };
    if (body !== undefined && !form) headers["Content-Type"] = "application/json";
    if (CSRF_METHODS.includes(method)) {
      const token = readCookie(CSRF_COOKIE);
      if (token) headers[CSRF_HEADER] = token;
    }

    let response;
    try {
      response = await doFetch(`${API_PREFIX}${path}`, {
        method,
        headers,
        body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
        credentials: "same-origin",
        cache: "no-store",
        signal: AbortSignal.timeout(timeout),
      });
    } catch (cause) {
      throw cause?.name === "TimeoutError" || cause?.name === "AbortError" ? timeoutError() : networkError();
    }

    // Binary downloads (report PDFs): return the body as a Blob with its file name.
    if (raw && response.ok) {
      const disposition = response.headers.get("content-disposition") || "";
      return { blob: await response.blob(), fileName: fileNameFromDisposition(disposition) };
    }

    const payload = await response.json().catch(() => null);
    if (response.ok && payload && payload.success === true) return payload.data;
    if (response.ok) throw new ApiError({ status: response.status, code: "INVALID_RESPONSE", message: "The server sent an unexpected response." });

    if (response.status === 401 && retry && !NO_REFRESH.includes(path)) {
      if (await refresh()) return send(method, path, { body, form, retry: false, timeout, raw });
      // Another tab may have refreshed the session a moment earlier, which makes this tab's refresh a
      // refused duplicate while the new cookie is already in the browser. Try the request once more
      // before calling the session expired. The first attempt was refused before doing anything.
      try {
        return await send(method, path, { body, form, retry: false, timeout, raw });
      } catch (again) {
        if (again instanceof ApiError && again.status === 401) throw new ApiError({ ...fromEnvelope(401, payload), sessionExpired: true });
        throw again;
      }
    }
    throw fromEnvelope(response.status, payload);
  }

  // One refresh at a time. Parallel 401s share the same refresh instead of rotating the token repeatedly.
  function refresh() {
    if (!refreshInFlight) {
      const pending = send("POST", ENDPOINTS.refresh.path, { retry: false })
        .then(() => true, () => false)
        .finally(() => { if (refreshInFlight === pending) refreshInFlight = null; });
      refreshInFlight = pending;
    }
    return refreshInFlight;
  }

  return {
    send,
    auth: {
      register: (body) => send(ENDPOINTS.register.method, ENDPOINTS.register.path, { body }),
      // Hosptic Public: a personal account with its own private workspace. No organisation fields.
      registerPersonal: ({ fullName, email, password }) => send(ENDPOINTS.registerPersonal.method, ENDPOINTS.registerPersonal.path, { body: { fullName, email, password } }),
      // `organizationId` is optional: without it the backend opens the oldest active membership.
      login: ({ email, password, organizationId }) =>
        send(ENDPOINTS.login.method, ENDPOINTS.login.path, { body: { email, password, ...(organizationId ? { organizationId } : {}) } }),
      logout: () => send(ENDPOINTS.logout.method, ENDPOINTS.logout.path),
      me: () => send(ENDPOINTS.me.method, ENDPOINTS.me.path),
    },
    organization: {
      get: () => send(ENDPOINTS.organization.method, ENDPOINTS.organization.path),
      update: (fields) => send(ENDPOINTS.organizationUpdate.method, ENDPOINTS.organizationUpdate.path, { body: fields }),
    },
    members: {
      list: () => send(ENDPOINTS.memberList.method, ENDPOINTS.memberList.path),
      // Adds an existing account; the backend returns 404 when no account has this email.
      add: ({ email, role }) => send(ENDPOINTS.memberInvite.method, ENDPOINTS.memberInvite.path, { body: { email, role } }),
      update: (id, fields) => send(ENDPOINTS.memberUpdate.method, pathFor(ENDPOINTS.memberUpdate, id), { body: fields }),
      remove: (id) => send(ENDPOINTS.memberRemove.method, pathFor(ENDPOINTS.memberRemove, id)),
    },
    datasets: {
      list: (page = 1) => send(ENDPOINTS.datasetList.method, `${ENDPOINTS.datasetList.path}?page=${Math.max(1, Number(page) || 1)}&pageSize=100`),
      get: (id) => send(ENDPOINTS.datasetGet.method, pathFor(ENDPOINTS.datasetGet, id)),
      // Changes only the name or description. The stored file and its columns are never touched.
      update: (id, fields) => send(ENDPOINTS.datasetUpdate.method, pathFor(ENDPOINTS.datasetUpdate, id), { body: fields }),
      // First rows; personal-data columns come back as "[masked]".
      preview: (id, limit = 20) => send(ENDPOINTS.datasetPreview.method, `${pathFor(ENDPOINTS.datasetPreview, id)}?limit=${Math.min(50, Math.max(1, Number(limit) || 20))}`),
      quality: (id) => send(ENDPOINTS.datasetQuality.method, pathFor(ENDPOINTS.datasetQuality, id)),
      // Short-lived signed URL for the original file (501 when the backend uses local storage).
      download: (id) => send(ENDPOINTS.datasetDownload.method, pathFor(ENDPOINTS.datasetDownload, id)),
      remove: (id) => send(ENDPOINTS.datasetDelete.method, pathFor(ENDPOINTS.datasetDelete, id)),
      // Multipart upload. The browser sets the multipart boundary, so no Content-Type is added here.
      upload: (form) => send(ENDPOINTS.datasetUpload.method, ENDPOINTS.datasetUpload.path, { form, timeout: UPLOAD_TIMEOUT_MS }),
    },
    analysis: {
      // With `conversationId`, earlier turns of that conversation are used as context.
      create: ({ datasetId, question, conversationId }) =>
        send(ENDPOINTS.analysisCreate.method, ENDPOINTS.analysisCreate.path, { body: { datasetId, question, ...(conversationId ? { conversationId } : {}) }, timeout: ANALYSIS_TIMEOUT_MS }),
      // The organisation's analyses, newest first. `meta.total` counts all of them.
      list: (pageSize = 5) => send(ENDPOINTS.analysisList.method, `${ENDPOINTS.analysisList.path}?page=1&pageSize=${Math.min(100, Math.max(1, Number(pageSize) || 5))}`),
      get: (id) => send(ENDPOINTS.analysisGet.method, pathFor(ENDPOINTS.analysisGet, id)),
      retry: (id) => send(ENDPOINTS.analysisRetry.method, pathFor(ENDPOINTS.analysisRetry, id), { timeout: ANALYSIS_TIMEOUT_MS }),
    },
    reports: {
      create: ({ analysisId, title }) => send(ENDPOINTS.reportCreate.method, ENDPOINTS.reportCreate.path, { body: { analysisId, ...(title ? { title } : {}) } }),
      list: (page = 1) => send(ENDPOINTS.reportList.method, `${ENDPOINTS.reportList.path}?page=${Math.max(1, Number(page) || 1)}&pageSize=100`),
      get: (id) => send(ENDPOINTS.reportGet.method, pathFor(ENDPOINTS.reportGet, id)),
      update: (id, { title }) => send(ENDPOINTS.reportUpdate.method, pathFor(ENDPOINTS.reportUpdate, id), { body: { title } }),
      remove: (id) => send(ENDPOINTS.reportDelete.method, pathFor(ENDPOINTS.reportDelete, id)),
      download: (id) => send(ENDPOINTS.reportDownload.method, pathFor(ENDPOINTS.reportDownload, id), { raw: true }),
    },
    // The signed-in member's own conversations. Each one is about a single dataset.
    conversations: {
      create: ({ datasetId, title }) => send(ENDPOINTS.conversationCreate.method, ENDPOINTS.conversationCreate.path, { body: { datasetId, ...(title ? { title } : {}) } }),
      list: (page = 1) => send(ENDPOINTS.conversationList.method, `${ENDPOINTS.conversationList.path}?page=${Math.max(1, Number(page) || 1)}&pageSize=100`),
      get: (id) => send(ENDPOINTS.conversationGet.method, pathFor(ENDPOINTS.conversationGet, id)),
      rename: (id, title) => send(ENDPOINTS.conversationUpdate.method, pathFor(ENDPOINTS.conversationUpdate, id), { body: { title } }),
      remove: (id) => send(ENDPOINTS.conversationDelete.method, pathFor(ENDPOINTS.conversationDelete, id)),
    },
  };
}

export const apiClient = createApiClient();
