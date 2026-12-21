/* =========================================================
   IVAN CAPI LIGHTPAINTING
   Seguimiento luminoso, velocidad regulable y guardado
========================================================= */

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
let lastLight = null;
let lastLightTime = 0;

let pendingVideoBlob = null;
let pendingPhotoBlob = null;

const trailCanvas = document.createElement("canvas");
const trailCtx = trailCanvas.getContext("2d");

const recordingCanvas = document.createElement("canvas");
const recordingCtx = recordingCanvas.getContext("2d");

const workCanvas = document.createElement("canvas");
const workCtx = workCanvas.getContext("2d", { willReadFrequently: true });

const previousCanvas = document.createElement("canvas");
const previousCtx = previousCanvas.getContext("2d", { willReadFrequently: true });

const ANALYSIS_WIDTH = 360;
let ANALYSIS_HEIGHT = 300;

let traceSpeed = 75;
const MIN_ANALYSIS_INTERVAL = 30;
const MAX_ANALYSIS_INTERVAL = 55;

/* =========================================================
   PANEL DE GUARDADO
========================================================= */

function installSaveStyles() {
  if (document.getElementById("saveDialogStyles")) return;

  const style = document.createElement("style");
  style.id = "saveDialogStyles";
  style.textContent = `
    #saveDialog {
      position: fixed; inset: 0; z-index: 9999;
      display: none; align-items: center; justify-content: center;
      padding: 20px; background: rgba(0,0,0,.78);
      backdrop-filter: blur(8px);
    }
    #saveDialog.visible { display: flex; }
    #saveDialog .save-card {
      width: min(100%, 360px); padding: 24px; color: white;
      background: #171d2a; border: 1px solid rgba(255,255,255,.16);
      border-radius: 18px; text-align: center;
      box-shadow: 0 15px 50px rgba(0,0,0,.45);
    }
    #saveDialog h2 { margin: 0 0 8px; font-size: 21px; }
    #saveDialog p { margin: 0 0 20px; color: #b8c0ce; font-size: 14px; }
    #saveDialog .save-options { display: grid; gap: 10px; }
    #saveDialog button {
      width: 100%; padding: 13px; border: 1px solid rgba(255,255,255,.15);
      border-radius: 10px; background: #283449; color: white;
      font-size: 15px; font-weight: 600;
    }
    #saveDialog button.primary { background: #c62838; border-color: #c62838; }
    #saveDialog button.discard { background: transparent; color: #ff9a9a; }
    #clearButton { border-color: rgba(255,255,255,.25); }
  `;
  document.head.appendChild(style);
}

function createSaveDialog() {
  installSaveStyles();
  if (document.getElementById("saveDialog")) return;

  const dialog = document.createElement("div");
  dialog.id = "saveDialog";
  dialog.innerHTML = `
    <div class="save-card">
      <h2>¿Qué hacemos con esta toma?</h2>
      <p>Elige qué archivos quieres conservar.</p>
      <div class="save-options">
        <button class="primary" data-save="both">Guardar vídeo y fotografía</button>
        <button data-save="video">Guardar solo vídeo</button>
        <button data-save="photo">Guardar solo fotografía</button>
        <button class="discard" data-save="discard">Descartar toma</button>
      </div>
    </div>
  `;
  document.body.appendChild(dialog);

  dialog.querySelectorAll("[data-save]").forEach(button => {
    button.addEventListener("click", () => handleSaveChoice(button.dataset.save));
  });
}

/* =========================================================
   MENSAJES Y CONTROLES
========================================================= */

function showMessage(text) {
  if (!message) return;
  message.textContent = text;
  message.style.display = "block";
  clearTimeout(showMessage.timeout);
  showMessage.timeout = setTimeout(() => {
    message.style.display = "none";
  }, 3500);
}

function setMainButton(recording) {
  if (!cameraButton) return;
  cameraButton.disabled = false;
  cameraButton.innerHTML = recording
    ? '<span>■</span><small>Parar</small>'
    : '<span>●</span><small>Grabar</small>';
  cameraButton.classList.toggle("recording", recording);
}

function createTraceSpeedControl() {
  if (!settingsPanel || document.getElementById("traceSpeed")) return;

  const wrap = document.createElement("div");
  wrap.id = "traceSpeedWrap";
  wrap.style.cssText = "margin:14px 0;";

  const label = document.createElement("label");
  label.htmlFor = "traceSpeed";
  label.textContent = "Velocidad de traza";
  label.style.cssText = "display:block;margin-bottom:7px;";

  const range = document.createElement("input");
  range.type = "range";
  range.id = "traceSpeed";
  range.min = "0";
  range.max = "100";
  range.step = "5";
  range.value = String(traceSpeed);
  range.style.width = "100%";

  const caption = document.createElement("div");
  caption.style.cssText = "display:flex;justify-content:space-between;font-size:12px;opacity:.8;margin-top:4px;";
  caption.innerHTML = "<span>Lenta</span><strong>Rápida</strong>";

  const note = document.createElement("small");
  note.id = "traceSpeedNote";
  note.textContent = "Rapidez de seguimiento del emisor";
  note.style.cssText = "display:block;font-size:11px;opacity:.7;margin-top:5px;";

  wrap.append(label, range, caption, note);
  const sensitivityLabel = settingsPanel.querySelector('label[for="sensitivity"]');
  if (sensitivityLabel) settingsPanel.insertBefore(wrap, sensitivityLabel);
  else settingsPanel.appendChild(wrap);

  try {
    const saved = Number(localStorage.getItem("ivanCapiTraceSpeed"));
    if (Number.isFinite(saved) && saved >= 0 && saved <= 100) {
      traceSpeed = saved;
      range.value = String(saved);
    }
  } catch (error) {}

  range.addEventListener("input", () => {
    traceSpeed = Number(range.value);
    try { localStorage.setItem("ivanCapiTraceSpeed", String(traceSpeed)); } catch (error) {}
    note.textContent = traceSpeed >= 80 ? "Seguimiento muy rápido"
      : traceSpeed >= 55 ? "Seguimiento rápido"
      : traceSpeed >= 30 ? "Seguimiento equilibrado"
      : "Seguimiento suave";
  });
}

function getAnalysisInterval() {
  const ratio = traceSpeed / 100;
  return Math.round(MAX_ANALYSIS_INTERVAL - ratio * (MAX_ANALYSIS_INTERVAL - MIN_ANALYSIS_INTERVAL));
}

function createClearButton() {
  const mainButtons = document.querySelector(".main-buttons");
  if (!mainButtons || document.getElementById("clearButton")) return;

  const button = document.createElement("button");
  button.id = "clearButton";
  button.className = "control-button";
  button.innerHTML = '<span>⌫</span><small>Borrar</small>';
  if (settingsButton) mainButtons.insertBefore(button, settingsButton);
  else mainButtons.appendChild(button);

  button.addEventListener("click", () => {
    clearTrails();
    if (cameraStream && video.readyState >= 2) resetPreviousFrame();
    lastLight = null;
    trackingState = null;
    showMessage("Trazas borradas");
  });
}

/* =========================================================
   LIENZOS Y TAMAÑOS
========================================================= */

function updateAnalysisSize() {
  const ratio = video.videoWidth && video.videoHeight ? video.videoHeight / video.videoWidth : 0.75;
  ANALYSIS_HEIGHT = Math.max(120, Math.round(ANALYSIS_WIDTH * ratio));
  workCanvas.width = ANALYSIS_WIDTH;
  workCanvas.height = ANALYSIS_HEIGHT;
  previousCanvas.width = ANALYSIS_WIDTH;
  previousCanvas.height = ANALYSIS_HEIGHT;
}

function resizeCanvases() {
  const width = Math.max(1, Math.floor(video.clientWidth || window.innerWidth));
  const height = Math.max(1, Math.floor(video.clientHeight || window.innerHeight));

  if (canvas.width === width && canvas.height === height) return;
  if (isRecording) return;

  canvas.width = width;
  canvas.height = height;
  trailCanvas.width = width;
  trailCanvas.height = height;
  recordingCanvas.width = width;
  recordingCanvas.height = height;
  clearTrails();

  // IMPORTANTE: aquí no se captura el fondo. El fondo se captura
  // exclusivamente al iniciar cada grabación.
}

function clearTrails() {
  trailCtx.clearRect(0, 0, trailCanvas.width, trailCanvas.height);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

/* =========================================================
   FONDO FIJO DE LA FOTOGRAFÍA
========================================================= */

function captureFirstFrame() {
  if (!video.videoWidth || !video.videoHeight || !canvas.width || !canvas.height) return;

  const base = document.createElement("canvas");
  base.width = canvas.width;
  base.height = canvas.height;
  base.getContext("2d").drawImage(video, 0, 0, base.width, base.height);
  firstFrame = base;
}

/* =========================================================
   CÁMARA Y EXPOSICIÓN
========================================================= */

// Solo intenta aplicar un modo que el navegador declare compatible.
// No se usa nunca el modo manual porque no configuramos ISO/tiempo.
async function setCameraExposureMode(mode) {
  const track = cameraStream?.getVideoTracks()[0];
  if (!track || !track.getCapabilities || !track.applyConstraints) return false;

  try {
    const capabilities = track.getCapabilities();
    const modes = capabilities.exposureMode || [];
    if (!modes.includes(mode)) return false;

    await track.applyConstraints({
      advanced: [{ exposureMode: mode }]
    });
    return true;
  } catch (error) {
    console.info("Modo de exposición no disponible:", error);
    return false;
  }
}

async function tryLockCameraExposure() {
  return await setCameraExposureMode("locked");
}

async function startCamera() {
  if (cameraStream) return true;

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showMessage("La cámara necesita HTTPS y un navegador compatible.");
    return false;
  }

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1920 },
        height: { ideal: 1080 }
      }
    });

    video.srcObject = cameraStream;
    await video.play();

    if (!video.videoWidth) {
      await new Promise(resolve => {
        video.addEventListener("loadedmetadata", resolve, { once: true });
      });
    }

    updateAnalysisSize();
    resizeCanvases();

    // Al encender la cámara NO se bloquea la exposición.
    // El dispositivo conserva su comportamiento automático.
    firstFrame = null;

    await setupZoom();

    recordingStatus.textContent = "CAMARA ACTIVA";
    setMainButton(false);
    showMessage("Cámara preparada");

    if (!animationId) animationId = requestAnimationFrame(processFrames);
    return true;

  } catch (error) {
    console.error("Error de cámara:", error);
    cameraStream = null;
    recordingStatus.textContent = "SIN CAMARA";
    showMessage("No se pudo activar la cámara. Revisa los permisos.");
    return false;
  }
}

/* =========================================================
   ZOOM
========================================================= */

async function setupZoom() {
  const track = cameraStream?.getVideoTracks()[0];
  if (!track || !zoomControl) return;

  try {
    const capabilities = track.getCapabilities();
    if (capabilities.zoom) {
      zoomCapability = capabilities.zoom;
      zoomControl.min = capabilities.zoom.min;
      zoomControl.max = capabilities.zoom.max;
      zoomControl.step = capabilities.zoom.step || 0.1;
      zoomControl.value = capabilities.zoom.min;
    } else {
      zoomCapability = null;
      zoomControl.min = 1;
      zoomControl.max = 5;
      zoomControl.step = 0.1;
      zoomControl.value = 1;
    }
  } catch (error) {
    zoomCapability = null;
  }
}

zoomControl?.addEventListener("input", async () => {
  if (!cameraStream) return;
  const track = cameraStream.getVideoTracks()[0];

  try {
    if (zoomCapability) {
      await track.applyConstraints({ advanced: [{ zoom: Number(zoomControl.value) }] });
    } else {
      const value = Number(zoomControl.value);
      video.style.transform = `scale(${value})`;
      video.style.transformOrigin = "center center";
      canvas.style.transform = `scale(${value})`;
      canvas.style.transformOrigin = "center center";
      showMessage("Zoom digital");
    }
  } catch (error) {
    console.log("No se pudo aplicar el zoom:", error);
  }
});

/* =========================================================
   REFERENCIA DE LA ESCENA
========================================================= */

function resetPreviousFrame() {
  if (!video.videoWidth) return;
  workCtx.drawImage(video, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  previousCtx.clearRect(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  previousCtx.drawImage(workCanvas, 0, 0);
}

/* =========================================================
   DETECCIÓN DE PUNTOS LUMINOSOS
========================================================= */

function pixelProperties(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  return {
    brightness: max,
    saturation: max === 0 ? 0 : (max - min) / max
  };
}

function findLightCandidates(current, previous) {
  const width = ANALYSIS_WIDTH;
  const height = ANALYSIS_HEIGHT;
  const total = width * height;
  const currentData = current.data;
  const previousData = previous.data;
  const mask = new Uint8Array(total);
  const visited = new Uint8Array(total);

  const sensitivity = Number(sensitivityControl?.value || 90);
  const brightnessThreshold = Math.max(125, Math.min(235, 155 - (sensitivity - 90) * 0.45));
  const speedRatio = traceSpeed / 100;
  const colorDelta = Math.round(16 - speedRatio * 8);
  const whiteDelta = Math.round(24 - speedRatio * 12);

  for (let p = 0, i = 0; p < total; p++, i += 4) {
    const r = currentData[i], g = currentData[i + 1], b = currentData[i + 2];
    const oldR = previousData[i], oldG = previousData[i + 1], oldB = previousData[i + 2];
    const now = pixelProperties(r, g, b);
    const before = pixelProperties(oldR, oldG, oldB);
    const increase = now.brightness - before.brightness;

    const coloredSource = now.brightness >= brightnessThreshold &&
      now.saturation >= 0.30 && increase >= colorDelta;
    const whiteSource = now.brightness >= 232 && increase >= whiteDelta;

    if (coloredSource || whiteSource) mask[p] = 1;
  }

  const candidates = [];
  const queue = new Int32Array(total);

  for (let start = 0; start < total; start++) {
    if (!mask[start] || visited[start]) continue;

    let head = 0, tail = 0;
    queue[tail++] = start;
    visited[start] = 1;

    let area = 0, minX = width, minY = height, maxX = 0, maxY = 0;
    let sumX = 0, sumY = 0, sumR = 0, sumG = 0, sumB = 0;
    let sumBrightness = 0, sumSaturation = 0;

    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = Math.floor(index / width);
      const i = index * 4;
      const r = currentData[i], g = currentData[i + 1], b = currentData[i + 2];
      const props = pixelProperties(r, g, b);

      area++;
      sumX += x; sumY += y; sumR += r; sumG += g; sumB += b;
      sumBrightness += props.brightness;
      sumSaturation += props.saturation;
      minX = Math.min(minX, x); minY = Math.min(minY, y);
      maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);

      const nx = [x - 1, x, x + 1, x - 1, x + 1, x - 1, x, x + 1];
      const ny = [y - 1, y - 1, y - 1, y, y, y + 1, y + 1, y + 1];

      for (let k = 0; k < 8; k++) {
        const xx = nx[k], yy = ny[k];
        if (xx < 0 || xx >= width || yy < 0 || yy >= height) continue;
        const next = yy * width + xx;
        if (mask[next] && !visited[next]) {
          visited[next] = 1;
          queue[tail++] = next;
        }
      }
    }

    const boxWidth = maxX - minX + 1;
    const boxHeight = maxY - minY + 1;
    const boxArea = boxWidth * boxHeight;
    const compactness = area / Math.max(1, boxArea);
    const meanBrightness = sumBrightness / area;
    const meanSaturation = sumSaturation / area;

    if (area > 700 || boxWidth > 65 || boxHeight > 65 || compactness < 0.08) continue;

    const score = meanBrightness * 0.55 + meanSaturation * 95 +
      compactness * 45 - Math.log(area + 1) * 3;

    candidates.push({
      x: sumX / area, y: sumY / area, area,
      width: boxWidth, height: boxHeight,
      r: sumR / area, g: sumG / area, b: sumB / area,
      brightness: meanBrightness, saturation: meanSaturation, score
    });
  }

  return candidates;
}

/* =========================================================
   SEGUIMIENTO DEL EMISOR
========================================================= */

let trackingState = null;

function chooseTrackedLight(candidates, timestamp) {
  if (!candidates.length) {
    if (trackingState && timestamp - trackingState.time > 240) {
      trackingState = null;
      lastLight = null;
      lastLightTime = 0;
    }
    return null;
  }

  if (!trackingState) {
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0];
  }

  const elapsed = Math.max(0, Math.min(120, timestamp - trackingState.time));
  const predictedX = trackingState.x + trackingState.vx * elapsed;
  const predictedY = trackingState.y + trackingState.vy * elapsed;
  const maxDistance = 44 + (traceSpeed / 100) * 38;

  let best = null;
  let bestScore = -Infinity;

  for (const candidate of candidates) {
    const dx = candidate.x - predictedX;
    const dy = candidate.y - predictedY;
    const distance = Math.sqrt(dx * dx + dy * dy);
    if (distance > maxDistance) continue;

    const sizeDifference = Math.abs(
      Math.max(candidate.width, candidate.height) - trackingState.size
    );
    const colorDifference = Math.abs(candidate.r - trackingState.r) +
      Math.abs(candidate.g - trackingState.g) + Math.abs(candidate.b - trackingState.b);
    const score = candidate.score - distance * 1.25 -
      sizeDifference * 0.12 - colorDifference * 0.018;

    if (score > bestScore) {
      bestScore = score;
      best = candidate;
    }
  }

  return best;
}

function drawTrackedLight(light, timestamp) {
  if (!light) return;

  const scaleX = trailCanvas.width / ANALYSIS_WIDTH;
  const scaleY = trailCanvas.height / ANALYSIS_HEIGHT;
  let x = light.x, y = light.y;
  const natural = trailMode?.value === "natural";

  const apparentSize = Math.max(light.width * scaleX, light.height * scaleY);
  const lineWidth = Math.max(1.2, Math.min(10, apparentSize * 0.38));

  let r = light.r, g = light.g, b = light.b;
  if (trackingState) {
    r = trackingState.r * 0.25 + light.r * 0.75;
    g = trackingState.g * 0.25 + light.g * 0.75;
    b = trackingState.b * 0.25 + light.b * 0.75;
  }

  if (trackingState) {
    const alpha = 0.68 + (traceSpeed / 100) * 0.22;
    x = trackingState.x + (light.x - trackingState.x) * alpha;
    y = trackingState.y + (light.y - trackingState.y) * alpha;
  }

  const displayX = x * scaleX;
  const displayY = y * scaleY;
  const color = `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;

  trailCtx.save();
  trailCtx.globalCompositeOperation = "lighter";
  trailCtx.strokeStyle = color;
  trailCtx.fillStyle = color;
  trailCtx.lineWidth = lineWidth;
  trailCtx.lineCap = "round";
  trailCtx.lineJoin = "round";

  // Se dibuja solo si la detección anterior es reciente y está cerca.
  // Así no se inventan segmentos rectos cuando se pierde la fuente.
  if (trackingState) {
    const oldX = trackingState.x * scaleX;
    const oldY = trackingState.y * scaleY;
    const dx = displayX - oldX;
    const dy = displayY - oldY;
    const distance = Math.sqrt(dx * dx + dy * dy);
    const elapsed = timestamp - trackingState.time;
    const maxBridge = Math.min(trailCanvas.width, trailCanvas.height) * 0.12;

    if (elapsed <= 115 && distance <= maxBridge) {
      const steps = Math.min(120, Math.max(1, Math.ceil(distance / Math.max(1.5, lineWidth * 0.4))));
      trailCtx.beginPath();
      trailCtx.moveTo(oldX, oldY);
      for (let i = 1; i <= steps; i++) {
        const progress = i / steps;
        trailCtx.lineTo(oldX + dx * progress, oldY + dy * progress);
      }
      trailCtx.globalAlpha = natural ? 0.82 : 1;
      trailCtx.stroke();
    }
  }

  trailCtx.beginPath();
  trailCtx.arc(displayX, displayY, Math.max(1.4, lineWidth * 0.43), 0, Math.PI * 2);
  trailCtx.globalAlpha = natural ? 0.9 : 1;
  trailCtx.fill();

  trailCtx.beginPath();
  trailCtx.arc(displayX, displayY, Math.max(2, lineWidth * 0.85), 0, Math.PI * 2);
  trailCtx.globalAlpha = natural ? 0.10 : 0.035;
  trailCtx.fill();
  trailCtx.restore();

  let vx = 0, vy = 0;
  if (trackingState) {
    const elapsed = Math.max(1, timestamp - trackingState.time);
    vx = (x - trackingState.x) / elapsed;
    vy = (y - trackingState.y) / elapsed;
  }

  trackingState = {
    x, y, vx, vy,
    size: Math.max(light.width, light.height),
    r, g, b, time: timestamp
  };

  lastLight = { x, y };
  lastLightTime = timestamp;
}

/* =========================================================
   ANÁLISIS DE FOTOGRAMAS Y COMPOSICIÓN
========================================================= */

function detectLightSource(timestamp) {
  if (!isRecording || video.readyState < 2) return;

  workCtx.drawImage(video, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  const current = workCtx.getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  const previous = previousCtx.getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  const candidates = findLightCandidates(current, previous);
  const selected = chooseTrackedLight(candidates, timestamp);

  if (selected) drawTrackedLight(selected, timestamp);

  previousCtx.clearRect(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  previousCtx.drawImage(workCanvas, 0, 0);
}

function drawRecordingFrame() {
  if (!recordingCanvas.width) return;
  recordingCtx.clearRect(0, 0, recordingCanvas.width, recordingCanvas.height);
  recordingCtx.globalCompositeOperation = "source-over";
  recordingCtx.drawImage(video, 0, 0, recordingCanvas.width, recordingCanvas.height);
  recordingCtx.globalCompositeOperation = "lighter";
  recordingCtx.drawImage(trailCanvas, 0, 0);
  recordingCtx.globalCompositeOperation = "source-over";
}

function processFrames(timestamp) {
  if (!cameraStream) return;

  if (video.readyState >= 2) {
    resizeCanvases();

    if (isRecording && timestamp - lastAnalysisTime >= getAnalysisInterval()) {
      detectLightSource(timestamp);
      lastAnalysisTime = timestamp;
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(trailCanvas, 0, 0);

    if (isRecording) drawRecordingFrame();
  }

  animationId = requestAnimationFrame(processFrames);
}

/* =========================================================
   TEMPORIZADOR Y FORMATO DE VÍDEO
========================================================= */

function waitForTimer(seconds) {
  return new Promise(resolve => {
    if (seconds <= 0) return resolve();
    let remaining = seconds;
    showMessage("Comenzamos en " + remaining);
    const timer = setInterval(() => {
      remaining--;
      if (remaining > 0) showMessage("Comenzamos en " + remaining);
      else {
        clearInterval(timer);
        resolve();
      }
    }, 1000);
  });
}

function getVideoFormat() {
  if (!window.MediaRecorder) return "";
  const formats = [
    "video/mp4",
    "video/webm;codecs=vp9",
    "video/webm;codecs=vp8",
    "video/webm"
  ];
  for (const format of formats) {
    if (MediaRecorder.isTypeSupported(format)) return format;
  }
  return "";
}

/* =========================================================
   INICIAR Y DETENER GRABACIÓN
========================================================= */

async function startRecording() {
  if (isRecording || isStarting) return;

  if (!cameraStream) {
    const ready = await startCamera();
    if (!ready) return;
  }

  if (!window.MediaRecorder || !recordingCanvas.captureStream) {
    showMessage("Este navegador no permite grabar el vídeo compuesto.");
    return;
  }

  isStarting = true;
  cameraButton.disabled = true;

  try {
    await waitForTimer(Number(timerControl?.value || 0));
    clearTrails();
    lastLight = null;
    lastLightTime = 0;
    trackingState = null;

    // Antes de medir, solicitamos exposición automática si está disponible.
    await setCameraExposureMode("continuous");

    await new Promise(resolve => {
      showMessage("Midiendo la escena...");
      setTimeout(resolve, 2500);
    });

    // Bloqueo solo al empezar a grabar, nunca al encender la cámara.
    const exposureLocked = await tryLockCameraExposure();
    if (!exposureLocked) {
      console.info("Este dispositivo/navegador no permite bloquear la exposición.");
    }

    // Este es el único momento en que se captura el fondo de la foto.
    captureFirstFrame();
    if (!firstFrame) throw new Error("No se pudo capturar el fondo inicial.");

    resetPreviousFrame();
    await new Promise(resolve => setTimeout(resolve, 250));
    resetPreviousFrame();

    recordedChunks = [];
    const format = getVideoFormat();
    recordingCanvasStream = recordingCanvas.captureStream(20);
    recorder = new MediaRecorder(recordingCanvasStream, format ? { mimeType: format } : {});

    recorder.ondataavailable = event => {
      if (event.data && event.data.size > 0) recordedChunks.push(event.data);
    };
    recorder.onerror = event => {
      console.error("Error de grabación:", event);
      showMessage("Error durante la grabación.");
    };
    recorder.onstop = finishRecording;

    isRecording = true;
    lastAnalysisTime = 0;
    recorder.start(500);

    isStarting = false;
    cameraButton.disabled = false;
    setMainButton(true);
    recordingStatus.textContent = "GRABANDO";
    showMessage("Grabando. Mueve la fuente luminosa.");

  } catch (error) {
    console.error(error);
    isRecording = false;
    isStarting = false;
    cameraButton.disabled = false;
    setMainButton(false);
    await setCameraExposureMode("continuous");
    showMessage("No se pudo iniciar la grabación.");
  }
}

function stopRecording() {
  if (!isRecording || !recorder) return;

  isRecording = false;
  setMainButton(false);
  recordingStatus.textContent = "FINALIZANDO";

  if (recorder.state !== "inactive") recorder.stop();

  if (recordingCanvasStream) {
    recordingCanvasStream.getTracks().forEach(track => track.stop());
    recordingCanvasStream = null;
  }

  // Al terminar, devolvemos la cámara a exposición automática.
  setCameraExposureMode("continuous");

  showMessage("Preparando la toma...");
}

async function finishRecording() {
  const mimeType = recorder?.mimeType || "video/webm";
  pendingVideoBlob = new Blob(recordedChunks, { type: mimeType });
  pendingPhotoBlob = await createFinalPhoto();

  recordingStatus.textContent = "TOMA FINALIZADA";
  createSaveDialog();
  document.getElementById("saveDialog").classList.add("visible");
}

/* =========================================================
   FOTOGRAFÍA FINAL: FONDO INICIAL + ESTELAS
========================================================= */

function createFinalPhoto() {
  return new Promise(resolve => {
    if (!firstFrame) return resolve(null);

    const finalCanvas = document.createElement("canvas");
    finalCanvas.width = firstFrame.width;
    finalCanvas.height = firstFrame.height;
    const finalCtx = finalCanvas.getContext("2d");

    finalCtx.drawImage(firstFrame, 0, 0);
    finalCtx.globalCompositeOperation = "lighter";
    finalCtx.drawImage(trailCanvas, 0, 0);
    finalCtx.globalCompositeOperation = "source-over";

    finalCanvas.toBlob(blob => resolve(blob), "image/jpeg", 0.95);
  });
}

/* =========================================================
   NOMBRES, DESCARGA Y GUARDADO
========================================================= */

function getNextFileNumber() {
  let number = 1;
  try {
    number = Number(localStorage.getItem("ivanCapiFileNumber") || 1);
  } catch (error) {
    number = Date.now() % 100000;
  }
  return number;
}

function reserveNextFileNumber() {
  const number = getNextFileNumber();
  try {
    localStorage.setItem("ivanCapiFileNumber", String(number + 1));
  } catch (error) {
    console.warn("No se pudo guardar el contador:", error);
  }
  return String(number).padStart(3, "0");
}

function downloadFile(blob, filename) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
}

function handleSaveChoice(choice) {
  const dialog = document.getElementById("saveDialog");
  if (dialog) dialog.classList.remove("visible");

  if (choice === "discard") {
    pendingVideoBlob = null;
    pendingPhotoBlob = null;
    showMessage("Toma descartada");
    recordingStatus.textContent = "CAMARA ACTIVA";
    return;
  }

  const number = reserveNextFileNumber();
  const baseName = "Ivan-Capi-" + number;
  const mimeType = pendingVideoBlob?.type || "video/webm";
  const extension = mimeType.includes("mp4") ? "mp4" : "webm";

  if ((choice === "video" || choice === "both") && pendingVideoBlob) {
    downloadFile(pendingVideoBlob, baseName + "." + extension);
  }
  if ((choice === "photo" || choice === "both") && pendingPhotoBlob) {
    downloadFile(pendingPhotoBlob, baseName + ".jpg");
  }

  pendingVideoBlob = null;
  pendingPhotoBlob = null;
  recordingStatus.textContent = "CAMARA ACTIVA";
  showMessage("Archivos preparados: " + baseName);
}

/* =========================================================
   PANEL FN Y RESTO DE CONTROLES
========================================================= */

function openSettingsPanel() {
  if (!settingsPanel) return;
  settingsPanel.classList.remove("hidden");
  settingsPanel.style.removeProperty("display");
  settingsPanel.setAttribute("aria-hidden", "false");
}

function closeSettingsPanel() {
  if (!settingsPanel) return;
  settingsPanel.classList.add("hidden");
  settingsPanel.style.display = "none";
  settingsPanel.setAttribute("aria-hidden", "true");
}

cameraButton?.addEventListener("click", () => {
  if (isRecording) stopRecording();
  else startRecording();
});

if (oldRecordButton) oldRecordButton.style.display = "none";
if (stopButton) stopButton.style.display = "none";
stopButton?.addEventListener("click", stopRecording);

settingsButton?.addEventListener("click", event => {
  event.preventDefault();
  event.stopPropagation();
  openSettingsPanel();
});

closeSettings?.addEventListener("click", event => {
  event.preventDefault();
  event.stopPropagation();
  closeSettingsPanel();
});

galleryButton?.addEventListener("click", () => galleryInput?.click());

galleryInput?.addEventListener("change", event => {
  const files = event.target.files;
  if (files?.length) showMessage(files.length + " archivo(s) seleccionado(s)");
});

window.addEventListener("resize", () => {
  if (cameraStream && !isRecording) {
    updateAnalysisSize();
    resizeCanvases();
  }
});

window.addEventListener("pagehide", () => {
  if (cameraStream) cameraStream.getTracks().forEach(track => track.stop());
});

/* =========================================================
   VALORES VISIBLES DE LOS DESLIZADORES
========================================================= */

function addSliderReadout(sliderId, suffix = "") {
  const slider = document.getElementById(sliderId);
  if (!slider || slider.dataset.readoutReady) return;

  const readout = document.createElement("span");
  readout.className = "slider-readout";

  function updateReadout() {
    readout.textContent = slider.value + suffix;
  }

  slider.insertAdjacentElement("afterend", readout);
  slider.addEventListener("input", updateReadout);
  slider.dataset.readoutReady = "true";
  updateReadout();
}

/* =========================================================
   ARRANQUE
========================================================= */

window.addEventListener("load", () => {
  createClearButton();
  createTraceSpeedControl();
  createSaveDialog();

  addSliderReadout("zoom", "×");
  addSliderReadout("sensitivity");
  addSliderReadout("traceSpeed");

  closeSettingsPanel();
  startCamera();
});

console.log("Iván Capi Lightpainting preparado");
