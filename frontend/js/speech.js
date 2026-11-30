/**
 * Web Speech API wrapper:
 * - TTS (speechSynthesis) with vi-VN voice preference, sentence chunking,
 *   queueing for answer -> check, reminder interruption recovery, and
 *   text-length timer fallback when TTS is muted or unsupported.
 * - STT (SpeechRecognition / webkitSpeechRecognition) in vi-VN for hold-to-speak.
 */

const MIN_READING_MS = 3500;
const MAX_READING_MS = 18000;
const MS_PER_CHAR = 65;

/**
 * Estimate comfortable Vietnamese reading duration (ms) when TTS is disabled.
 * @param {string} text
 * @returns {number}
 */
export function estimateReadingMs(text) {
  const clean = String(text || "").trim();
  if (!clean) return MIN_READING_MS;
  return Math.max(MIN_READING_MS, Math.min(MAX_READING_MS, clean.length * MS_PER_CHAR));
}

/**
 * Split long text into natural sentences to avoid Chrome speechSynthesis ~15s stalls.
 * @param {string} text
 * @returns {string[]}
 */
function splitIntoSentences(text) {
  const clean = String(text || "").trim();
  if (!clean) return [];
  const parts = clean
    .split(/(?<=[.!?\n;])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [clean];
}

/**
 * Pick the best available Vietnamese voice.
 * @returns {SpeechSynthesisVoice | null}
 */
function pickVietnameseVoice() {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    return null;
  }
  const voices = window.speechSynthesis.getVoices();
  if (!Array.isArray(voices) || voices.length === 0) {
    return null;
  }
  const exactViVn = voices.find(
    (v) => v.lang && v.lang.toLowerCase() === "vi-vn"
  );
  if (exactViVn) return exactViVn;

  const anyVi = voices.find(
    (v) => v.lang && v.lang.toLowerCase().startsWith("vi")
  );
  return anyVi || null;
}

export class SpeechController {
  /**
   * @param {{
   *   ttsEnabled?: boolean,
   *   onSpeakingChange?: (speaking: boolean) => void
   * }} [options]
   */
  constructor(options = {}) {
    this.ttsSupported =
      typeof window !== "undefined" &&
      "speechSynthesis" in window &&
      typeof window.SpeechSynthesisUtterance === "function";

    this.ttsEnabled =
      options.ttsEnabled !== undefined ? Boolean(options.ttsEnabled) : true;
    this.onSpeakingChange = options.onSpeakingChange;

    this.selectedVoice = null;
    this.queue = [];
    this.activeItem = null;
    this.activeFallbackTimer = null;
    this.generation = 0;

    // Track current unfinished lecture chunk so reminder or TTS toggle won't stall it
    this.pendingLectureItem = null;

    if (this.ttsSupported) {
      this._refreshVoice();
      window.speechSynthesis.addEventListener?.("voiceschanged", () => {
        this._refreshVoice();
      });
    }
  }

  _refreshVoice() {
    this.selectedVoice = pickVietnameseVoice();
  }

  /**
   * @returns {boolean}
   */
  isTtsEnabled() {
    return this.ttsEnabled;
  }

  /**
   * Toggle TTS on/off. If a lecture chunk is currently in progress, seamlessly switch
   * between speechSynthesis and the estimated reading timer so chunk_done still fires.
   * @param {boolean} enabled
   */
  setTtsEnabled(enabled) {
    const next = Boolean(enabled);
    if (this.ttsEnabled === next) return;
    this.ttsEnabled = next;

    const currentLecture = this.pendingLectureItem;
    if (currentLecture) {
      const { text, onDone } = currentLecture;
      this.stopAll();
      this.speakLectureChunk(text, onDone);
    } else if (!next) {
      this.stopAll();
    }
  }

  /**
   * Immediately cancel all TTS playback, queued utterances, and reading timers.
   * Does NOT invoke pending onDone callbacks.
   */
  stopAll() {
    this.generation += 1;
    this.queue = [];
    this.activeItem = null;
    this.pendingLectureItem = null;
    this._clearFallbackTimer();

    if (this.ttsSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore browser cancel quirk
      }
    }
    this.onSpeakingChange?.(false);
  }

  /**
   * Speak a lecture chunk (interrupts previous speech) and call onDone when finished.
   * If TTS is muted or unsupported, calls onDone after estimated reading duration.
   * @param {string} text
   * @param {() => void} onDone
   */
  speakLectureChunk(text, onDone) {
    this.stopAll();
    const item = {
      kind: "lecture_chunk",
      text: String(text || ""),
      onDone,
    };
    this.pendingLectureItem = item;
    this.queue.push(item);
    this._processNext();
  }

  /**
   * Speak a teacher answer (interrupts any ongoing lecture speech).
   * @param {string} text
   */
  speakAnswer(text) {
    this.stopAll();
    if (!this.ttsEnabled || !this.ttsSupported) return;
    this.queue.push({
      kind: "answer",
      text: String(text || ""),
      onDone: null,
    });
    this._processNext();
  }

  /**
   * Speak an understanding-check prompt. Queues after an active answer instead of
   * cutting it off.
   * @param {string} text
   */
  speakCheck(text) {
    if (!this.ttsEnabled || !this.ttsSupported) return;
    const item = {
      kind: "check",
      text: String(text || ""),
      onDone: null,
    };
    if (this.activeItem && this.activeItem.kind === "answer") {
      this.queue.push(item);
      return;
    }
    this.stopAll();
    this.queue.push(item);
    this._processNext();
  }

  /**
   * Speak an attention reminder. If a lecture chunk is currently in progress,
   * resumes/finishes that lecture chunk afterward so the lesson never stalls.
   * @param {string} text
   */
  speakReminder(text) {
    if (!this.ttsEnabled || !this.ttsSupported) return;

    const interruptedLecture = this.pendingLectureItem;
    this.generation += 1;
    this.queue = [];
    this.activeItem = null;
    this._clearFallbackTimer();

    if (this.ttsSupported) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore
      }
    }

    this.queue.push({
      kind: "reminder",
      text: String(text || ""),
      onDone: null,
    });

    if (interruptedLecture) {
      this.pendingLectureItem = interruptedLecture;
      this.queue.push(interruptedLecture);
    }

    this._processNext();
  }

  /**
   * Speak the final lecture_end closing remark.
   * @param {string} text
   */
  speakNotice(text) {
    this.stopAll();
    if (!this.ttsEnabled || !this.ttsSupported) return;
    this.queue.push({
      kind: "notice",
      text: String(text || ""),
      onDone: null,
    });
    this._processNext();
  }

  _clearFallbackTimer() {
    if (this.activeFallbackTimer !== null) {
      window.clearTimeout(this.activeFallbackTimer);
      this.activeFallbackTimer = null;
    }
  }

  _processNext() {
    if (this.activeItem || this.queue.length === 0) {
      if (!this.activeItem) {
        this.onSpeakingChange?.(false);
      }
      return;
    }

    const item = this.queue.shift();
    this.activeItem = item;
    const gen = this.generation;

    const finishItem = () => {
      if (gen !== this.generation) return;
      this.activeItem = null;
      this._clearFallbackTimer();
      if (item.kind === "lecture_chunk" && this.pendingLectureItem === item) {
        this.pendingLectureItem = null;
      }
      if (this.queue.length === 0) {
        this.onSpeakingChange?.(false);
      }
      try {
        item.onDone?.();
      } finally {
        if (gen === this.generation) {
          this._processNext();
        }
      }
    };

    // If TTS is off or unavailable: use estimated reading duration for lecture_chunk, skip others
    if (!this.ttsEnabled || !this.ttsSupported) {
      this.onSpeakingChange?.(false);
      if (item.kind === "lecture_chunk") {
        const delayMs = estimateReadingMs(item.text);
        this.activeFallbackTimer = window.setTimeout(finishItem, delayMs);
      } else {
        finishItem();
      }
      return;
    }

    const sentences = splitIntoSentences(item.text);
    if (sentences.length === 0) {
      finishItem();
      return;
    }

    this.onSpeakingChange?.(true);
    this._speakSentenceSequence(sentences, 0, gen, item, finishItem);
  }

  /**
   * Speak sentence array sequentially; fallback to timer on synthesis failure for lecture chunks.
   * @param {string[]} sentences
   * @param {number} idx
   * @param {number} gen
   * @param {{ kind: string, text: string }} item
   * @param {() => void} onComplete
   */
  _speakSentenceSequence(sentences, idx, gen, item, onComplete) {
    if (gen !== this.generation) return;
    if (idx >= sentences.length) {
      onComplete();
      return;
    }

    const utterance = new window.SpeechSynthesisUtterance(sentences[idx]);
    utterance.lang = "vi-VN";
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    if (!this.selectedVoice) {
      this._refreshVoice();
    }
    if (this.selectedVoice) {
      utterance.voice = this.selectedVoice;
    }

    let settled = false;
    const nextSentence = () => {
      if (settled || gen !== this.generation) return;
      settled = true;
      this._speakSentenceSequence(sentences, idx + 1, gen, item, onComplete);
    };

    utterance.onend = () => {
      nextSentence();
    };

    utterance.onerror = (event) => {
      if (settled || gen !== this.generation) return;
      const errCode = event?.error || "";
      if (errCode === "canceled" || errCode === "interrupted") {
        settled = true;
        return;
      }
      // Autoplay blocked or TTS engine failed -> fall back to reading timer for lecture chunks
      settled = true;
      this.onSpeakingChange?.(false);
      if (item.kind === "lecture_chunk") {
        const remainingText = sentences.slice(idx).join(" ");
        this.activeFallbackTimer = window.setTimeout(
          onComplete,
          estimateReadingMs(remainingText)
        );
      } else {
        onComplete();
      }
    };

    try {
      window.speechSynthesis.speak(utterance);
    } catch {
      if (gen !== this.generation) return;
      this.onSpeakingChange?.(false);
      if (item.kind === "lecture_chunk") {
        this.activeFallbackTimer = window.setTimeout(
          onComplete,
          estimateReadingMs(item.text)
        );
      } else {
        onComplete();
      }
    }
  }
}

/**
 * Check whether browser Web Speech Recognition (STT) is supported.
 * @returns {boolean}
 */
export function isSttSupported() {
  if (typeof window === "undefined") return false;
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

/**
 * Map SpeechRecognition error codes to friendly Vietnamese messages.
 * @param {string} errorCode
 * @returns {string}
 */
function describeSttError(errorCode) {
  switch (errorCode) {
    case "not-allowed":
    case "service-not-allowed":
      return "Bạn chưa cấp quyền micro. Em có thể gõ câu hỏi vào ô chat.";
    case "audio-capture":
      return "Không tìm thấy micro trên thiết bị. Em hãy gõ câu hỏi vào ô chat.";
    case "no-speech":
      return "Chưa nghe thấy giọng nói. Hãy giữ nút và nói gần micro hơn.";
    case "network":
      return "Không thể nhận diện giọng nói do lỗi mạng. Em có thể dùng ô chat.";
    case "aborted":
      return "";
    default:
      return "Không thể nhận diện giọng nói lúc này. Em hãy gõ câu hỏi vào ô chat.";
  }
}

export class VoiceQuestionInput {
  /**
   * @param {{
   *   onStart?: () => void,
   *   onInterim?: (transcript: string) => void,
   *   onResult?: (finalTranscript: string) => void,
   *   onEnd?: () => void,
   *   onError?: (message: string) => void
   * }} [handlers]
   */
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.SpeechRecognitionCtor =
      typeof window !== "undefined"
        ? window.SpeechRecognition || window.webkitSpeechRecognition || null
        : null;

    this.recognition = null;
    this.listening = false;
    this.finalTranscript = "";
    this.interimTranscript = "";
    this.hadError = false;
  }

  /**
   * @returns {boolean}
   */
  isSupported() {
    return Boolean(this.SpeechRecognitionCtor);
  }

  /**
   * @returns {boolean}
   */
  isListening() {
    return this.listening;
  }

  /**
   * Start listening (called on hold press).
   * @returns {boolean}
   */
  start() {
    if (!this.SpeechRecognitionCtor || this.listening) {
      return false;
    }

    const recognition = new this.SpeechRecognitionCtor();
    recognition.lang = "vi-VN";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    this.recognition = recognition;
    this.listening = true;
    this.finalTranscript = "";
    this.interimTranscript = "";
    this.hadError = false;

    recognition.onstart = () => {
      if (this.recognition !== recognition) return;
      this.handlers.onStart?.();
    };

    recognition.onresult = (event) => {
      if (this.recognition !== recognition) return;
      let finalChunk = "";
      let interimChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        const text = res[0]?.transcript || "";
        if (res.isFinal) {
          finalChunk += text;
        } else {
          interimChunk += text;
        }
      }
      if (finalChunk) {
        this.finalTranscript = `${this.finalTranscript} ${finalChunk}`.trim();
      }
      this.interimTranscript = interimChunk.trim();
      const combined = `${this.finalTranscript} ${this.interimTranscript}`.trim();
      this.handlers.onInterim?.(combined);
    };

    recognition.onerror = (event) => {
      if (this.recognition !== recognition) return;
      const msg = describeSttError(event?.error || "");
      if (msg) {
        this.hadError = true;
        this.handlers.onError?.(msg);
      }
    };

    recognition.onend = () => {
      if (this.recognition !== recognition) return;
      this.listening = false;
      this.recognition = null;
      const transcript = `${this.finalTranscript} ${this.interimTranscript}`.trim();
      if (transcript && !this.hadError) {
        this.handlers.onResult?.(transcript);
      }
      this.handlers.onEnd?.();
    };

    try {
      recognition.start();
      return true;
    } catch {
      this.listening = false;
      this.recognition = null;
      this.handlers.onError?.("Không thể khởi động micro. Em hãy gõ câu hỏi vào ô chat.");
      return false;
    }
  }

  /**
   * Stop listening and finalize the transcript (called on hold release).
   */
  stop() {
    if (!this.recognition || !this.listening) return;
    try {
      this.recognition.stop();
    } catch {
      this.abort();
    }
  }

  /**
   * Abort listening without emitting a result.
   */
  abort() {
    if (!this.recognition) return;
    const rec = this.recognition;
    this.recognition = null;
    this.listening = false;
    try {
      rec.abort();
    } catch {
      // Ignore
    }
    this.handlers.onEnd?.();
  }
}
