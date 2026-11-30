/**
 * Main page flow controller for AI Teacher MVP classroom.
 */

import {
  ApiError,
  checkHealth,
  createLesson,
  createSession,
  getLesson,
  listLessons,
} from "./api.js";
import { AttentionTracker } from "./attention.js";
import { SessionClient } from "./session.js";
import { SpeechController, VoiceQuestionInput } from "./speech.js";

// ---- FSM state presentation ----

const FSM_LABELS = {
  IDLE: { label: "Chờ bắt đầu", css: "fsm-badge--idle" },
  LECTURING: { label: "Đang giảng", css: "fsm-badge--lecturing" },
  ANSWERING: { label: "Đang trả lời", css: "fsm-badge--answering" },
  CHECKING: { label: "Kiểm tra hiểu", css: "fsm-badge--checking" },
  PAUSED: { label: "Tạm dừng", css: "fsm-badge--paused" },
  FINISHED: { label: "Hoàn thành", css: "fsm-badge--finished" },
};

const ATTENTION_LABELS = {
  focused: { label: "Đang tập trung", css: "attention-pill--focused", barColor: "var(--state-focused)" },
  distracted: { label: "Mất tập trung", css: "attention-pill--distracted", barColor: "var(--state-distracted)" },
  absent: { label: "Không thấy mặt", css: "attention-pill--absent", barColor: "var(--state-absent)" },
  off: { label: "Chưa theo dõi", css: "attention-pill--off", barColor: "var(--state-neutral)" },
};

// ---- DOM references ----

const dom = {
  // Global
  backendStatus: document.getElementById("backend-status"),
  backendStatusText: document.getElementById("backend-status-text"),
  globalBanner: document.getElementById("global-banner"),
  globalBannerTitle: document.getElementById("global-banner-title"),
  globalBannerMessage: document.getElementById("global-banner-message"),
  btnRetryHealth: document.getElementById("btn-retry-health"),
  toastContainer: document.getElementById("toast-container"),

  // Setup view
  viewSetup: document.getElementById("view-setup"),
  lessonForm: document.getElementById("lesson-form"),
  inputTopic: document.getElementById("input-topic"),
  inputGrade: document.getElementById("input-grade"),
  inputDuration: document.getElementById("input-duration"),
  createFormError: document.getElementById("create-form-error"),
  btnCreateLesson: document.getElementById("btn-create-lesson"),
  btnRefreshLessons: document.getElementById("btn-refresh-lessons"),
  lessonsEmpty: document.getElementById("lessons-empty"),
  lessonsList: document.getElementById("lessons-list"),
  btnEnterClass: document.getElementById("btn-enter-class"),

  // Classroom view
  viewClassroom: document.getElementById("view-classroom"),
  btnBackSetup: document.getElementById("btn-back-setup"),
  classroomTitle: document.getElementById("classroom-title"),
  classroomSubtitle: document.getElementById("classroom-subtitle"),
  fsmBadge: document.getElementById("fsm-badge"),
  btnToggleTts: document.getElementById("btn-toggle-tts"),

  chunkProgressLabel: document.getElementById("chunk-progress-label"),
  speakingIndicator: document.getElementById("speaking-indicator"),
  chunkProgressTrack: document.getElementById("chunk-progress-track"),
  chunkProgressFill: document.getElementById("chunk-progress-fill"),
  lectureActiveText: document.getElementById("lecture-active-text"),
  lectureEndBox: document.getElementById("lecture-end-box"),
  lectureEndText: document.getElementById("lecture-end-text"),

  btnStartLecture: document.getElementById("btn-start-lecture"),
  btnPauseLecture: document.getElementById("btn-pause-lecture"),
  btnResumeLecture: document.getElementById("btn-resume-lecture"),
  wsStatusNote: document.getElementById("ws-status-note"),
  chunkOutline: document.getElementById("chunk-outline"),

  // Camera & attention
  btnToggleCamera: document.getElementById("btn-toggle-camera"),
  cameraVideo: document.getElementById("camera-video"),
  cameraPlaceholder: document.getElementById("camera-placeholder"),
  cameraPlaceholderText: document.getElementById("camera-placeholder-text"),
  attentionPill: document.getElementById("attention-pill"),
  attentionLabel: document.getElementById("attention-label"),
  attentionBarFill: document.getElementById("attention-bar-fill"),
  attentionScoreText: document.getElementById("attention-score-text"),
  cameraNotice: document.getElementById("camera-notice"),

  // Chat & STT
  chatMessages: document.getElementById("chat-messages"),
  chatEmpty: document.getElementById("chat-empty"),
  sttStatus: document.getElementById("stt-status"),
  questionForm: document.getElementById("question-form"),
  inputQuestion: document.getElementById("input-question"),
  btnRaiseHand: document.getElementById("btn-raise-hand"),
  btnSendQuestion: document.getElementById("btn-send-question"),
};

// ---- Application state ----

const appState = {
  backendOnline: false,
  lessons: [],
  selectedLessonId: null,
  inClassroom: false,
  currentLesson: null,
  sessionClient: null,
  fsmState: "IDLE",
  currentChunkIndex: -1,
  currentChunkText: "",
  totalChunks: 0,
  pendingChunkCompletion: false,
  resumeFallbackTimer: null,
  cameraUserDisabled: false,
};

// ---- Speech & Attention controllers ----

const speech = new SpeechController({
  ttsEnabled: true,
  onSpeakingChange(isSpeaking) {
    dom.speakingIndicator.hidden = !isSpeaking;
  },
});

const attentionTracker = new AttentionTracker({
  videoElement: dom.cameraVideo,
  onUiUpdate(sample) {
    renderAttentionIndicator(sample.state, sample.score);
  },
  onSample(sample) {
    if (appState.inClassroom && appState.sessionClient?.isConnected()) {
      appState.sessionClient.sendAttention(sample.state, sample.score);
    }
  },
  onStatusChange(status, message) {
    if (status === "loading") {
      dom.cameraPlaceholder.hidden = false;
      dom.cameraPlaceholderText.textContent = message || "Đang khởi động camera...";
      dom.btnToggleCamera.textContent = "Tắt camera";
      dom.btnToggleCamera.disabled = false;
      renderAttentionIndicator("off", null);
    } else if (status === "active") {
      dom.cameraPlaceholder.hidden = true;
      dom.cameraNotice.hidden = true;
      dom.btnToggleCamera.textContent = "Tắt camera";
      dom.btnToggleCamera.disabled = false;
    } else if (status === "disabled") {
      dom.cameraPlaceholder.hidden = false;
      dom.cameraPlaceholderText.textContent = "Theo dõi camera đang tắt";
      dom.btnToggleCamera.textContent = "Bật camera";
      dom.btnToggleCamera.disabled = false;
      renderAttentionIndicator("off", null);
    } else {
      dom.cameraPlaceholder.hidden = false;
      dom.cameraPlaceholderText.textContent = "Camera đang tắt";
      dom.btnToggleCamera.textContent = "Bật camera";
      dom.btnToggleCamera.disabled = false;
      renderAttentionIndicator("off", null);
    }
  },
  onError(message) {
    dom.cameraNotice.textContent = message;
    dom.cameraNotice.hidden = false;
  },
});

const voiceInput = new VoiceQuestionInput({
  onStart() {
    dom.btnRaiseHand.classList.add("is-recording");
    dom.btnRaiseHand.textContent = "Đang nghe...";
    dom.sttStatus.textContent = "Đang lắng nghe — thả nút khi nói xong.";
    dom.sttStatus.hidden = false;
  },
  onInterim(transcript) {
    if (transcript) {
      dom.inputQuestion.value = transcript;
      dom.sttStatus.textContent = `Đang nghe: "${transcript}"`;
    }
  },
  onResult(finalTranscript) {
    dom.inputQuestion.value = "";
    dom.sttStatus.hidden = true;
    submitQuestionText(finalTranscript);
  },
  onEnd() {
    dom.btnRaiseHand.classList.remove("is-recording");
    dom.btnRaiseHand.textContent = "Giơ tay hỏi";
    // If the student released without speaking anything during a lecture chunk, resume reading
    if (
      appState.inClassroom &&
      appState.fsmState === "LECTURING" &&
      appState.pendingChunkCompletion &&
      !speech.pendingLectureItem &&
      appState.currentChunkText
    ) {
      speakCurrentChunk(appState.currentChunkIndex, appState.currentChunkText);
    }
  },
  onError(message) {
    dom.sttStatus.textContent = message;
    dom.sttStatus.hidden = false;
  },
});

// ---- Utilities ----

function normalizeFsmState(raw) {
  const key = String(raw || "IDLE").trim().toUpperCase();
  return FSM_LABELS[key] ? key : "IDLE";
}

function formatDateTime(isoString) {
  if (!isoString) return "";
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return "";
  try {
    return date.toLocaleString("vi-VN", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

/**
 * Show a dismissible floating toast.
 * @param {{ title: string, message: string, variant?: "info"|"distracted"|"absent"|"error", durationMs?: number }} opts
 */
function showToast({ title, message, variant = "info", durationMs = 7000 }) {
  const toast = document.createElement("div");
  toast.className = `toast toast--${variant}`;

  const content = document.createElement("div");
  const heading = document.createElement("p");
  heading.className = "toast-title";
  heading.textContent = title;

  const body = document.createElement("p");
  body.className = "toast-message";
  body.textContent = message;

  content.append(heading, body);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "toast-close";
  closeBtn.setAttribute("aria-label", "Đóng thông báo");
  closeBtn.textContent = "×";

  let timerId = null;
  const dismiss = () => {
    if (timerId !== null) {
      window.clearTimeout(timerId);
      timerId = null;
    }
    toast.remove();
  };

  closeBtn.addEventListener("click", dismiss);
  toast.append(content, closeBtn);
  dom.toastContainer.appendChild(toast);

  if (durationMs > 0) {
    timerId = window.setTimeout(dismiss, durationMs);
  }
}

// ---- Backend health & Setup view ----

function setBackendStatus(kind, text) {
  dom.backendStatus.className = `status-chip status-chip--${kind}`;
  dom.backendStatusText.textContent = text;
}

async function refreshHealthAndLessons() {
  setBackendStatus("loading", "Đang kiểm tra máy chủ...");
  try {
    const health = await checkHealth();
    appState.backendOnline = true;
    const provider = health?.llm_provider || "mock";
    setBackendStatus("ok", `Sẵn sàng (${provider})`);
    dom.globalBanner.hidden = true;
    await loadLessonsList();
  } catch (err) {
    appState.backendOnline = false;
    setBackendStatus("error", "Chưa kết nối máy chủ");
    dom.globalBannerTitle.textContent = "Chưa kết nối được máy chủ backend";
    dom.globalBannerMessage.textContent =
      err instanceof ApiError
        ? err.message
        : "Hãy chạy backend FastAPI (http://127.0.0.1:8000) rồi bấm Thử lại.";
    dom.globalBanner.hidden = false;
    renderLessonsList();
  }
}

async function loadLessonsList() {
  try {
    const lessons = await listLessons();
    appState.lessons = lessons;
    if (
      appState.selectedLessonId !== null &&
      !lessons.some((l) => String(l.id) === String(appState.selectedLessonId))
    ) {
      appState.selectedLessonId = null;
    }
    renderLessonsList();
  } catch (err) {
    if (appState.backendOnline) {
      showToast({
        title: "Không tải được danh sách bài giảng",
        message: err instanceof ApiError ? err.message : "Vui lòng thử làm mới lại.",
        variant: "error",
      });
    }
  }
}

function renderLessonsList() {
  dom.lessonsList.innerHTML = "";
  const hasLessons = appState.lessons.length > 0;
  dom.lessonsEmpty.hidden = hasLessons;

  for (const lesson of appState.lessons) {
    const li = document.createElement("li");
    li.className = "lesson-item";
    li.setAttribute("role", "option");
    li.tabIndex = 0;

    const isSelected =
      appState.selectedLessonId !== null &&
      String(lesson.id) === String(appState.selectedLessonId);
    if (isSelected) {
      li.classList.add("is-selected");
      li.setAttribute("aria-selected", "true");
    } else {
      li.setAttribute("aria-selected", "false");
    }

    const title = document.createElement("p");
    title.className = "lesson-item-title";
    title.textContent = lesson.title || lesson.topic || `Bài giảng #${lesson.id}`;

    const metaParts = [];
    if (lesson.grade) metaParts.push(lesson.grade);
    const chunkCount = Array.isArray(lesson.chunks) ? lesson.chunks.length : 0;
    if (chunkCount > 0) metaParts.push(`${chunkCount} đoạn`);
    const createdStr = formatDateTime(lesson.created_at);
    if (createdStr) metaParts.push(createdStr);

    const meta = document.createElement("p");
    meta.className = "lesson-item-meta";
    meta.textContent = metaParts.join(" — ") || "Sẵn sàng vào lớp";

    li.append(title, meta);

    const selectThis = () => {
      appState.selectedLessonId = lesson.id;
      renderLessonsList();
    };

    li.addEventListener("click", selectThis);
    li.addEventListener("dblclick", () => {
      selectThis();
      enterSelectedLesson();
    });
    li.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        selectThis();
      }
    });

    dom.lessonsList.appendChild(li);
  }

  dom.btnEnterClass.disabled =
    appState.selectedLessonId === null || !appState.backendOnline;
}

async function handleCreateLessonSubmit(event) {
  event.preventDefault();
  dom.createFormError.hidden = true;

  const topic = dom.inputTopic.value.trim();
  const grade = dom.inputGrade.value.trim();
  const durationMinutes = Number(dom.inputDuration.value) || 10;

  if (!topic) {
    dom.createFormError.textContent = "Vui lòng nhập chủ đề bài học trước khi tạo.";
    dom.createFormError.hidden = false;
    dom.inputTopic.focus();
    return;
  }

  dom.btnCreateLesson.disabled = true;
  dom.btnCreateLesson.textContent = "Đang tạo bài giảng...";

  try {
    const created = await createLesson({
      topic,
      grade: grade || null,
      duration_minutes: durationMinutes,
      language: "vi",
    });

    // Ensure backend status is marked online if it just came back
    if (!appState.backendOnline) {
      await refreshHealthAndLessons();
    } else {
      await loadLessonsList();
    }

    if (created && created.id !== undefined) {
      if (!appState.lessons.some((l) => String(l.id) === String(created.id))) {
        appState.lessons.unshift(created);
      }
      appState.selectedLessonId = created.id;
      renderLessonsList();
    }

    dom.inputTopic.value = "";
    dom.inputGrade.value = "";
    dom.inputDuration.value = "10";

    showToast({
      title: "Đã tạo bài giảng",
      message: `"${created.title || topic}" đã sẵn sàng. Bấm "Vào lớp" để bắt đầu học.`,
      durationMs: 5000,
    });
    dom.btnEnterClass.focus();
  } catch (err) {
    dom.createFormError.textContent =
      err instanceof ApiError
        ? err.message
        : "Không thể tạo bài giảng lúc này. Vui lòng thử lại.";
    dom.createFormError.hidden = false;
  } finally {
    dom.btnCreateLesson.disabled = false;
    dom.btnCreateLesson.textContent = "Tạo bài giảng";
  }
}

// ---- Classroom lifecycle ----

async function enterSelectedLesson() {
  if (appState.selectedLessonId === null) return;

  dom.btnEnterClass.disabled = true;
  dom.btnEnterClass.textContent = "Đang mở lớp...";

  try {
    let lesson =
      appState.lessons.find((l) => String(l.id) === String(appState.selectedLessonId)) ||
      null;

    if (!lesson || !Array.isArray(lesson.chunks)) {
      lesson = await getLesson(appState.selectedLessonId);
    }

    const sessionRes = await createSession(lesson.id);
    if (!sessionRes || !sessionRes.session_id) {
      throw new ApiError("Máy chủ không trả về mã phiên học.");
    }

    openClassroom(lesson, sessionRes.session_id);
  } catch (err) {
    showToast({
      title: "Không thể vào lớp học",
      message: err instanceof ApiError ? err.message : "Đã xảy ra lỗi khi tạo phiên học.",
      variant: "error",
    });
  } finally {
    dom.btnEnterClass.textContent = "Vào lớp";
    dom.btnEnterClass.disabled =
      appState.selectedLessonId === null || !appState.backendOnline;
  }
}

/**
 * Switch UI to classroom view, connect WebSocket, and start attention camera.
 * @param {object} lesson
 * @param {string} sessionId
 */
function openClassroom(lesson, sessionId) {
  leaveClassroomCleanup();

  appState.inClassroom = true;
  appState.currentLesson = lesson;
  appState.fsmState = "IDLE";
  appState.currentChunkIndex = -1;
  appState.currentChunkText = "";
  appState.totalChunks = Array.isArray(lesson.chunks) ? lesson.chunks.length : 0;
  appState.pendingChunkCompletion = false;
  appState.cameraUserDisabled = false;

  // Switch views
  dom.toastContainer.innerHTML = "";
  dom.viewSetup.hidden = true;
  dom.viewClassroom.hidden = false;

  // Header info
  dom.classroomTitle.textContent = lesson.title || lesson.topic || "Bài giảng";
  const subParts = [];
  if (lesson.grade) subParts.push(lesson.grade);
  if (appState.totalChunks > 0) subParts.push(`${appState.totalChunks} đoạn giảng`);
  dom.classroomSubtitle.textContent = subParts.join(" — ");

  // Reset lecture area
  dom.lectureActiveText.textContent =
    "Bấm Bắt đầu để giáo viên bắt đầu giảng bài.";
  dom.lectureEndBox.hidden = true;
  dom.lectureEndText.textContent = "";
  updateProgressUi(0, appState.totalChunks, false);
  renderChunkOutline(lesson.chunks || [], -1, false);
  updateFsmUi("IDLE");
  updateTtsButtonUi();

  // Reset chat area
  resetChatUi();
  dom.sttStatus.hidden = true;
  dom.cameraNotice.hidden = true;
  dom.wsStatusNote.textContent = "Đang kết nối phiên học...";

  // Connect WebSocket
  const client = new SessionClient(sessionId, {
    onOpen() {
      dom.wsStatusNote.textContent = "Đã kết nối. Sẵn sàng bắt đầu.";
      updateControlButtons();
    },
    onState(msg) {
      handleServerState(msg);
    },
    onLectureChunk(msg) {
      handleLectureChunk(msg);
    },
    onAnswer(msg) {
      handleAnswer(msg);
    },
    onCheck(msg) {
      handleCheck(msg);
    },
    onReminder(msg) {
      handleReminder(msg);
    },
    onLectureEnd(msg) {
      handleLectureEnd(msg);
    },
    onServerError(msg) {
      const text = msg?.message || "Đã xảy ra lỗi từ máy chủ.";
      appendChatBubble("error", "Thông báo lỗi", text);
      showToast({
        title: "Lỗi phiên học",
        message: text,
        variant: "error",
      });
    },
    onError() {
      dom.wsStatusNote.textContent = "Lỗi kết nối WebSocket với máy chủ.";
    },
    onClose(info) {
      if (info.closedByUser || !appState.inClassroom) return;
      speech.stopAll();
      clearResumeFallbackTimer();
      dom.wsStatusNote.textContent =
        "Mất kết nối phiên học. Bạn có thể quay lại danh sách để mở phiên mới.";
      updateControlButtons();
    },
  });

  appState.sessionClient = client;
  client.connect();

  // Start camera attention tracking (non-blocking; failures keep class running)
  attentionTracker.start();
}

function leaveClassroomCleanup() {
  clearResumeFallbackTimer();
  speech.stopAll();
  voiceInput.abort();
  attentionTracker.stop();

  if (appState.sessionClient) {
    appState.sessionClient.close();
    appState.sessionClient = null;
  }

  appState.inClassroom = false;
  appState.pendingChunkCompletion = false;
}

function leaveClassroomToSetup() {
  leaveClassroomCleanup();
  dom.viewClassroom.hidden = true;
  dom.viewSetup.hidden = false;
  loadLessonsList();
}

// ---- Server message handlers ----

function clearResumeFallbackTimer() {
  if (appState.resumeFallbackTimer !== null) {
    window.clearTimeout(appState.resumeFallbackTimer);
    appState.resumeFallbackTimer = null;
  }
}

function handleServerState(msg) {
  const prevState = appState.fsmState;
  const nextState = normalizeFsmState(msg.state);
  appState.fsmState = nextState;

  if (Number.isInteger(msg.total) && msg.total >= 0) {
    appState.totalChunks = msg.total;
  }

  if (
    Number.isInteger(msg.index) &&
    msg.index >= 0 &&
    appState.totalChunks > 0 &&
    nextState !== "IDLE"
  ) {
    const isFinished = nextState === "FINISHED";
    const shownCount = isFinished
      ? appState.totalChunks
      : Math.min(appState.totalChunks, msg.index + 1);
    updateProgressUi(shownCount, appState.totalChunks, isFinished);
  }

  updateFsmUi(nextState);

  if (nextState === "PAUSED") {
    speech.stopAll();
    clearResumeFallbackTimer();
    dom.wsStatusNote.textContent = "Bài giảng đang tạm dừng.";
  } else if (nextState === "LECTURING") {
    dom.wsStatusNote.textContent = "";
    // If resuming from PAUSED mid-chunk and backend does not re-send lecture_chunk,
    // resume speaking/timing the current chunk so chunk_done still fires.
    if (
      prevState === "PAUSED" &&
      appState.pendingChunkCompletion &&
      appState.currentChunkText
    ) {
      clearResumeFallbackTimer();
      appState.resumeFallbackTimer = window.setTimeout(() => {
        appState.resumeFallbackTimer = null;
        if (
          appState.inClassroom &&
          appState.fsmState === "LECTURING" &&
          appState.pendingChunkCompletion &&
          !speech.pendingLectureItem
        ) {
          speakCurrentChunk(appState.currentChunkIndex, appState.currentChunkText);
        }
      }, 150);
    }
  } else if (nextState === "ANSWERING") {
    dom.wsStatusNote.textContent = "Giáo viên đang giải đáp câu hỏi của em.";
  } else if (nextState === "CHECKING") {
    dom.wsStatusNote.textContent = "Hãy xác nhận xem em đã hiểu phần này chưa.";
  } else if (nextState === "FINISHED") {
    dom.wsStatusNote.textContent = "Bài giảng đã hoàn thành.";
  }
}

function handleLectureChunk(msg) {
  clearResumeFallbackTimer();

  const index = Number(msg.index ?? 0);
  const total = Number(msg.total ?? appState.totalChunks ?? 0);
  const text = String(msg.text || "");

  appState.currentChunkIndex = index;
  appState.totalChunks = total;
  appState.currentChunkText = text;
  appState.pendingChunkCompletion = true;

  if (appState.fsmState !== "LECTURING") {
    appState.fsmState = "LECTURING";
    updateFsmUi("LECTURING");
  }

  dom.lectureEndBox.hidden = true;
  dom.lectureActiveText.textContent = text;
  dom.wsStatusNote.textContent = "";

  updateProgressUi(index + 1, total, false);
  renderChunkOutline(appState.currentLesson?.chunks || [], index, false);

  speakCurrentChunk(index, text);
}

function speakCurrentChunk(index, text) {
  speech.speakLectureChunk(text, () => {
    if (
      !appState.inClassroom ||
      !appState.sessionClient?.isConnected() ||
      appState.fsmState !== "LECTURING" ||
      appState.currentChunkIndex !== index ||
      !appState.pendingChunkCompletion
    ) {
      return;
    }
    appState.pendingChunkCompletion = false;
    appState.sessionClient.chunkDone(index);
  });
}

function handleAnswer(msg) {
  clearResumeFallbackTimer();
  appState.pendingChunkCompletion = false;
  const text = String(msg.text || "").trim();
  if (!text) return;

  appendChatBubble("teacher", "Giáo viên", text);
  speech.speakAnswer(text);
}

function handleCheck(msg) {
  clearResumeFallbackTimer();
  const text = String(msg.text || "Em đã hiểu phần này chưa?").trim();
  appendCheckBubble(text);
  speech.speakCheck(text);
}

function handleReminder(msg) {
  const reason = msg.reason === "absent" ? "absent" : "distracted";
  const text = String(msg.text || "Em hãy tập trung lại vào bài giảng nhé!").trim();

  showToast({
    title: reason === "absent" ? "Không thấy học sinh" : "Nhắc nhở tập trung",
    message: text,
    variant: reason,
    durationMs: 8000,
  });

  speech.speakReminder(text);
}

function handleLectureEnd(msg) {
  clearResumeFallbackTimer();
  appState.pendingChunkCompletion = false;
  appState.fsmState = "FINISHED";
  updateFsmUi("FINISHED");

  const text = String(msg.text || "Chúc mừng em đã hoàn thành bài giảng!").trim();
  updateProgressUi(appState.totalChunks, appState.totalChunks, true);
  renderChunkOutline(appState.currentLesson?.chunks || [], appState.totalChunks, true);

  dom.lectureEndText.textContent = text;
  dom.lectureEndBox.hidden = false;
  dom.wsStatusNote.textContent = "Bài giảng đã hoàn thành.";

  appendChatBubble("system", "Kết thúc bài giảng", text);
  speech.speakNotice(text);
}

// ---- Classroom UI rendering helpers ----

function updateFsmUi(stateKey) {
  const info = FSM_LABELS[stateKey] || FSM_LABELS.IDLE;
  dom.fsmBadge.textContent = info.label;
  dom.fsmBadge.className = `fsm-badge ${info.css}`;
  updateControlButtons();
}

function updateControlButtons() {
  const connected = Boolean(appState.sessionClient?.isConnected());
  const st = appState.fsmState;

  dom.btnStartLecture.hidden = st !== "IDLE";
  dom.btnStartLecture.disabled = !connected;

  dom.btnPauseLecture.hidden = !(
    st === "LECTURING" ||
    st === "ANSWERING" ||
    st === "CHECKING"
  );
  dom.btnPauseLecture.disabled = !connected;

  dom.btnResumeLecture.hidden = st !== "PAUSED";
  dom.btnResumeLecture.disabled = !connected;

  const canAsk = connected && (st === "LECTURING" || st === "CHECKING");
  dom.inputQuestion.disabled = !canAsk;
  dom.btnSendQuestion.disabled = !canAsk;
  dom.btnRaiseHand.disabled = !canAsk;

  if (!connected) {
    dom.inputQuestion.placeholder = "Chưa kết nối phiên học...";
  } else if (st === "IDLE") {
    dom.inputQuestion.placeholder = "Bấm Bắt đầu để đặt câu hỏi...";
  } else if (st === "ANSWERING") {
    dom.inputQuestion.placeholder = "Giáo viên đang trả lời câu hỏi...";
  } else if (st === "PAUSED") {
    dom.inputQuestion.placeholder = "Bấm Tiếp tục để đặt câu hỏi...";
  } else if (st === "FINISHED") {
    dom.inputQuestion.placeholder = "Buổi học đã kết thúc.";
  } else {
    dom.inputQuestion.placeholder = "Nhập câu hỏi của em...";
  }

  if (st !== "CHECKING") {
    disableActiveCheckCards();
  }
}

function updateProgressUi(currentNumber, total, completed) {
  const safeTotal = Math.max(0, Number(total) || 0);
  const safeCurrent = Math.max(0, Math.min(safeTotal, Number(currentNumber) || 0));
  const percent =
    safeTotal === 0 ? 0 : completed ? 100 : Math.round((safeCurrent / safeTotal) * 100);

  dom.chunkProgressLabel.textContent = `Đoạn ${safeCurrent} / ${safeTotal}`;
  dom.chunkProgressFill.style.width = `${percent}%`;
  dom.chunkProgressTrack.setAttribute("aria-valuenow", String(percent));
}

function renderChunkOutline(chunks, activeIndex, allDone) {
  dom.chunkOutline.innerHTML = "";
  if (!Array.isArray(chunks) || chunks.length === 0) {
    const emptyLi = document.createElement("li");
    emptyLi.className = "chunk-outline-item";
    emptyLi.textContent = "Nội dung các đoạn giảng sẽ hiển thị khi bài bắt đầu.";
    dom.chunkOutline.appendChild(emptyLi);
    return;
  }

  chunks.forEach((chunkText, idx) => {
    const li = document.createElement("li");
    li.className = "chunk-outline-item";
    if (allDone || (activeIndex >= 0 && idx < activeIndex)) {
      li.classList.add("is-done");
    } else if (idx === activeIndex) {
      li.classList.add("is-active");
    }

    const num = document.createElement("span");
    num.className = "chunk-outline-num";
    num.textContent = String(idx + 1);

    const preview = document.createElement("span");
    preview.className = "chunk-outline-preview";
    preview.textContent = String(chunkText || "");

    li.append(num, preview);
    dom.chunkOutline.appendChild(li);

    if (idx === activeIndex) {
      li.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  });
}

function renderAttentionIndicator(stateKey, score) {
  const info = ATTENTION_LABELS[stateKey] || ATTENTION_LABELS.off;
  dom.attentionPill.className = `attention-pill ${info.css}`;
  dom.attentionLabel.textContent = info.label;

  if (typeof score === "number" && Number.isFinite(score) && stateKey !== "off") {
    const pct = Math.max(0, Math.min(100, Math.round(score * 100)));
    dom.attentionBarFill.style.width = `${pct}%`;
    dom.attentionBarFill.style.backgroundColor = info.barColor;
    dom.attentionScoreText.textContent = `${pct}%`;
  } else {
    dom.attentionBarFill.style.width = "0%";
    dom.attentionBarFill.style.backgroundColor = "var(--state-neutral)";
    dom.attentionScoreText.textContent = "--";
  }
}

function updateTtsButtonUi() {
  const enabled = speech.isTtsEnabled();
  dom.btnToggleTts.textContent = enabled ? "Giọng đọc: Bật" : "Giọng đọc: Tắt";
  dom.btnToggleTts.setAttribute("aria-pressed", String(enabled));
}

// ---- Chat rendering & interactions ----

function resetChatUi() {
  dom.chatMessages.innerHTML = "";
  dom.chatMessages.appendChild(dom.chatEmpty);
  dom.chatEmpty.hidden = false;
  dom.inputQuestion.value = "";
}

function appendChatBubble(kind, roleLabel, text) {
  dom.chatEmpty.hidden = true;
  const bubble = document.createElement("div");
  bubble.className = `chat-msg chat-msg--${kind}`;

  if (roleLabel) {
    const roleEl = document.createElement("span");
    roleEl.className = "chat-msg-role";
    roleEl.textContent = roleLabel;
    bubble.appendChild(roleEl);
  }

  const bodyEl = document.createElement("span");
  bodyEl.textContent = text;
  bubble.appendChild(bodyEl);

  dom.chatMessages.appendChild(bubble);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
}

function disableActiveCheckCards() {
  const buttons = dom.chatMessages.querySelectorAll(".check-actions button:not(:disabled)");
  for (const btn of buttons) {
    btn.disabled = true;
  }
}

function appendCheckBubble(text) {
  disableActiveCheckCards();
  dom.chatEmpty.hidden = true;
  const card = document.createElement("div");
  card.className = "chat-msg chat-msg--check";

  const roleEl = document.createElement("span");
  roleEl.className = "chat-msg-role";
  roleEl.textContent = "Kiểm tra mức hiểu";

  const bodyEl = document.createElement("div");
  bodyEl.textContent = text;

  const actions = document.createElement("div");
  actions.className = "check-actions";

  const btnYes = document.createElement("button");
  btnYes.type = "button";
  btnYes.className = "btn btn--primary btn--sm";
  btnYes.textContent = "Em hiểu rồi";

  const btnNo = document.createElement("button");
  btnNo.type = "button";
  btnNo.className = "btn btn--secondary btn--sm";
  btnNo.textContent = "Em chưa hiểu";

  const choose = (understood) => {
    if (!appState.sessionClient?.isConnected()) return;
    speech.stopAll();
    btnYes.disabled = true;
    btnNo.disabled = true;

    const note = document.createElement("div");
    note.className = "check-choice-note";
    note.textContent = understood ? "Đã chọn: Em hiểu rồi" : "Đã chọn: Em chưa hiểu";
    card.appendChild(note);

    appState.sessionClient.sendUnderstood(understood);
  };

  btnYes.addEventListener("click", () => choose(true));
  btnNo.addEventListener("click", () => choose(false));

  actions.append(btnYes, btnNo);
  card.append(roleEl, bodyEl, actions);

  dom.chatMessages.appendChild(card);
  dom.chatMessages.scrollTop = dom.chatMessages.scrollHeight;
}

function submitQuestionText(rawText) {
  const text = String(rawText || "").trim();
  if (!text) return;
  if (!appState.sessionClient?.isConnected()) {
    showToast({
      title: "Chưa kết nối phiên học",
      message: "Không thể gửi câu hỏi vì kết nối đã bị ngắt.",
      variant: "error",
    });
    return;
  }

  // Stop TTS immediately when student asks a question
  speech.stopAll();
  clearResumeFallbackTimer();

  appendChatBubble("student", "Em", text);
  appState.sessionClient.sendQuestion(text);
}

// ---- Event wiring ----

function setupVoiceHoldButton() {
  if (!voiceInput.isSupported()) {
    dom.btnRaiseHand.hidden = true;
    return;
  }

  dom.btnRaiseHand.hidden = false;

  const beginHold = (event) => {
    if (dom.btnRaiseHand.disabled) return;
    event.preventDefault();
    // Immediately stop TTS as soon as student starts asking
    speech.stopAll();
    clearResumeFallbackTimer();
    dom.sttStatus.hidden = true;
    voiceInput.start();
  };

  const endHold = () => {
    if (voiceInput.isListening()) {
      voiceInput.stop();
    }
  };

  dom.btnRaiseHand.addEventListener("pointerdown", (event) => {
    try {
      dom.btnRaiseHand.setPointerCapture(event.pointerId);
    } catch {
      // Ignore if synthetic event
    }
    beginHold(event);
  });
  dom.btnRaiseHand.addEventListener("pointerup", endHold);
  dom.btnRaiseHand.addEventListener("pointercancel", endHold);

  // Keyboard accessibility: hold Space or Enter to speak
  dom.btnRaiseHand.addEventListener("keydown", (event) => {
    if ((event.key === " " || event.key === "Enter") && !event.repeat) {
      beginHold(event);
    }
  });
  dom.btnRaiseHand.addEventListener("keyup", (event) => {
    if (event.key === " " || event.key === "Enter") {
      endHold();
    }
  });
}

function bindEvents() {
  dom.btnRetryHealth.addEventListener("click", () => {
    refreshHealthAndLessons();
  });

  dom.lessonForm.addEventListener("submit", handleCreateLessonSubmit);

  dom.btnRefreshLessons.addEventListener("click", () => {
    refreshHealthAndLessons();
  });

  dom.btnEnterClass.addEventListener("click", () => {
    enterSelectedLesson();
  });

  dom.btnBackSetup.addEventListener("click", () => {
    leaveClassroomToSetup();
  });

  dom.btnToggleTts.addEventListener("click", () => {
    speech.setTtsEnabled(!speech.isTtsEnabled());
    updateTtsButtonUi();
  });

  dom.btnStartLecture.addEventListener("click", () => {
    if (!appState.sessionClient?.isConnected()) return;
    dom.wsStatusNote.textContent = "Đang bắt đầu bài giảng...";
    appState.sessionClient.start();
  });

  dom.btnPauseLecture.addEventListener("click", () => {
    if (!appState.sessionClient?.isConnected()) return;
    speech.stopAll();
    clearResumeFallbackTimer();
    appState.sessionClient.pause();
  });

  dom.btnResumeLecture.addEventListener("click", () => {
    if (!appState.sessionClient?.isConnected()) return;
    appState.sessionClient.resume();
  });

  dom.btnToggleCamera.addEventListener("click", async () => {
    if (attentionTracker.isActive()) {
      appState.cameraUserDisabled = true;
      attentionTracker.stop();
      dom.cameraNotice.hidden = true;
    } else {
      appState.cameraUserDisabled = false;
      dom.cameraNotice.hidden = true;
      await attentionTracker.start();
    }
  });

  dom.questionForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = dom.inputQuestion.value.trim();
    if (!text) return;
    dom.inputQuestion.value = "";
    dom.sttStatus.hidden = true;
    submitQuestionText(text);
  });

  setupVoiceHoldButton();

  window.addEventListener("beforeunload", () => {
    speech.stopAll();
    attentionTracker.stop();
    appState.sessionClient?.close();
  });
}

// ---- Bootstrap ----

bindEvents();
updateTtsButtonUi();
refreshHealthAndLessons();
