/* =========================================================
   IVAN CAPI LIGHTPAINTING
   Seguimiento luminoso real sobre fondo fijo
   - Fondo fijo: la persona que se mueve no queda registrada
   - Trazas reales: se acumulan los píxeles luminosos con su
     color y textura, fotograma a fotograma, sin quemar
   - Solo se captura luz: hacen falta brillo alto, aumento
     respecto al fondo y forma compacta (fuente de luz)
   - Vídeo y fotografía final con el fondo inicial + trazas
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
const captureModeControl = document.getElementById("captureMode");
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
let digitalZoom = 1;

let lastAnalysisTime = 0;

let pendingVideoBlob = null;
let pendingPhotoBlob = null;

/* Lienzos de trabajo */
const trailCanvas = document.createElement("canvas");
const trailCtx = trailCanvas.getContext("2d");

const recordingCanvas = document.createElement("canvas");
const recordingCtx = recordingCanvas.getContext("2d");

const workCanvas = document.createElement("canvas");
const workCtx = workCanvas.getContext("2d", { willReadFrequently: true });

/* Capa de luz nueva de cada fotograma (resolución de análisis) */
const addCanvas = document.createElement("canvas");
const addCtx = addCanvas.getContext("2d");
let addImage = null;

/* Referencia fija del fondo (resolución de análisis) */
let referenceData = null;

/* Fotograma anterior del análisis (resolución de análisis) */
let previousData = null;

/* Buffers reutilizables del análisis */
let lightMask = new Uint8Array(0);
let visitedMask = new Uint8Array(0);
let queue = new Int32Array(0);

const ANALYSIS_LONG_SIDE = 1080;
let ANALYSIS_WIDTH = 360;
let ANALYSIS_HEIGHT = 300;

let traceSpeed = 75;
const MIN_ANALYSIS_INTERVAL = 35;
const MAX_ANALYSIS_INTERVAL = 120;

/* =========================================================
   PANEL DE GUARDADO Y ESTILOS DEL PANEL FN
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

    /* Panel FN: cierre siempre visible y sin tapar los botones */
    #settingsPanel {
      max-height: calc(100% - 190px);
      top: calc(50% - 40px);
    }
    #settingsPanel #closeSettings {
      position: sticky;
      bottom: -22px;
      z-index: 2;
      margin-top: 18px;
    }
  `;
  document.head.appendChild(style);
}

/* =========================================================
   PANEL DE GUARDADO
========================================================= */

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
    showMessage("Trazas borradas");
  });
}

/* =========================================================
   LIENZOS, TAMAÑOS Y MAPEO (object-fit: cover)
========================================================= */

function getZoomFactor() {
  return zoomCapability ? 1 : digitalZoom;
}

// Dibuja una fuente (vídeo o foto) con el mismo encuadre que la vista
// previa: cover + zoom digital centrado.
function drawCover(context, source, sourceWidth, sourceHeight, targetWidth, targetHeight) {
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight) * getZoomFactor();
  const dw = sourceWidth * scale;
  const dh = sourceHeight * scale;
  context.drawImage(source, (targetWidth - dw) / 2, (targetHeight - dh) / 2, dw, dh);
}

// Transformación de la capa de análisis al lienzo de la vista.
function getAnalysisTransform() {
  const cw = canvas.width;
  const ch = canvas.height;
  const scale = Math.max(cw / ANALYSIS_WIDTH, ch / ANALYSIS_HEIGHT) * getZoomFactor();
  const dw = ANALYSIS_WIDTH * scale;
  const dh = ANALYSIS_HEIGHT * scale;
  return { dx: (cw - dw) / 2, dy: (ch - dh) / 2, dw, dh };
}

function updateAnalysisSize() {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh) return;

  const scale = ANALYSIS_LONG_SIDE / Math.max(vw, vh);
  ANALYSIS_WIDTH = Math.max(64, Math.round(vw * scale));
  ANALYSIS_HEIGHT = Math.max(64, Math.round(vh * scale));

  workCanvas.width = ANALYSIS_WIDTH;
  workCanvas.height = ANALYSIS_HEIGHT;

  addCanvas.width = ANALYSIS_WIDTH;
  addCanvas.height = ANALYSIS_HEIGHT;
  addImage = addCtx.createImageData(ANALYSIS_WIDTH, ANALYSIS_HEIGHT);

  const total = ANALYSIS_WIDTH * ANALYSIS_HEIGHT;
  lightMask = new Uint8Array(total);
  visitedMask = new Uint8Array(total);
  queue = new Int32Array(total);

  referenceData = null;
  previousData = null;
}

function resizeCanvases() {
  const width = Math.max(1, Math.floor(video.clientWidth || window.innerWidth));
  const height = Math.max(1, Math.floor(video.clientHeight || window.innerHeight));

  if (canvas.width === width && canvas.height === height) return;
  if (isRecording || pendingVideoBlob || pendingPhotoBlob) return;

  canvas.width = width;
  canvas.height = height;
  trailCanvas.width = width;
  trailCanvas.height = height;
  recordingCanvas.width = width;
  recordingCanvas.height = height;
  clearTrails();

  // El fondo se captura exclusivamente al iniciar cada grabación.
}

function clearTrails() {
  trailCtx.clearRect(0, 0, trailCanvas.width, trailCanvas.height);
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (addCanvas.width && addCanvas.height) {
    addCtx.clearRect(0, 0, addCanvas.width, addCanvas.height);
  }
}

/* =========================================================
   FONDO FIJO DE LA TOMA
========================================================= */

function captureFirstFrame() {
  if (!video.videoWidth || !video.videoHeight || !canvas.width || !canvas.height) return;

  const base = document.createElement("canvas");
  base.width = canvas.width;
  base.height = canvas.height;
  drawCover(
    base.getContext("2d"),
    video,
    video.videoWidth,
    video.videoHeight,
    base.width,
    base.height
  );
  firstFrame = base;
}

// Referencia del fondo y primer fotograma de comparación.
function captureReference() {
  if (!video.videoWidth) return;
  workCtx.drawImage(video, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  referenceData = workCtx
    .getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT)
    .data.slice();
  previousData = referenceData.slice();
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
    firstFrame = null;
    referenceData = null;
    previousData = null;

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
      digitalZoom = 1;
    } else {
      zoomCapability = null;
      zoomControl.min = 1;
      zoomControl.max = 5;
      zoomControl.step = 0.1;
      zoomControl.value = 1;
      digitalZoom = 1;
    }
  } catch (error) {
    zoomCapability = null;
  }
}

zoomControl?.addEventListener("input", async () => {
  if (!cameraStream) return;
  const track = cameraStream.getVideoTracks()[0];
  const value = Number(zoomControl.value);

  try {
    if (zoomCapability) {
      await track.applyConstraints({ advanced: [{ zoom: value }] });
      digitalZoom = 1;
      video.style.transform = "";
      showMessage("Zoom óptico");
    } else {
      // El zoom digital solo afecta a la vista previa (el vídeo lo dibuja
      // drawCover con el mismo factor para que todo encaje).
      digitalZoom = value;
      video.style.transform = `scale(${value})`;
      video.style.transformOrigin = "center center";
      showMessage("Zoom digital");
    }
  } catch (error) {
    console.log("No se pudo aplicar el zoom:", error);
  }
});

/* =========================================================
   DETECCIÓN Y ACUMULACIÓN DE LUZ REAL
========================================================= */

function accumulateLight() {
  if (!referenceData || video.readyState < 2) return;

  const width = ANALYSIS_WIDTH;
  const height = ANALYSIS_HEIGHT;
  const total = width * height;

  workCtx.drawImage(video, 0, 0, width, height);
  const current = workCtx.getImageData(0, 0, width, height).data;
  const ref = referenceData;
  const prev = previousData || referenceData;

  // 1) Cambio global de exposición: si el brillo del fondo cambia de
  // golpe (automático de la cámara), este fotograma se descarta. Si no,
  // toda la escena parecería "luz nueva" y se grabaría la persona.
  let shiftSum = 0;
  let shiftCount = 0;
  for (let p = 0, i = 0; p < total; p += 13, i += 52) {
    const b = Math.max(current[i], current[i + 1], current[i + 2]);
    const pb = Math.max(prev[i], prev[i + 1], prev[i + 2]);
    if (b < 110 && pb < 110) {
      shiftSum += b - pb;
      shiftCount++;
    }
  }
  const globalShift = shiftCount ? shiftSum / shiftCount : 0;
  if (Math.abs(globalShift) > 9) {
    previousData = current.slice();
    return;
  }

  const sensitivity = Number(sensitivityControl?.value || 90);
  const normalized = (Math.min(250, Math.max(10, sensitivity)) - 10) / 240;
  const sourceOnly = (captureModeControl?.value || "source") === "source";

  // 2) Umbrales. "Solo fuente luminosa" exige brillo alto y color
  // saturado o blanco quemado: la piel, la ropa o una pared iluminada
  // no llegan a estos valores.
  let brightFloor = 236 - normalized * 46;   // 236 -> 190
  let satMin = 0.52 - normalized * 0.22;     // 0.52 -> 0.30
  let whiteMin = 232 - normalized * 42;      // 232 -> 190
  let deltaMin = 36 - normalized * 22;       // 36 -> 14

  if (!sourceOnly) {
    brightFloor -= 30;
    satMin = Math.max(0.08, satMin - 0.22);
    whiteMin -= 25;
    deltaMin -= 6;
  }

  lightMask.fill(0);
  visitedMask.fill(0);

  // 3) Máscara de píxeles candidatos: brillantes, con aumento real
  // respecto al fondo o al fotograma anterior, y con color de luz.
  for (let p = 0, i = 0; p < total; p++, i += 4) {
    const r = current[i];
    const g = current[i + 1];
    const b = current[i + 2];
    const brightness = Math.max(r, g, b);
    if (brightness < brightFloor) continue;

    const refB = Math.max(ref[i], ref[i + 1], ref[i + 2]);
    const prevB = Math.max(prev[i], prev[i + 1], prev[i + 2]);
    const excess = Math.max(brightness - refB, brightness - prevB);
    if (excess < deltaMin) continue;

    const minChannel = Math.min(r, g, b);
    const saturation = brightness === 0 ? 0 : (brightness - minChannel) / brightness;
    if (saturation < satMin && minChannel < whiteMin) continue;

    lightMask[p] = 1;
  }

  // 4) Componentes conexas: la luz de un emisor es compacta. Una zona
  // grande (persona iluminada, pared encendida, cambio de luz) se
  // descarta entera.
  const maxComponentArea = Math.round(total * 0.06);
  const maxBoxX = Math.round(width * 0.75);
  const maxBoxY = Math.round(height * 0.75);

  for (let start = 0; start < total; start++) {
    if (!lightMask[start] || visitedMask[start]) continue;

    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visitedMask[start] = 1;

    let minX = width, minY = height, maxX = 0, maxY = 0;

    while (head < tail) {
      const index = queue[head++];
      const x = index % width;
      const y = (index - x) / width;

      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const xx = x + dx;
          if (xx < 0 || xx >= width) continue;
          const next = yy * width + xx;
          if (lightMask[next] && !visitedMask[next]) {
            visitedMask[next] = 1;
            queue[tail++] = next;
          }
        }
      }
    }

    const area = tail;
    const boxWidth = maxX - minX + 1;
    const boxHeight = maxY - minY + 1;

    if (area > maxComponentArea || boxWidth > maxBoxX || boxHeight > maxBoxY) {
      for (let k = 0; k < tail; k++) lightMask[queue[k]] = 0;
    }
  }

  // 5) Capa de luz del fotograma: alfa suave según la intensidad real,
  // color real de la cámara (textura y grosor auténticos).
  const out = addImage.data;
  let changed = false;

  for (let p = 0, i = 0; p < total; p++, i += 4) {
    out[i + 3] = 0;
    if (!lightMask[p]) continue;

    const r = current[i];
    const g = current[i + 1];
    const b = current[i + 2];
    const brightness = Math.max(r, g, b);
    const refB = Math.max(ref[i], ref[i + 1], ref[i + 2]);
    const prevB = Math.max(prev[i], prev[i + 1], prev[i + 2]);
    const excess = Math.max(brightness - refB, brightness - prevB);

    // Alfa contenido (0.16–0.55): la luz se va sumando fotograma a
    // fotograma sin saturar. Un píxel aislado deja una huella tenue y
    // el borde queda suave.
    const alpha = Math.max(0.16, Math.min(0.55, 0.16 + excess / 190));

    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = Math.round(alpha * 255);
    changed = true;
  }

  previousData = current.slice();

  if (!changed) return;

  addCtx.putImageData(addImage, 0, 0);

  // 6) Acumulación con "source-over": conserva el color real y la
  // textura, y no quema las zonas donde la luz pasa varias veces.
  const t = getAnalysisTransform();
  trailCtx.save();
  trailCtx.globalCompositeOperation = "source-over";
  trailCtx.imageSmoothingEnabled = true;
  trailCtx.drawImage(addCanvas, t.dx, t.dy, t.dw, t.dh);
  trailCtx.restore();
}

/* =========================================================
   COMPOSICIÓN DE FOTOGRAMAS
========================================================= */

function drawRecordingFrame() {
  if (!recordingCanvas.width || !firstFrame) return;

  recordingCtx.globalCompositeOperation = "source-over";
  recordingCtx.fillStyle = "#080d18";
  recordingCtx.fillRect(0, 0, recordingCanvas.width, recordingCanvas.height);

  // Fondo fijo: la persona que entra en escena NO aparece.
  recordingCtx.drawImage(
    firstFrame,
    0, 0,
    recordingCanvas.width,
    recordingCanvas.height
  );

  // Trazas acumuladas (sin modo aditivo: no queman los colores)
  recordingCtx.globalCompositeOperation = "source-over";
  recordingCtx.drawImage(trailCanvas, 0, 0);
}

function processFrames(timestamp) {
  if (!cameraStream) return;

  if (video.readyState >= 2) {
    resizeCanvases();

    if (isRecording && timestamp - lastAnalysisTime >= getAnalysisInterval()) {
      accumulateLight();
      lastAnalysisTime = timestamp;
    }

    // Vista previa: solo las trazas (encima del vídeo en directo)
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

    await new Promise(resolve => setTimeout(resolve, 300));

    clearTrails();

    // Momento único de captura del fondo de la toma.
    captureFirstFrame();
    if (!firstFrame) throw new Error("No se pudo capturar el fondo inicial.");

    // Referencia de luz a resolución de análisis.
    captureReference();

    recordedChunks = [];
    const format = getVideoFormat();
    recordingCanvasStream = recordingCanvas.captureStream(30);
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
   FOTOGRAFÍA FINAL: FONDO INICIAL + TODAS LAS TRAZAS
========================================================= */

function createFinalPhoto() {
  return new Promise(resolve => {
    if (!firstFrame) return resolve(null);

    const finalCanvas = document.createElement("canvas");
    finalCanvas.width = firstFrame.width;
    finalCanvas.height = firstFrame.height;
    const finalCtx = finalCanvas.getContext("2d");

    finalCtx.drawImage(firstFrame, 0, 0);
    finalCtx.globalCompositeOperation = "source-over";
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

let settingsBackdrop = null;

function ensureSettingsBackdrop() {
  if (settingsBackdrop) return settingsBackdrop;

  settingsBackdrop = document.createElement("div");
  settingsBackdrop.id = "settingsBackdrop";
  settingsBackdrop.style.cssText =
    "position:absolute;inset:0;z-index:9;background:rgba(0,0,0,.35);display:none;";
  settingsBackdrop.addEventListener("click", closeSettingsPanel);

  const app = document.getElementById("app") || document.body;
  app.appendChild(settingsBackdrop);
  return settingsBackdrop;
}

function openSettingsPanel() {
  if (!settingsPanel) return;
  ensureSettingsBackdrop();
  settingsPanel.classList.remove("hidden");
  settingsPanel.style.removeProperty("display");
  settingsPanel.setAttribute("aria-hidden", "false");
  settingsBackdrop.style.display = "block";
}

function closeSettingsPanel() {
  if (!settingsPanel) return;
  settingsPanel.classList.add("hidden");
  settingsPanel.style.display = "none";
  settingsPanel.setAttribute("aria-hidden", "true");
  if (settingsBackdrop) settingsBackdrop.style.display = "none";
}

function toggleSettingsPanel() {
  if (!settingsPanel) return;
  if (settingsPanel.classList.contains("hidden") || settingsPanel.style.display === "none") {
    openSettingsPanel();
  } else {
    closeSettingsPanel();
  }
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
  toggleSettingsPanel();
});

closeSettings?.addEventListener("click", event => {
  event.preventDefault();
  event.stopPropagation();
  closeSettingsPanel();
});

window.addEventListener("keydown", event => {
  if (event.key === "Escape") closeSettingsPanel();
});

galleryButton?.addEventListener("click", () => galleryInput?.click());

galleryInput?.addEventListener("change", event => {
  const files = event.target.files;
  if (files?.length) showMessage(files.length + " archivo(s) seleccionado(s)");
});

window.addEventListener("resize", () => {
  if (!cameraStream || isRecording || pendingVideoBlob || pendingPhotoBlob) return;
  updateAnalysisSize();
  resizeCanvases();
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

