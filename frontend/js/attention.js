/**
 * Camera + MediaPipe FaceLandmarker attention tracker.
 * Runs entirely in the browser; video frames never leave the device.
 */

const MEDIAPIPE_VISION_ESM =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const MEDIAPIPE_WASM_ROOT =
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const FACE_LANDMARKER_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

// Thresholds matching docs/tasks/T2-frontend-antigravity.md
const YAW_THRESHOLD_DEG = 25;
const PITCH_THRESHOLD_DEG = 20;
const BLINK_THRESHOLD = 0.6;
const PROLONGED_BLINK_MS = 1500;
const DETECT_INTERVAL_MS = 200; // ~5 fps on CPU to keep battery & CPU light
const REPORT_INTERVAL_MS = 1000; // Send attention sample every ~1 second

let sharedLandmarkerPromise = null;

/**
 * Lazily load MediaPipe Tasks Vision & initialize FaceLandmarker once per page session.
 */
async function getFaceLandmarker() {
  if (!sharedLandmarkerPromise) {
    sharedLandmarkerPromise = (async () => {
      const visionModule = await import(MEDIAPIPE_VISION_ESM);
      const { FilesetResolver, FaceLandmarker } = visionModule;
      const filesetResolver = await FilesetResolver.forVisionTasks(
        MEDIAPIPE_WASM_ROOT
      );
      return FaceLandmarker.createFromOptions(filesetResolver, {
        baseOptions: {
          modelAssetPath: FACE_LANDMARKER_MODEL,
          delegate: "CPU",
        },
        runningMode: "VIDEO",
        numFaces: 1,
        outputFaceBlendshapes: true,
        outputFacialTransformationMatrixes: true,
      });
    })().catch((err) => {
      sharedLandmarkerPromise = null;
      throw err;
    });
  }
  return sharedLandmarkerPromise;
}

/**
 * Extract yaw & pitch (in degrees) from MediaPipe 4x4 facial transformation matrix.
 * @param {{ data: Float32Array | number[] } | undefined} matrix
 * @returns {{ yaw: number, pitch: number } | null}
 */
function poseFromMatrix(matrix) {
  const d = matrix?.data;
  if (!d || d.length < 16) {
    return null;
  }

  // Detect column-major vs row-major using translation Z component
  const isColMajor = Math.abs(d[14]) >= Math.abs(d[11]);
  const fx = isColMajor ? d[8] : d[2];
  const fy = isColMajor ? d[9] : d[6];
  const fz = d[10];

  const radToDeg = 180 / Math.PI;
  const yaw = Math.atan2(fx, fz) * radToDeg;
  const pitch = Math.atan2(-fy, Math.hypot(fx, fz)) * radToDeg;

  if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) {
    return null;
  }
  return { yaw, pitch };
}

/**
 * Fallback pose estimate from 2D face landmarks when transformation matrix is absent.
 * @param {Array<{ x: number, y: number }>} landmarks
 * @returns {{ yaw: number, pitch: number }}
 */
function poseFromLandmarks(landmarks) {
  const nose = landmarks[1];
  const leftEye = landmarks[33];
  const rightEye = landmarks[263];
  const forehead = landmarks[10];
  const chin = landmarks[152];

  if (!nose || !leftEye || !rightEye || !forehead || !chin) {
    return { yaw: 0, pitch: 0 };
  }

  const midEyeX = (leftEye.x + rightEye.x) / 2;
  const eyeSpan = Math.max(0.01, Math.hypot(rightEye.x - leftEye.x, rightEye.y - leftEye.y));
  const yawRatio = Math.max(-1, Math.min(1, ((nose.x - midEyeX) / eyeSpan) / 0.55));
  const yaw = (Math.asin(yawRatio) * 180) / Math.PI;

  const faceMidY = (forehead.y + chin.y) / 2;
  const faceHeight = Math.max(0.01, Math.abs(chin.y - forehead.y));
  const pitchRatio = Math.max(-1, Math.min(1, ((nose.y - faceMidY) / faceHeight) / 0.45));
  const pitch = (Math.asin(pitchRatio) * 180) / Math.PI;

  return { yaw, pitch };
}

/**
 * Read eyeBlinkLeft & eyeBlinkRight scores from FaceLandmarker blendshapes.
 * @param {object | undefined} blendshapeResult
 * @returns {{ left: number, right: number }}
 */
function extractBlinkScores(blendshapeResult) {
  const categories = blendshapeResult?.categories;
  if (!Array.isArray(categories)) {
    return { left: 0, right: 0 };
  }
  let left = 0;
  let right = 0;
  for (const cat of categories) {
    if (cat.categoryName === "eyeBlinkLeft") {
      left = cat.score;
    } else if (cat.categoryName === "eyeBlinkRight") {
      right = cat.score;
    }
  }
  return { left, right };
}

/**
 * Map browser MediaDevices / MediaPipe errors to friendly Vietnamese guidance.
 * @param {any} err
 * @returns {string}
 */
function describeCameraError(err) {
  const name = err?.name || "";
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Bạn đã từ chối quyền camera. Đã tắt theo dõi tập trung — lớp học vẫn hoạt động bình thường.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "Không tìm thấy camera trên thiết bị. Đã tắt theo dõi tập trung — lớp học vẫn hoạt động bình thường.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Camera đang được ứng dụng khác sử dụng. Đã tắt theo dõi tập trung — lớp học vẫn tiếp tục bình thường.";
  }
  if (name === "OverconstrainedError") {
    return "Không tương thích cấu hình camera. Đã tắt theo dõi tập trung — lớp học vẫn tiếp tục bình thường.";
  }
  return "Không thể khởi động theo dõi tập trung qua camera (có thể do thiếu kết nối tải mô hình hoặc thiết bị không hỗ trợ). Lớp học vẫn hoạt động bình thường.";
}

export class AttentionTracker {
  /**
   * @param {{
   *   videoElement: HTMLVideoElement,
   *   onSample?: (sample: { state: "focused"|"distracted"|"absent", score: number, yaw: number, pitch: number, eyesClosed: boolean }) => void,
   *   onUiUpdate?: (sample: { state: "focused"|"distracted"|"absent", score: number }) => void,
   *   onStatusChange?: (status: "idle"|"loading"|"active"|"disabled", message?: string) => void,
   *   onError?: (message: string) => void
   * }} options
   */
  constructor(options) {
    this.videoElement = options.videoElement;
    this.onSample = options.onSample;
    this.onUiUpdate = options.onUiUpdate;
    this.onStatusChange = options.onStatusChange;
    this.onError = options.onError;

    this.stream = null;
    this.landmarker = null;
    this.running = false;
    this.startGeneration = 0;

    this.detectTimer = null;
    this.reportTimer = null;
    this.lastVideoTimestampMs = -1;
    this.eyesClosedSinceMs = null;

    this.latestSample = {
      state: "focused",
      score: 1,
      yaw: 0,
      pitch: 0,
      eyesClosed: false,
    };
    this.hasFirstResult = false;
  }

  /**
   * @returns {boolean}
   */
  isActive() {
    return this.running;
  }

  /**
   * Request camera permission, load MediaPipe FaceLandmarker, and start tracking.
   * Resolves to true if active, false if disabled/failed gracefully.
   * @returns {Promise<boolean>}
   */
  async start() {
    if (this.running) {
      return true;
    }

    const gen = ++this.startGeneration;
    this.onStatusChange?.("loading", "Đang xin quyền camera và tải mô hình nhận diện...");

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      const msg =
        "Trình duyệt không hỗ trợ truy cập camera. Đã tắt theo dõi tập trung — lớp học vẫn hoạt động bình thường.";
      this.onStatusChange?.("disabled", msg);
      this.onError?.(msg);
      return false;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "user",
          width: { ideal: 480 },
          height: { ideal: 300 },
        },
        audio: false,
      });
    } catch (err) {
      if (gen !== this.startGeneration) return false;
      const msg = describeCameraError(err);
      this.onStatusChange?.("disabled", msg);
      this.onError?.(msg);
      return false;
    }

    // If stopped while waiting for permission prompt
    if (gen !== this.startGeneration) {
      this._stopStream(stream);
      return false;
    }

    this.stream = stream;
    this.videoElement.srcObject = stream;

    try {
      await this.videoElement.play();
    } catch {
      // Autoplay might settle after metadata; continue carefully
    }

    try {
      this.landmarker = await getFaceLandmarker();
    } catch (err) {
      if (gen !== this.startGeneration) {
        this._stopStream(stream);
        return false;
      }
      this._stopStream(stream);
      this.stream = null;
      this.videoElement.srcObject = null;
      const msg = describeCameraError(err);
      this.onStatusChange?.("disabled", msg);
      this.onError?.(msg);
      return false;
    }

    if (gen !== this.startGeneration) {
      this._stopStream(stream);
      this.stream = null;
      this.videoElement.srcObject = null;
      return false;
    }

    this.running = true;
    this.hasFirstResult = false;
    this.eyesClosedSinceMs = null;
    this.lastVideoTimestampMs = -1;
    this.onStatusChange?.("active");

    this.detectTimer = window.setInterval(() => {
      this._detectFrame();
    }, DETECT_INTERVAL_MS);

    this.reportTimer = window.setInterval(() => {
      if (!this.running || !this.hasFirstResult) return;
      this.onSample?.({ ...this.latestSample });
    }, REPORT_INTERVAL_MS);

    return true;
  }

  /**
   * Stop tracking and release camera tracks immediately.
   */
  stop() {
    this.startGeneration += 1;
    this.running = false;
    this.hasFirstResult = false;
    this.eyesClosedSinceMs = null;

    if (this.detectTimer !== null) {
      window.clearInterval(this.detectTimer);
      this.detectTimer = null;
    }
    if (this.reportTimer !== null) {
      window.clearInterval(this.reportTimer);
      this.reportTimer = null;
    }

    if (this.stream) {
      this._stopStream(this.stream);
      this.stream = null;
    }

    if (this.videoElement) {
      this.videoElement.pause();
      this.videoElement.srcObject = null;
    }

    this.onStatusChange?.("idle");
  }

  /**
   * @param {MediaStream} stream
   */
  _stopStream(stream) {
    try {
      for (const track of stream.getTracks()) {
        track.stop();
      }
    } catch {
      // Ignore cleanup errors
    }
  }

  /**
   * Run FaceLandmarker on the current video frame and update latestSample.
   */
  _detectFrame() {
    if (!this.running || !this.landmarker || !this.videoElement) {
      return;
    }
    if (
      this.videoElement.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      this.videoElement.videoWidth === 0 ||
      this.videoElement.videoHeight === 0
    ) {
      return;
    }

    const nowMs = Math.floor(performance.now());
    const timestampMs =
      nowMs <= this.lastVideoTimestampMs ? this.lastVideoTimestampMs + 1 : nowMs;
    this.lastVideoTimestampMs = timestampMs;

    let result;
    try {
      result = this.landmarker.detectForVideo(this.videoElement, timestampMs);
    } catch {
      return;
    }

    const hasFace =
      Array.isArray(result?.faceLandmarks) && result.faceLandmarks.length > 0;

    if (!hasFace) {
      this.eyesClosedSinceMs = null;
      this.latestSample = {
        state: "absent",
        score: 0,
        yaw: 0,
        pitch: 0,
        eyesClosed: false,
      };
      this.hasFirstResult = true;
      this.onUiUpdate?.({
        state: this.latestSample.state,
        score: this.latestSample.score,
      });
      return;
    }

    const matrixPose = poseFromMatrix(result.facialTransformationMatrixes?.[0]);
    const pose = matrixPose || poseFromLandmarks(result.faceLandmarks[0]);

    const blink = extractBlinkScores(result.faceBlendshapes?.[0]);
    const bothEyesShut =
      blink.left > BLINK_THRESHOLD && blink.right > BLINK_THRESHOLD;

    if (bothEyesShut) {
      if (this.eyesClosedSinceMs === null) {
        this.eyesClosedSinceMs = timestampMs;
      }
    } else {
      this.eyesClosedSinceMs = null;
    }

    const prolongedEyesClosed =
      this.eyesClosedSinceMs !== null &&
      timestampMs - this.eyesClosedSinceMs >= PROLONGED_BLINK_MS;

    const absYaw = Math.abs(pose.yaw);
    const absPitch = Math.abs(pose.pitch);
    const headTurnedAway =
      absYaw > YAW_THRESHOLD_DEG || absPitch > PITCH_THRESHOLD_DEG;

    let state = "focused";
    let score = 1;

    if (headTurnedAway || prolongedEyesClosed) {
      state = "distracted";
      if (prolongedEyesClosed) {
        score = 0.2;
      } else {
        const yawExcess = Math.max(0, (absYaw - YAW_THRESHOLD_DEG) / 35);
        const pitchExcess = Math.max(0, (absPitch - PITCH_THRESHOLD_DEG) / 30);
        const severity = Math.min(1, Math.max(yawExcess, pitchExcess));
        score = Math.max(0.1, 0.45 - severity * 0.35);
      }
    } else {
      state = "focused";
      const ratio = Math.min(
        1,
        Math.max(absYaw / YAW_THRESHOLD_DEG, absPitch / PITCH_THRESHOLD_DEG)
      );
      score = Math.max(0.65, 1 - ratio * 0.35);
    }

    this.latestSample = {
      state,
      score: Math.round(score * 1000) / 1000,
      yaw: Math.round(pose.yaw),
      pitch: Math.round(pose.pitch),
      eyesClosed: prolongedEyesClosed,
    };
    this.hasFirstResult = true;
    this.onUiUpdate?.({
      state: this.latestSample.state,
      score: this.latestSample.score,
    });
  }
}
