/**
 * REST API client for AI Teacher backend.
 * Endpoints follow docs/ARCHITECTURE.md section 4.
 */

export class ApiError extends Error {
  /**
   * @param {string} message
   * @param {number} [status=0]
   * @param {unknown} [details=null]
   */
  constructor(message, status = 0, details = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

/**
 * Resolve API base URL. Uses relative paths on http(s), falls back to local default on file://.
 */
function getApiBase() {
  if (window.location.protocol === "file:") {
    return "http://127.0.0.1:8000";
  }
  return "";
}

/**
 * Perform a JSON request to the backend.
 * @param {string} path
 * @param {RequestInit} [options]
 */
async function requestJson(path, options = {}) {
  const url = `${getApiBase()}${path}`;
  const headers = new Headers(options.headers || {});
  if (options.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch (err) {
    throw new ApiError(
      "Không thể kết nối tới máy chủ backend. Hãy kiểm tra xem server FastAPI đã chạy chưa.",
      0,
      err
    );
  }

  const contentType = response.headers.get("content-type") || "";
  let payload = null;
  if (contentType.includes("application/json")) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  } else {
    try {
      const text = await response.text();
      payload = text ? { detail: text } : null;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const serverMessage = extractErrorMessage(payload, response.status);
    throw new ApiError(serverMessage, response.status, payload);
  }

  return payload;
}

/**
 * Extract readable error message from FastAPI error responses.
 * @param {any} payload
 * @param {number} status
 */
function extractErrorMessage(payload, status) {
  if (payload && typeof payload === "object") {
    if (typeof payload.detail === "string" && payload.detail.trim()) {
      return payload.detail;
    }
    if (Array.isArray(payload.detail) && payload.detail.length > 0) {
      const first = payload.detail[0];
      if (first && typeof first.msg === "string") {
        return first.msg;
      }
    }
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message;
    }
  }
  return `Máy chủ phản hồi lỗi (HTTP ${status}).`;
}

/**
 * GET /api/health
 * @returns {Promise<{status: string, llm_provider: string}>}
 */
export async function checkHealth() {
  return requestJson("/api/health", { method: "GET" });
}

/**
 * GET /api/lessons
 * @returns {Promise<Array<object>>}
 */
export async function listLessons() {
  const data = await requestJson("/api/lessons", { method: "GET" });
  if (Array.isArray(data)) {
    return data;
  }
  if (data && Array.isArray(data.lessons)) {
    return data.lessons;
  }
  if (data && Array.isArray(data.items)) {
    return data.items;
  }
  return [];
}

/**
 * GET /api/lessons/{id}
 * @param {number|string} lessonId
 * @returns {Promise<object>}
 */
export async function getLesson(lessonId) {
  return requestJson(`/api/lessons/${encodeURIComponent(String(lessonId))}`, {
    method: "GET",
  });
}

/**
 * POST /api/lessons
 * @param {{ topic: string, grade?: string|null, duration_minutes?: number, language?: string }} params
 * @returns {Promise<object>}
 */
export async function createLesson({
  topic,
  grade = null,
  duration_minutes = 10,
  language = "vi",
}) {
  const cleanGrade = typeof grade === "string" && grade.trim() ? grade.trim() : null;
  const parsedDuration = Number.isFinite(Number(duration_minutes))
    ? Math.max(1, Math.round(Number(duration_minutes)))
    : 10;

  return requestJson("/api/lessons", {
    method: "POST",
    body: JSON.stringify({
      topic: String(topic).trim(),
      grade: cleanGrade,
      duration_minutes: parsedDuration,
      language,
    }),
  });
}

/**
 * POST /api/sessions
 * @param {number} lessonId
 * @returns {Promise<{session_id: string}>}
 */
export async function createSession(lessonId) {
  return requestJson("/api/sessions", {
    method: "POST",
    body: JSON.stringify({ lesson_id: Number(lessonId) }),
  });
}
