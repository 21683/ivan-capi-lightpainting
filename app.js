/* =========================================================
   IVAN CAPI LIGHTPAINTING
   Captura temporal de muestras luminosas RGB
========================================================= */

"use strict";

const video = document.getElementById("camera");
const canvas = document.getElementById("lightCanvas");
const ctx = canvas.getContext("2d", { willReadFrequently: true });

const cameraButton = document.getElementById("cameraButton");
const oldRecordButton = document.getElementById("recordButton");
const stopButton = document.getElementById("stopButton");
const galleryButton = document.getElementById("galleryButton");
const settingsButton = document.getElementById("settingsButton");
const closeSettings = document.getElementById("closeSettings");

const settingsPanel = document.getElementById("settingsPanel");
const recordingStatus = document.getElementById("recordingStatus");
const message = document.getElementById("message");

const zoomControl = document.getElementById("zoom");
const sensitivityControl = document.getElementById("sensitivity");
const trailMode = document.getElementById("trailMode");
const timerControl = document.getElementById("timer");
const galleryInput = document.getElementById("galleryInput");

let cameraStream = null;
let recorder = null;
let recordedChunks = [];
let recordingCanvasStream = null;

let isRecording = false;
let isStarting = false;
let animationId = null;
let firstFrame = null;
let zoomCapability = null;
let lastAnalysisTime = 0;

let pendingVideoBlob = null;
let pendingPhotoBlob = null;

const trailCanvas = document.createElement("canvas");
const trailCtx = trailCanvas.getContext("2d");

const recordingCanvas = document.createElement("canvas");
const recordingCtx = recordingCanvas.getContext("2d");

const workCanvas = document.createElement("canvas");
const workCtx = workCanvas.getContext("2d", {
  willReadFrequently: true
});

const previousCanvas = document.createElement("canvas");
const previousCtx = previousCanvas.getContext("2d", {
  willReadFrequently: true
});

const sampleCanvas = document.createElement("canvas");
const sampleCtx = sampleCanvas.getContext("2d", {
  willReadFrequently: true
});

const ANALYSIS_WIDTH = 360;
let ANALYSIS_HEIGHT = 270;

let traceSpeed = 75;

const MIN_ANALYSIS_INTERVAL = 30;
const MAX_ANALYSIS_INTERVAL = 55;

function showMessage(message) {
  const statusElement =
    document.getElementById("status") ||
    document.getElementById("cameraStatus") ||
    document.querySelector("[data-status]");

  if (statusElement) {
    statusElement.textContent = message;
  }
}

function setMainButton(text, enabled = true) {
  const button =
    document.getElementById("mainButton") ||
    document.getElementById("startButton") ||
    document.querySelector("[data-main-button]");

  if (!button) return;

  button.textContent = text;
  button.disabled = !enabled;
}

function getAnalysisInterval() {
  const speed = Number(traceSpeed.value) || 50;

  return Math.max(
    MIN_ANALYSIS_INTERVAL,
    Math.min(MAX_ANALYSIS_INTERVAL, speed)
  );
}

function createTraceSpeedControl() {
  if (!traceSpeed) return;

  traceSpeed.addEventListener("input", () => {
    const value = Number(traceSpeed.value) || 50;

    const output =
      document.getElementById("traceSpeedValue") ||
      document.querySelector("[data-trace-speed-value]");

    if (output) {
      output.textContent = `${value}`;
    }
  });
}

function createClearButton() {
  const button =
    document.getElementById("clearButton") ||
    document.getElementById("clearTrails");

  if (!button) return;

  button.addEventListener("click", () => {
    clearTrails();
    showMessage("Trazas luminosas borradas");
  });
}

function addSliderReadout(slider, output) {
  if (!slider || !output) return;

  const update = () => {
    output.textContent = slider.value;
  };

  slider.addEventListener("input", update);
  update();
}

function installSaveStyles() {
  if (document.getElementById("lightSaveStyles")) return;

  const style = document.createElement("style");
  style.id = "lightSaveStyles";

  style.textContent = `
    .light-save-overlay {
      position: fixed;
      inset: 0;
      z-index: 9999;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background: rgba(0, 0, 0, 0.82);
    }

    .light-save-dialog {
      width: 100%;
      max-width: 380px;
      padding: 24px;
      border-radius: 16px;
      background: #202020;
      color: white;
      text-align: center;
      font-family: sans-serif;
    }

    .light-save-dialog h2 {
      margin-top: 0;
    }

    .light-save-dialog button {
      width: 100%;
      margin-top: 12px;
      padding: 13px;
      border: 0;
      border-radius: 9px;
      font-size: 16px;
      cursor: pointer;
    }

    .light-save-dialog .primary {
      background: #f2f2f2;
      color: #111;
    }

    .light-save-dialog .secondary {
      background: #444;
      color: white;
    }
  `;

  document.head.appendChild(style);
}

function createSaveDialog() {
  installSaveStyles();

  const overlay = document.createElement("div");
  overlay.className = "light-save-overlay";

  const dialog = document.createElement("div");
  dialog.className = "light-save-dialog";

  const title = document.createElement("h2");
  title.textContent = "Fotografía preparada";

  const message = document.createElement("p");
  message.textContent = "¿Qué quieres hacer con la imagen?";

  const downloadButton = document.createElement("button");
  downloadButton.className = "primary";
  downloadButton.textContent = "Guardar fotografía";

  const closeButton = document.createElement("button");
  closeButton.className = "secondary";
  closeButton.textContent = "Cerrar";

  dialog.appendChild(title);
  dialog.appendChild(message);
  dialog.appendChild(downloadButton);
  dialog.appendChild(closeButton);
  overlay.appendChild(dialog);

  closeButton.addEventListener("click", () => {
    overlay.remove();
  });

  downloadButton.addEventListener("click", () => {
    if (finalPhotoCanvas) {
      const link = document.createElement("a");
      link.download = `lightpainting-${Date.now()}.png`;
      link.href = finalPhotoCanvas.toDataURL("image/png");
      link.click();
    }

    overlay.remove();
  });

  document.body.appendChild(overlay);
}

function updateAnalysisSize() {
  const width = video.videoWidth || 640;
  const height = video.videoHeight || 480;

  ANALYSIS_HEIGHT = Math.max(
    1,
    Math.round(ANALYSIS_WIDTH * height / width)
  );

  for (const target of [
    workCanvas,
    previousCanvas,
    sampleCanvas
  ]) {
    target.width = ANALYSIS_WIDTH;
    target.height = ANALYSIS_HEIGHT;
  }

  trailCanvas.width = canvas.width;
  trailCanvas.height = canvas.height;

  recordingCanvas.width = canvas.width;
  recordingCanvas.height = canvas.height;

  if (finalPhotoCanvas) {
    finalPhotoCanvas.width = canvas.width;
    finalPhotoCanvas.height = canvas.height;
  }
}

function clearTrails() {
  trailCtx.clearRect(
    0, 0,
    trailCanvas.width,
    trailCanvas.height
  );

  sampleCtx.clearRect(
    0, 0,
    sampleCanvas.width,
    sampleCanvas.height
  );

  previousCtx.clearRect(
    0, 0,
    previousCanvas.width,
    previousCanvas.height
  );

  lastAnalysisTime = 0;
  previousFrameReady = false;
}

async function setCameraExposureMode(mode) {
  if (!video.srcObject) return;

  const track = video.srcObject.getVideoTracks()[0];
  if (!track || !track.applyConstraints) return;

  try {
    await track.applyConstraints({
      advanced: [{ exposureMode: mode }]
    });
  } catch (error) {
    // El dispositivo puede no admitir este ajuste.
  }
}

async function tryLockCameraExposure() {
  if (!video.srcObject) return;

  const track = video.srcObject.getVideoTracks()[0];
  if (!track || !track.applyConstraints) return;

  try {
    const capabilities = track.getCapabilities
      ? track.getCapabilities()
      : {};

    if (
      capabilities.exposureMode &&
      capabilities.exposureMode.includes("manual")
    ) {
      await track.applyConstraints({
        advanced: [{ exposureMode: "manual" }]
      });
    }
  } catch (error) {
    // Si no se puede bloquear, se mantiene el modo disponible.
  }
}

function resetPreviousFrame() {
  if (!video.videoWidth || !video.videoHeight) return;

  workCtx.drawImage(
    video,
    0, 0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  previousCtx.clearRect(
    0, 0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  previousCtx.drawImage(workCanvas, 0, 0);

  previousFrameReady = true;
}

function applyCameraZoom(value) {
  if (!video.srcObject) return;

  const track = video.srcObject.getVideoTracks()[0];
  if (!track || !track.applyConstraints) return;

  track.applyConstraints({
    advanced: [{ zoom: Number(value) }]
  }).catch(() => {});
}

function detectLightSource(timestamp) {
  if (!isRecording || !video.videoWidth || !video.videoHeight) {
    return;
  }

  const interval = getAnalysisInterval();

  if (timestamp - lastAnalysisTime < interval) {
    return;
  }

  lastAnalysisTime = timestamp;

  workCtx.drawImage(
    video,
    0, 0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  const current = workCtx.getImageData(
    0, 0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  if (!previousFrameReady) {
    previousCtx.putImageData(current, 0, 0);
    previousFrameReady = true;
    return;
  }

  const previous = previousCtx.getImageData(
    0, 0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  const currentData = current.data;
  const previousData = previous.data;

  const output = sampleCtx.createImageData(
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  const outputData = output.data;

  const sensitivity = Number(
    sensitivityControl?.value || 90
  );

  const brightnessThreshold = Math.max(
    105,
    Math.min(225, 190 - (sensitivity - 10) * 0.58)
  );

  const deltaThreshold = 7.5;

  for (let i = 0; i < currentData.length; i += 4) {
    const r = currentData[i];
    const g = currentData[i + 1];
    const b = currentData[i + 2];

    const oldR = previousData[i];
    const oldG = previousData[i + 1];
    const oldB = previousData[i + 2];

    const brightness = Math.max(r, g, b);

    const maxDelta = Math.max(
      Math.abs(r - oldR),
      Math.abs(g - oldG),
      Math.abs(b - oldB)
    );

    const brightnessDelta =
      brightness - Math.max(oldR, oldG, oldB);

    const saturation =
      brightness > 0
        ? (brightness - Math.min(r, g, b)) / brightness
        : 0;

    const isColored = saturation >= 0.16;

    const isBrightNeutral =
      brightness >= Math.max(
        205,
        brightnessThreshold + 18
      );

    const isBrightEnough =
      brightness >= brightnessThreshold;

    const hasChanged =
      maxDelta >= deltaThreshold;

    const looksLikeLight =
      isColored || isBrightNeutral;

    if (
      isBrightEnough &&
      hasChanged &&
      looksLikeLight
    ) {
      outputData[i] = r;
      outputData[i + 1] = g;
      outputData[i + 2] = b;
      outputData[i + 3] = 255;
    }
  }

  sampleCtx.putImageData(output, 0, 0);

  trailCtx.save();
  trailCtx.globalCompositeOperation = "lighter";
  trailCtx.imageSmoothingEnabled = false;

  trailCtx.drawImage(
    sampleCanvas,
    0, 0,
    trailCanvas.width,
    trailCanvas.height
  );

  trailCtx.restore();

  previousCtx.putImageData(current, 0, 0);
}

function drawLiveComposition() {
  if (!video.videoWidth || !video.videoHeight) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.drawImage(
    video,
    0, 0,
    canvas.width,
    canvas.height
  );

  ctx.drawImage(
    trailCanvas,
    0, 0,
    canvas.width,
    canvas.height
  );
}

function processFrames(timestamp) {
  if (!video.videoWidth || !video.videoHeight) {
    requestAnimationFrame(processFrames);
    return;
  }

  if (isRecording) {
    detectLightSource(timestamp);
  }

  drawLiveComposition();

  requestAnimationFrame(processFrames);
}

function formatTime(milliseconds) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function updateRecordingTimer() {
  if (!isRecording) return;

  const elapsed = Date.now() - recordingStartTime;

  if (timerDisplay) {
    timerDisplay.textContent = formatTime(elapsed);
  }

  recordingTimer = requestAnimationFrame(updateRecordingTimer);
}

async function startRecording() {
  if (isRecording) return;

  if (!video.srcObject || video.readyState < 2) {
    showMessage("Primero debes activar la cámara");
    return;
  }

  clearTrails();

  try {
    await setCameraExposureMode("continuous");

    await new Promise(resolve => setTimeout(resolve, 2500));

    await tryLockCameraExposure();

    captureFirstFrame();
    resetPreviousFrame();

    await new Promise(resolve => setTimeout(resolve, 100));

    resetPreviousFrame();

    recordingCanvas.width = canvas.width;
    recordingCanvas.height = canvas.height;

    drawRecordingFrame();

    const stream = recordingCanvas.captureStream(20);

    const mimeTypes = [
      "video/webm;codecs=vp9",
      "video/webm;codecs=vp8",
      "video/webm"
    ];

    const supportedType = mimeTypes.find(type =>
      MediaRecorder.isTypeSupported(type)
    );

    mediaRecorder = supportedType
      ? new MediaRecorder(stream, { mimeType: supportedType })
      : new MediaRecorder(stream);

    recordedChunks = [];

    mediaRecorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };

    mediaRecorder.onstop = () => {
      recordingBlob = new Blob(recordedChunks, {
        type: mediaRecorder.mimeType || "video/webm"
      });
    };

    mediaRecorder.start(500);

    isRecording = true;
    recordingStartTime = Date.now();
    lastAnalysisTime = 0;

    updateRecordingTimer();

    showMessage("Grabando luz...");
    setMainButton("Detener grabación", true);

  } catch (error) {
    isRecording = false;
    showMessage("No se pudo iniciar la grabación: " + error.message);
  }
}

function stopRecording() {
  if (!isRecording) return;

  isRecording = false;

  if (recordingTimer) {
    cancelAnimationFrame(recordingTimer);
    recordingTimer = null;
  }

  if (
    mediaRecorder &&
    mediaRecorder.state !== "inactive"
  ) {
    mediaRecorder.stop();
  }

  setCameraExposureMode("continuous");

  showMessage("Grabación detenida");
  setMainButton("Iniciar grabación", true);

  if (timerDisplay) {
    timerDisplay.textContent = formatTime(
      Date.now() - recordingStartTime
    );
  }
}

function drawRecordingFrame() {
  if (!recordingCtx) return;

  recordingCtx.clearRect(
    0, 0,
    recordingCanvas.width,
    recordingCanvas.height
  );

  recordingCtx.drawImage(
    video,
    0, 0,
    recordingCanvas.width,
    recordingCanvas.height
  );

  recordingCtx.globalCompositeOperation = "lighter";

  recordingCtx.drawImage(
    trailCanvas,
    0, 0,
    recordingCanvas.width,
    recordingCanvas.height
  );

  recordingCtx.globalCompositeOperation = "source-over";
}

let finalPhotoCanvas = document.createElement("canvas");
let finalPhotoCtx = finalPhotoCanvas.getContext("2d");

function captureFirstFrame() {
  if (!video.videoWidth || !video.videoHeight) return;

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;

  finalPhotoCanvas.width = canvas.width;
  finalPhotoCanvas.height = canvas.height;

  finalPhotoCtx.drawImage(
    video,
    0, 0,
    finalPhotoCanvas.width,
    finalPhotoCanvas.height
  );

  firstFrame = document.createElement("canvas");
  firstFrame.width = canvas.width;
  firstFrame.height = canvas.height;

  firstFrame.getContext("2d").drawImage(
    video,
    0, 0,
    canvas.width,
    canvas.height
  );
}

function createFinalPhoto() {
  if (!firstFrame) {
    showMessage("No hay una fotografía inicial");
    return;
  }

  finalPhotoCanvas.width = firstFrame.width;
  finalPhotoCanvas.height = firstFrame.height;

  finalPhotoCtx.clearRect(
    0, 0,
    finalPhotoCanvas.width,
    finalPhotoCanvas.height
  );

  finalPhotoCtx.globalCompositeOperation = "source-over";

  finalPhotoCtx.drawImage(
    firstFrame,
    0, 0
  );

  finalPhotoCtx.globalCompositeOperation = "lighter";

  finalPhotoCtx.drawImage(
    trailCanvas,
    0, 0,
    finalPhotoCanvas.width,
    finalPhotoCanvas.height
  );

  finalPhotoCtx.globalCompositeOperation = "source-over";

  createSaveDialog();
}

function saveFinalPhoto() {
  createFinalPhoto();
}

function downloadRecording() {
  if (!recordingBlob) {
    showMessage("Todavía no hay vídeo grabado");
    return;
  }

  const url = URL.createObjectURL(recordingBlob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `lightpainting-video-${Date.now()}.webm`;
  link.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function startCamera() {
  try {
    showMessage("Solicitando acceso a la cámara...");

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "environment",
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    });

    video.srcObject = stream;

    await video.play();

    updateAnalysisSize();
    clearTrails();

    showMessage("Cámara preparada");
    requestAnimationFrame(processFrames);

  } catch (error) {
    showMessage("No se pudo abrir la cámara: " + error.message);
  }
}

function installAppEvents() {
  const startButton =
    document.getElementById("startButton") ||
    document.getElementById("mainButton");

  const stopButton =
    document.getElementById("stopButton");

  const photoButton =
    document.getElementById("photoButton") ||
    document.getElementById("saveButton");

  const cameraButton =
    document.getElementById("cameraButton");

  const videoButton =
    document.getElementById("videoButton");

  if (cameraButton) {
    cameraButton.addEventListener("click", startCamera);
  }

  if (startButton) {
    startButton.addEventListener("click", () => {
      if (isRecording) {
        stopRecording();
      } else {
        startRecording();
      }
    });
  }

  if (stopButton) {
    stopButton.addEventListener("click", stopRecording);
  }

  if (photoButton) {
    photoButton.addEventListener("click", () => {
      if (isRecording) {
        stopRecording();
      }

      createFinalPhoto();
    });
  }

  if (videoButton) {
    videoButton.addEventListener("click", downloadRecording);
  }

  createTraceSpeedControl();
  createClearButton();

  addSliderReadout(
    sensitivityControl,
    document.getElementById("sensitivityValue")
  );
}

function drawInitialCanvas() {
  if (!canvas.width) canvas.width = 640;
  if (!canvas.height) canvas.height = 480;

  if (!trailCanvas.width) trailCanvas.width = canvas.width;
  if (!trailCanvas.height) trailCanvas.height = canvas.height;

  if (!recordingCanvas.width) recordingCanvas.width = canvas.width;
  if (!recordingCanvas.height) recordingCanvas.height = canvas.height;
}

function initializeApp() {
  drawInitialCanvas();
  installAppEvents();
  showMessage("Aplicación preparada");
}

initializeApp();