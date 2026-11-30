/**
 * WebSocket client for /ws/sessions/{session_id}.
 * Strictly follows message names & fields in docs/ARCHITECTURE.md section 4.
 */

export class SessionClient {
  /**
   * @param {string} sessionId
   * @param {object} [handlers]
   */
  constructor(sessionId, handlers = {}) {
    this.sessionId = sessionId;
    this.handlers = handlers;
    this.ws = null;
    this.closedByUser = false;
  }

  /**
   * Build WebSocket URL matching current origin (with localhost fallback on file://).
   */
  buildUrl() {
    const encodedId = encodeURIComponent(String(this.sessionId));
    if (window.location.protocol === "file:") {
      return `ws://127.0.0.1:8000/ws/sessions/${encodedId}`;
    }
    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${window.location.host}/ws/sessions/${encodedId}`;
  }

  /**
   * Open the WebSocket connection.
   */
  connect() {
    this.closedByUser = false;
    const url = this.buildUrl();
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener("open", () => {
      if (this.ws !== ws) return;
      this.handlers.onOpen?.();
    });

    ws.addEventListener("message", (event) => {
      if (this.ws !== ws) return;
      this._handleRawMessage(event.data);
    });

    ws.addEventListener("error", (event) => {
      if (this.ws !== ws) return;
      this.handlers.onError?.(event);
    });

    ws.addEventListener("close", (event) => {
      if (this.ws !== ws) return;
      this.ws = null;
      this.handlers.onClose?.({
        code: event.code,
        reason: event.reason,
        wasClean: event.wasClean,
        closedByUser: this.closedByUser,
      });
    });
  }

  /**
   * Close the WebSocket connection cleanly.
   */
  close() {
    this.closedByUser = true;
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close(1000, "client_leave");
      }
    }
  }

  /**
   * @returns {boolean}
   */
  isConnected() {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  /**
   * Send a JSON payload if socket is open.
   * @param {object} payload
   * @returns {boolean}
   */
  send(payload) {
    if (!this.isConnected()) {
      return false;
    }
    this.ws.send(JSON.stringify(payload));
    return true;
  }

  // ---- Client -> Server protocol messages ----

  start() {
    return this.send({ type: "start" });
  }

  /**
   * @param {number} index
   */
  chunkDone(index) {
    const safeIndex = Math.max(0, Math.trunc(Number(index) || 0));
    return this.send({ type: "chunk_done", index: safeIndex });
  }

  /**
   * @param {string} text
   * @param {string} [screenContext]
   */
  sendQuestion(text, screenContext) {
    const payload = { type: "question", text: String(text) };
    if (screenContext !== undefined && screenContext !== null) {
      payload.screen_context = screenContext;
    }
    return this.send(payload);
  }

  /**
   * @param {boolean} value
   */
  sendUnderstood(value) {
    return this.send({ type: "understood", value: Boolean(value) });
  }

  /**
   * @param {"focused"|"distracted"|"absent"} state
   * @param {number} score
   */
  sendAttention(state, score) {
    const clamped = Math.max(0, Math.min(1, Number(score) || 0));
    return this.send({
      type: "attention",
      state,
      score: Math.round(clamped * 1000) / 1000,
    });
  }

  pause() {
    return this.send({ type: "pause" });
  }

  resume() {
    return this.send({ type: "resume" });
  }

  // ---- Server -> Client dispatch ----

  /**
   * @param {string} raw
   */
  _handleRawMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      this.handlers.onServerError?.({
        message: "Nhận được dữ liệu không hợp lệ từ máy chủ.",
      });
      return;
    }

    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") {
      return;
    }

    this.handlers.onMessage?.(msg);

    switch (msg.type) {
      case "state":
        this.handlers.onState?.(msg);
        break;
      case "lecture_chunk":
        this.handlers.onLectureChunk?.(msg);
        break;
      case "answer":
        this.handlers.onAnswer?.(msg);
        break;
      case "check":
        this.handlers.onCheck?.(msg);
        break;
      case "reminder":
        this.handlers.onReminder?.(msg);
        break;
      case "lecture_end":
        this.handlers.onLectureEnd?.(msg);
        break;
      case "error":
        this.handlers.onServerError?.(msg);
        break;
      default:
        break;
    }
  }
}
