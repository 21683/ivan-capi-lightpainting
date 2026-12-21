"use strict";

/* =========================================
   IVÁN CAPI LIGHTPAINTING
   APP.JS — RECONSTRUCCIÓN COMPLETA
========================================= */

/* ELEMENTOS DE LA INTERFAZ */

const video = document.getElementById("camera");
const canvas = document.getElementById("lightCanvas");
const ctx = canvas.getContext("2d", {
  willReadFrequently: true
});

const message = document.getElementById("message");
const recordingStatus = document.getElementById("recordingStatus");

const cameraButton = document.getElementById("cameraButton");
const recordButton = document.getElementById("recordButton");
const stopButton = document.getElementById("stopButton");
const galleryButton = document.getElementById("galleryButton");
const galleryInput = document.getElementById("galleryInput");

const settingsButton = document.getElementById("settingsButton");
const settingsPanel = document.getElementById("settingsPanel");
const closeSettings = document.getElementById("closeSettings");

const zoomControl = document.getElementById("zoom");
const sensitivityControl = document.getElementById("sensitivity");
const timerControl = document.getElementById("timer");
const trailMode = document.getElementById("trailMode");
const captureMode = document.getElementById("captureMode");

/* LIENZOS INTERNOS */

const trailCanvas = document.createElement("canvas");
const trailCtx = trailCanvas.getContext("2d");

const workCanvas = document.createElement("canvas");
const workCtx = workCanvas.getContext("2d", {
  willReadFrequently: true
});

const previousCanvas = document.createElement("canvas");
const previousCtx = previousCanvas.getContext("2d", {
  willReadFrequently: true
});

const sampleCanvas = document.createElement("canvas");
const sampleCtx = sampleCanvas.getContext("2d");

/* DIMENSIONES DEL ANÁLISIS */

const ANALYSIS_WIDTH = 640;
let ANALYSIS_HEIGHT = 360;

/* ESTADO DE LA APLICACIÓN */

let cameraStream = null;
let mediaRecorder = null;
let recordedChunks = [];
let recordingBlob = null;

let isCameraReady = false;
let isRecording = false;
let isProcessing = false;

let firstFrame = null;
let finalPhotoCanvas = null;

let previousFrameReady = false;
let lastAnalysisTime = 0;

let recordingStartTime = 0;
let recordingTimer = null;
let animationFrameId = null;

let currentCameraTrack = null;

/* CONFIGURACIÓN DEL ANÁLISIS */

const MIN_ANALYSIS_INTERVAL = 30;
const MAX_ANALYSIS_INTERVAL = 55;

let analysisInterval = 40;

/* =========================================
   FIN DE LA PARTE 1
========================================= */

/* =========================================
   MENSAJES Y ESTADO
========================================= */

function showMessage(text) {
  if (message) {
    message.textContent = text;
  }
}

function setStatus(text) {
  if (recordingStatus) {
    recordingStatus.textContent = text;
  }
}

function updateButtons() {
  if (recordButton) {
    recordButton.disabled = !isCameraReady || isRecording;
  }

  if (stopButton) {
    stopButton.disabled = !isRecording;
  }
}

function getAnalysisInterval() {
  const sensitivity = Number(sensitivityControl.value) || 90;

  analysisInterval = Math.max(
    MIN_ANALYSIS_INTERVAL,
    Math.min(
      MAX_ANALYSIS_INTERVAL,
      55 - sensitivity * 0.06
    )
  );

  return analysisInterval;
}

/* =========================================
   DIMENSIONES DE LOS LIENZOS
========================================= */

function updateAnalysisSize() {
  const width = video.videoWidth || 1280;
  const height = video.videoHeight || 720;

  ANALYSIS_HEIGHT = Math.max(
    1,
    Math.round(ANALYSIS_WIDTH * height / width)
  );

  workCanvas.width = ANALYSIS_WIDTH;
  workCanvas.height = ANALYSIS_HEIGHT;

  previousCanvas.width = ANALYSIS_WIDTH;
  previousCanvas.height = ANALYSIS_HEIGHT;

  sampleCanvas.width = ANALYSIS_WIDTH;
  sampleCanvas.height = ANALYSIS_HEIGHT;

  canvas.width = width;
  canvas.height = height;

  trailCanvas.width = width;
  trailCanvas.height = height;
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

  previousFrameReady = false;
  lastAnalysisTime = 0;
}

/* =========================================
   TEMPORIZADOR
========================================= */

function formatTime(milliseconds) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return (
    String(minutes).padStart(2, "0") +
    ":" +
    String(seconds).padStart(2, "0")
  );
}

function updateRecordingTimer() {
  if (!isRecording) return;

  const elapsed = Date.now() - recordingStartTime;

  setStatus("GRABANDO " + formatTime(elapsed));

  recordingTimer = requestAnimationFrame(
    updateRecordingTimer
  );
}

/* =========================================
   ZOOM
========================================= */

async function applyCameraZoom(value) {
  if (!currentCameraTrack) return;

  try {
    const capabilities = currentCameraTrack.getCapabilities();

    if (!capabilities.zoom) return;

    const zoom = Math.max(
      capabilities.zoom.min,
      Math.min(capabilities.zoom.max, Number(value))
    );

    await currentCameraTrack.applyConstraints({
      advanced: [{ zoom }]
    });

  } catch (error) {
    console.warn("Zoom no disponible:", error);
  }
}

/* =========================================
   CONTROL DE EXPOSICIÓN DE LA CÁMARA
========================================= */

async function setCameraExposureMode(mode) {
  if (!currentCameraTrack) return;

  try {
    await currentCameraTrack.applyConstraints({
      advanced: [{ exposureMode: mode }]
    });
  } catch (error) {
    console.warn("Modo de exposición no disponible:", error);
  }
}

async function tryLockCameraExposure() {
  if (!currentCameraTrack) return;

  try {
    const capabilities = currentCameraTrack.getCapabilities();

    if (
      capabilities.exposureMode &&
      capabilities.exposureMode.includes("manual")
    ) {
      await currentCameraTrack.applyConstraints({
        advanced: [{ exposureMode: "manual" }]
      });
    }
  } catch (error) {
    console.warn("No se pudo bloquear la exposición:", error);
  }
}

/* =========================================
   FOTOGRAMA INICIAL
========================================= */

function captureFirstFrame() {
  if (!video.videoWidth || !video.videoHeight) {
    throw new Error("La cámara todavía no tiene imagen");
  }

  firstFrame = document.createElement("canvas");

  firstFrame.width = canvas.width;
  firstFrame.height = canvas.height;

  const firstFrameCtx = firstFrame.getContext("2d");

  firstFrameCtx.drawImage(
    video,
    0,
    0,
    firstFrame.width,
    firstFrame.height
  );
}

/* =========================================
   PREPARAR FOTOGRAMA DE REFERENCIA
========================================= */

function resetPreviousFrame() {
  if (!video.videoWidth || !video.videoHeight) {
    previousFrameReady = false;
    return;
  }

  workCtx.drawImage(
    video,
    0,
    0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  previousCtx.clearRect(
    0,
    0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  previousCtx.drawImage(
    workCanvas,
    0,
    0
  );

  previousFrameReady = true;
}

/* =========================================
   ACTIVAR CÁMARA
========================================= */

async function startCamera() {
  if (isCameraReady) return;

  if (!navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia) {
    showMessage("El navegador no permite acceder a la cámara");
    return;
  }

  try {
    showMessage("Activando cámara...");
    setStatus("CONECTANDO");

    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      }
    });

    video.srcObject = cameraStream;

    currentCameraTrack = cameraStream.getVideoTracks()[0];

    await video.play();

    if (!video.videoWidth || !video.videoHeight) {
      await new Promise((resolve, reject) => {
        video.addEventListener("loadedmetadata", resolve, {
          once: true
        });

        video.addEventListener("error", reject, {
          once: true
        });
      });
    }

    updateAnalysisSize();
    clearTrails();

    firstFrame = null;
    isCameraReady = true;

    updateButtons();

    showMessage("Cámara preparada. Pulsa Grabar cuando quieras.");
    setStatus("PREPARADO");

  } catch (error) {
    isCameraReady = false;
    currentCameraTrack = null;
    cameraStream = null;

    updateButtons();

    showMessage("Error al abrir la cámara: " + error.message);
    setStatus("ERROR DE CÁMARA");
  }
}

/* =========================================
   DETECTOR DE MUESTRAS LUMINOSAS
========================================= */

function detectLightSource(timestamp) {
  if (!isRecording || !video.videoWidth) return;

  if (timestamp - lastAnalysisTime < getAnalysisInterval()) {
    return;
  }

  lastAnalysisTime = timestamp;

  workCtx.drawImage(
    video,
    0,
    0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  const current = workCtx.getImageData(
    0,
    0,
    ANALYSIS_WIDTH,
    ANALYSIS_HEIGHT
  );

  if (!previousFrameReady) {
    previousCtx.putImageData(current, 0, 0);
    previousFrameReady = true;
    return;
  }

  const previous = previousCtx.getImageData(
    0,
    0,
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

  const sensitivity = Number(sensitivityControl.value) || 90;

  const brightnessThreshold = Math.max(
    105,
    Math.min(
      225,
      190 - (sensitivity - 10) * 0.58
    )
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

    const oldBrightness = Math.max(
      oldR,
      oldG,
      oldB
    );

    const maxDelta = Math.max(
      Math.abs(r - oldR),
      Math.abs(g - oldG),
      Math.abs(b - oldB)
    );

    const brightnessDelta =
      brightness - oldBrightness;

    const saturation = brightness > 0
      ? (
          brightness - Math.min(r, g, b)
        ) / brightness
      : 0;

    const coloredLight = saturation >= 0.16;

    const brightWhiteLight =
      brightness >= Math.max(
        205,
        brightnessThreshold + 18
      );

    const brightEnough =
      brightness >= brightnessThreshold;

    const changedEnough =
      maxDelta >= deltaThreshold;

    if (
      brightEnough &&
      changedEnough &&
      (coloredLight || brightWhiteLight)
    ) {
      outputData[i] = r;
      outputData[i + 1] = g;
      outputData[i + 2] = b;

      // Conserva el color del píxel seleccionado.
      outputData[i + 3] = 255;
    }
  }

  sampleCtx.putImageData(output, 0, 0);

  trailCtx.save();

  trailCtx.globalCompositeOperation = "lighter";
  trailCtx.imageSmoothingEnabled = false;

  trailCtx.drawImage(
    sampleCanvas,
    0,
    0,
    trailCanvas.width,
    trailCanvas.height
  );

  trailCtx.restore();

  // El fotograma actual pasa a ser la nueva referencia.
  previousCtx.putImageData(current, 0, 0);
}

/* =========================================
   COMPOSICIÓN DE IMAGEN EN DIRECTO
========================================= */

function drawLiveComposition() {
  if (!video.videoWidth || !video.videoHeight) return;

  ctx.clearRect(
    0,
    0,
    canvas.width,
    canvas.height
  );

  // Iván y el entorno aparecen siempre en su
  // posición actual, sin acumular sus movimientos.
  ctx.globalCompositeOperation = "source-over";

  ctx.drawImage(
    video,
    0,
    0,
    canvas.width,
    canvas.height
  );

  // Solo la capa luminosa se acumula.
  ctx.globalCompositeOperation = "lighter";

  ctx.drawImage(
    trailCanvas,
    0,
    0,
    canvas.width,
    canvas.height
  );

  ctx.globalCompositeOperation = "source-over";
}

/* =========================================
   BUCLE PRINCIPAL DE IMAGEN
========================================= */

function processFrames(timestamp) {
  if (!isCameraReady) return;

  if (isRecording) {
    detectLightSource(timestamp);
  }

  drawLiveComposition();

  animationFrameId = requestAnimationFrame(processFrames);
}

/* =========================================
   PREPARAR LIENZO DE GRABACIÓN
========================================= */

function createRecordingCanvas() {
  const recordingCanvas = document.createElement("canvas");

  recordingCanvas.width = canvas.width;
  recordingCanvas.height = canvas.height;

  const recordingCtx = recordingCanvas.getContext("2d");

  return {
    canvas: recordingCanvas,
    ctx: recordingCtx
  };
}

let recordingSurface = null;

/* =========================================
   DIBUJAR CADA FOTOGRAMA DEL VÍDEO
========================================= */

function drawRecordingFrame() {
  if (!recordingSurface || !video.videoWidth) return;

  const recordingCtx = recordingSurface.ctx;
  const recordingCanvas = recordingSurface.canvas;

  recordingCtx.clearRect(
    0,
    0,
    recordingCanvas.width,
    recordingCanvas.height
  );

  recordingCtx.globalCompositeOperation = "source-over";

  // Imagen actual de cámara: Iván no deja fantasmas.
  recordingCtx.drawImage(
    video,
    0,
    0,
    recordingCanvas.width,
    recordingCanvas.height
  );

  // Capa luminosa acumulada.
  recordingCtx.globalCompositeOperation = "lighter";

  recordingCtx.drawImage(
    trailCanvas,
    0,
    0,
    recordingCanvas.width,
    recordingCanvas.height
  );

  recordingCtx.globalCompositeOperation = "source-over";
}

/* =========================================
   INICIAR GRABACIÓN
========================================= */

async function startRecording() {
  if (isRecording) return;

  if (!isCameraReady || !cameraStream) {
    showMessage("Primero debes activar la cámara");
    return;
  }

  if (!window.MediaRecorder ||
      !HTMLCanvasElement.prototype.captureStream) {
    showMessage("Este navegador no permite grabar vídeo");
    return;
  }

  try {
    showMessage("Preparando captura de luz...");
    setStatus("PREPARANDO");

    clearTrails();

    await setCameraExposureMode("continuous");

    await new Promise(resolve => setTimeout(resolve, 2500));

    await tryLockCameraExposure();

    captureFirstFrame();
    resetPreviousFrame();

    recordingSurface = createRecordingCanvas();

    drawRecordingFrame();

    const stream = recordingSurface.canvas.captureStream(20);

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
    recordingBlob = null;

    mediaRecorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) {
        recordedChunks.push(event.data);
      }
    };

    mediaRecorder.onerror = event => {
      console.error("Error de grabación:", event.error);
      showMessage("Se ha producido un error al grabar");
    };

    mediaRecorder.onstop = () => {
      recordingBlob = new Blob(recordedChunks, {
        type: mediaRecorder.mimeType || "video/webm"
      });

      showMessage("Vídeo preparado para guardar");
    };

    mediaRecorder.start(500);

    isRecording = true;
    recordingStartTime = Date.now();
    lastAnalysisTime = 0;

    updateButtons();
    updateRecordingTimer();

    setStatus("GRABANDO");
    showMessage("Capturando luz...");

  } catch (error) {
    isRecording = false;

    updateButtons();

    showMessage("No se pudo iniciar: " + error.message);
    setStatus("PREPARADO");

    console.error(error);
  }
}

/* =========================================
   DETENER GRABACIÓN
========================================= */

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

  updateButtons();

  setStatus("DETENIDO");
  showMessage("Grabación detenida");
}

/* =========================================
   ACTUALIZACIÓN CONTINUA DEL VÍDEO GRABADO
========================================= */

let recordingAnimationId = null;

function recordingCompositionLoop() {
  if (!isCameraReady) return;

  if (isRecording && recordingSurface) {
    drawRecordingFrame();
  }

  recordingAnimationId = requestAnimationFrame(
    recordingCompositionLoop
  );
}

/* =========================================
   INICIAR LOS BUCLES CUANDO ARRANCA LA CÁMARA
========================================= */

video.addEventListener("playing", () => {
  if (animationFrameId) {
    cancelAnimationFrame(animationFrameId);
  }

  if (recordingAnimationId) {
    cancelAnimationFrame(recordingAnimationId);
  }

  animationFrameId = requestAnimationFrame(processFrames);

  recordingAnimationId = requestAnimationFrame(
    recordingCompositionLoop
  );
});

/* =========================================
   PANEL DE CONFIGURACIÓN FN
========================================= */

function openSettings() {
  settingsPanel.classList.remove("hidden");
  settingsPanel.setAttribute("aria-hidden", "false");
}

function closeSettingsPanel() {
  settingsPanel.classList.add("hidden");
  settingsPanel.setAttribute("aria-hidden", "true");
}

settingsButton.addEventListener("click", openSettings);

closeSettings.addEventListener(
  "click",
  closeSettingsPanel
);

/* =========================================
   CONTROL DE ZOOM
========================================= */

zoomControl.addEventListener("input", () => {
  applyCameraZoom(zoomControl.value);
});

/* =========================================
   BOTÓN DE CÁMARA
========================================= */

cameraButton.addEventListener("click", async () => {
  await startCamera();
});

/* =========================================
   BOTÓN DE GRABACIÓN
========================================= */

recordButton.addEventListener("click", async () => {
  await startRecording();
});

/* =========================================
   BOTÓN DE PARADA
========================================= */

stopButton.addEventListener("click", () => {
  stopRecording();
});

/* =========================================
   GALERÍA
========================================= */

galleryButton.addEventListener("click", () => {
  galleryInput.click();
});

galleryInput.addEventListener("change", () => {
  const files = Array.from(galleryInput.files || []);

  if (!files.length) return;

  const file = files[0];

  if (file.type.startsWith("image/")) {
    const imageURL = URL.createObjectURL(file);
    const image = new Image();

    image.onload = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      ctx.drawImage(
        image,
        0,
        0,
        canvas.width,
        canvas.height
      );

      showMessage("Fotografía cargada desde la galería");
      URL.revokeObjectURL(imageURL);
    };

    image.onerror = () => {
      showMessage("No se pudo abrir la fotografía");
      URL.revokeObjectURL(imageURL);
    };

    image.src = imageURL;

  } else if (file.type.startsWith("video/")) {
    showMessage("Vídeo seleccionado: " + file.name);
  } else {
    showMessage("Formato de archivo no compatible");
  }

  galleryInput.value = "";
});

/* =========================================
   CIERRE DEL PANEL CON ESCAPE
========================================= */

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeSettingsPanel();
  }
});

/* =========================================
   FIN DE LA PARTE 6
========================================= */

/* =========================================
   CREAR FOTOGRAFÍA FINAL
========================================= */

function createFinalPhoto() {
  if (!firstFrame) {
    showMessage("No existe una fotografía inicial");
    return null;
  }

  finalPhotoCanvas = document.createElement("canvas");

  finalPhotoCanvas.width = firstFrame.width;
  finalPhotoCanvas.height = firstFrame.height;

  const finalCtx = finalPhotoCanvas.getContext("2d");

  // Fondo original, sin Iván.
  finalCtx.globalCompositeOperation = "source-over";

  finalCtx.drawImage(
    firstFrame,
    0,
    0
  );

  // Añadir las muestras luminosas acumuladas.
  finalCtx.globalCompositeOperation = "lighter";

  finalCtx.drawImage(
    trailCanvas,
    0,
    0,
    finalPhotoCanvas.width,
    finalPhotoCanvas.height
  );

  finalCtx.globalCompositeOperation = "source-over";

  return finalPhotoCanvas;
}

/* =========================================
   DESCARGAR FOTOGRAFÍA
========================================= */

function downloadFinalPhoto() {
  const photo = createFinalPhoto();

  if (!photo) return;

  photo.toBlob(blob => {
    if (!blob) {
      showMessage("No se pudo preparar la fotografía");
      return;
    }

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `ivan-capi-lightpainting-${Date.now()}.png`;

    document.body.appendChild(link);
    link.click();
    link.remove();

    setTimeout(() => URL.revokeObjectURL(url), 2000);

    showMessage("Fotografía preparada para guardar");
  }, "image/png");
}

/* =========================================
   DESCARGAR VÍDEO
========================================= */

function downloadRecording() {
  if (!recordingBlob || !recordingBlob.size) {
    showMessage("No hay ningún vídeo preparado");
    return;
  }

  const url = URL.createObjectURL(recordingBlob);
  const link = document.createElement("a");

  link.href = url;
  link.download = `ivan-capi-lightpainting-${Date.now()}.webm`;

  document.body.appendChild(link);
  link.click();
  link.remove();

  setTimeout(() => URL.revokeObjectURL(url), 5000);

  showMessage("Vídeo preparado para guardar");
}

/* =========================================
   VENTANA DE RESULTADOS
========================================= */

function showResultsDialog() {
  const oldDialog = document.getElementById("resultsDialog");

  if (oldDialog) oldDialog.remove();

  const overlay = document.createElement("div");

  overlay.id = "resultsDialog";

  Object.assign(overlay.style, {
    position: "fixed",
    inset: "0",
    zIndex: "10000",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "20px",
    background: "rgba(0,0,0,.85)"
  });

  const panel = document.createElement("div");

  Object.assign(panel.style, {
    width: "100%",
    maxWidth: "350px",
    padding: "24px",
    borderRadius: "18px",
    background: "#101522",
    color: "white",
    textAlign: "center",
    fontFamily: "Arial, sans-serif"
  });

  const title = document.createElement("h2");
  title.textContent = "Captura terminada";

  const explanation = document.createElement("p");
  explanation.textContent = "Elige qué quieres guardar.";

  explanation.style.margin = "15px 0";

  function makeButton(text, action) {
    const button = document.createElement("button");

    button.textContent = text;

    Object.assign(button.style, {
      display: "block",
      width: "100%",
      padding: "13px",
      marginTop: "10px",
      borderRadius: "10px",
      background: "#26354d",
      color: "white",
      border: "1px solid rgba(255,255,255,.25)",
      fontSize: "15px"
    });

    button.addEventListener("click", action);

    return button;
  }

  const photoButton = makeButton(
    "Guardar fotografía",
    () => {
      downloadFinalPhoto();
      overlay.remove();
    }
  );

  const videoButton = makeButton(
    "Guardar vídeo",
    () => {
      downloadRecording();
      overlay.remove();
    }
  );

  const closeButton = makeButton(
    "Cerrar",
    () => overlay.remove()
  );

  panel.appendChild(title);
  panel.appendChild(explanation);
  panel.appendChild(photoButton);
  panel.appendChild(videoButton);
  panel.appendChild(closeButton);

  overlay.appendChild(panel);
  document.body.appendChild(overlay);
}

/* =========================================
   PARADA DEFINITIVA DE LA GRABACIÓN
========================================= */

// Esta versión sustituye a la función stopRecording
// definida anteriormente.

function stopRecording() {
  if (!isRecording) return;

  isRecording = false;

  if (recordingTimer) {
    cancelAnimationFrame(recordingTimer);
    recordingTimer = null;
  }

  updateButtons();

  setStatus("PROCESANDO");
  showMessage("Preparando los resultados...");

  if (
    mediaRecorder &&
    mediaRecorder.state !== "inactive"
  ) {
    mediaRecorder.onstop = () => {
      recordingBlob = new Blob(recordedChunks, {
        type: mediaRecorder.mimeType || "video/webm"
      });

      setStatus("PREPARADO");
      showMessage("Captura terminada");

      showResultsDialog();
    };

    mediaRecorder.stop();

  } else {
    setStatus("PREPARADO");
    showResultsDialog();
  }

  setCameraExposureMode("continuous");
}

/* =========================================
   INICIALIZACIÓN FINAL
========================================= */

function initializeApp() {
  settingsPanel.classList.add("hidden");
  settingsPanel.setAttribute("aria-hidden", "true");

  isCameraReady = false;
  isRecording = false;

  updateButtons();

  setStatus("PREPARADO");

  showMessage("Pulsa cámara para comenzar");

  console.log("Iván Capi Lightpainting preparado");
}

/* =========================================
   FIN DEL APP.JS
========================================= */

initializeApp();