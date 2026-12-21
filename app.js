/* =========================================================
   IVAN CAPI LIGHTPAINTING
   Version 14

   Dos fases separadas para que nada se pierda:

   1) GRABACION (en directo)
      - Se graba el video tal cual lo ve la camara: personas,
        movimiento y luces. No se procesa ningun pixel durante la
        toma, asi que el video es fluido y la escena se ve con su
        exposicion normal (nadie sale a negro).
      - Solo se guarda una foto fija de la escena al empezar
        (foto base) y una referencia de analisis a baja resolucion.

   2) COMPOSICION (despues de parar)
      - Se reproduce el propio video grabado, fotograma a fotograma,
        y se acumula la luz de TODOS los fotogramas con fusion
        "lighten" (maximo por canal), sin sumar ni inventar trazos.
      - La foto final = foto base (sin personas) + esa capa de luz.
========================================================= */

const video = document.getElementById("camera");
const canvas = document.getElementById("lightCanvas");
const ctx = canvas.getContext("2d");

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
let isProcessing = false;
let animationId = null;
let showingResult = false;
let canvasDirty = false;

let zoomCapability = null;
let digitalZoom = 1;

let pendingVideoBlob = null;
let pendingPhotoBlob = null;

let basePhoto = null;      // foto base a resolucion de pantalla
let baseRefData = null;    // foto base a resolucion de analisis

/* Resolucion de analisis: baja para poder procesar todos los
   fotogramas, con el mismo encuadre que la pantalla (cover). */
const ANALYSIS_LONG_SIDE = 512;
let ANALYSIS_WIDTH = 288;
let ANALYSIS_HEIGHT = 512;

const trailCanvas = document.createElement("canvas");
const trailCtx = trailCanvas.getContext("2d");

const workCanvas = document.createElement("canvas");
const workCtx = workCanvas.getContext("2d", { willReadFrequently: true });

const addCanvas = document.createElement("canvas");
const addCtx = addCanvas.getContext("2d");
let addImage = null;

const recordingCanvas = document.createElement("canvas");
const recordingCtx = recordingCanvas.getContext("2d");

let lightMask = null;
let visitedMask = null;
let queue = null;
let buffersReady = false;

let traceSpeed = 75;

/* =========================================================
   ESTILOS
========================================================= */

function installStyles() {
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
  installStyles();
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
  cameraButton.disabled = recording === null;
  cameraButton.innerHTML = recording
    ? '<span>■</span><small>Parar</small>'
    : '<span>●</span><small>Grabar</small>';
  cameraButton.classList.toggle("recording", !!recording);
}

function createTraceSpeedControl() {
  if (!settingsPanel || document.getElementById("traceSpeed")) return;

  const wrap = document.createElement("div");
  wrap.id = "traceSpeedWrap";
  wrap.style.cssText = "margin:14px 0;";

  const label = document.createElement("label");
  label.htmlFor = "traceSpeed";
  label.textContent = "Densidad de traza";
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
  caption.innerHTML = "<span>Suave</span><strong>Densa</strong>";

  const note = document.createElement("small");
  note.id = "traceSpeedNote";
  note.textContent = "Sensibilidad a la luz tenue";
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

  function describe(value) {
    return value >= 80 ? "Capta luces muy tenues"
      : value >= 55 ? "Capta luces tenues"
      : value >= 30 ? "Equilibrado"
      : "Solo luces claras";
  }

  note.textContent = describe(traceSpeed);

  range.addEventListener("input", () => {
    traceSpeed = Number(range.value);
    try { localStorage.setItem("ivanCapiTraceSpeed", String(traceSpeed)); } catch (error) {}
    note.textContent = describe(traceSpeed);
  });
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
    if (isRecording || isProcessing) return;
    clearTrails();
    pendingVideoBlob = null;
    pendingPhotoBlob = null;
    basePhoto = null;
    baseRefData = null;
    showingResult = false;
    canvasDirty = true;
    recordingStatus.textContent = "CAMARA ACTIVA";
    showMessage("Vista limpia");
  });
}

/* =========================================================
   TAMAÑOS Y ENCUADRE (cover + zoom digital)
========================================================= */

function getZoomFactor() {
  return digitalZoom;
}

function ensureAnalysisBuffers(width, height) {
  if (buffersReady && addCanvas.width === width && addCanvas.height === height) return;

  ANALYSIS_WIDTH = width;
  ANALYSIS_HEIGHT = height;

  workCanvas.width = width;
  workCanvas.height = height;

  trailCanvas.width = width;
  trailCanvas.height = height;

  addCanvas.width = width;
  addCanvas.height = height;
  addImage = addCtx.createImageData(width, height);

  const total = width * height;
  lightMask = new Uint8Array(total);
  visitedMask = new Uint8Array(total);
  queue = new Int32Array(total);

  buffersReady = true;
}

function setAnalysisSizeFromDisplay() {
  const w = Math.max(1, canvas.width || window.innerWidth);
  const h = Math.max(1, canvas.height || window.innerHeight);
  const aspect = w / h;

  const aw = aspect >= 1
    ? ANALYSIS_LONG_SIDE
    : Math.max(64, Math.round(ANALYSIS_LONG_SIDE * aspect));
  const ah = aspect >= 1
    ? Math.max(64, Math.round(ANALYSIS_LONG_SIDE / aspect))
    : ANALYSIS_LONG_SIDE;

  ensureAnalysisBuffers(aw, ah);
}

function resizeDisplayCanvas() {
  const width = Math.max(1, Math.floor(video.clientWidth || window.innerWidth));
  const height = Math.max(1, Math.floor(video.clientHeight || window.innerHeight));

  if (canvas.width === width && canvas.height === height && buffersReady) return;
  if (isRecording || isProcessing) return;

  canvas.width = width;
  canvas.height = height;
  recordingCanvas.width = width;
  recordingCanvas.height = height;

  setAnalysisSizeFromDisplay();
  canvasDirty = true;
}

// Dibuja con el mismo encuadre que la vista previa: relleno tipo
// cover + zoom digital centrado.
function drawCover(context, source, sourceWidth, sourceHeight, targetWidth, targetHeight) {
  if (!sourceWidth || !sourceHeight) return;
  const scale = Math.max(targetWidth / sourceWidth, targetHeight / sourceHeight) * getZoomFactor();
  const dw = sourceWidth * scale;
  const dh = sourceHeight * scale;
  context.drawImage(source, (targetWidth - dw) / 2, (targetHeight - dh) / 2, dw, dh);
}

function drawTrailLayer(context, targetWidth, targetHeight) {
  context.save();
  context.globalCompositeOperation = "lighten";
  context.imageSmoothingEnabled = true;
  context.drawImage(trailCanvas, 0, 0, targetWidth, targetHeight);
  context.restore();
}

function clearTrails() {
  if (buffersReady) {
    trailCtx.clearRect(0, 0, trailCanvas.width, trailCanvas.height);
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  canvasDirty = true;
}

/* =========================================================
   FOTO BASE DE LA TOMA
========================================================= */

function captureBase() {
  if (!video.videoWidth || !video.videoHeight) return false;

  const width = Math.max(1, Math.floor(video.clientWidth || window.innerWidth));
  const height = Math.max(1, Math.floor(video.clientHeight || window.innerHeight));

  const base = document.createElement("canvas");
  base.width = width;
  base.height = height;
  const baseCtx = base.getContext("2d");
  baseCtx.fillStyle = "#080d18";
  baseCtx.fillRect(0, 0, width, height);
  drawCover(baseCtx, video, video.videoWidth, video.videoHeight, width, height);

  basePhoto = base;

  // Referencia de analisis: mismo encuadre que la grabacion.
  workCtx.drawImage(video, 0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT);
  baseRefData = workCtx
    .getImageData(0, 0, ANALYSIS_WIDTH, ANALYSIS_HEIGHT)
    .data.slice();

  return true;
}

/* =========================================================
   CÁMARA
========================================================= */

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
        height: { ideal: 1080 },
        frameRate: { ideal: 30 }
      }
    });

    video.srcObject = cameraStream;
    await video.play();

    if (!video.videoWidth) {
      await new Promise(resolve => {
        video.addEventListener("loadedmetadata", resolve, { once: true });
      });
    }

    resizeDisplayCanvas();
    setAnalysisSizeFromDisplay();

    basePhoto = null;
    baseRefData = null;
    showingResult = false;

    await setupZoom();

    const track = cameraStream.getVideoTracks()[0];
    if (track?.getSettings) console.info("Camara:", track.getSettings());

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

  // El zoom queda fijo durante la toma para que el encuadre del
  // video, la foto base y la capa de luz coincidan.
  if (isRecording || isProcessing) {
    showMessage("Zoom fijo durante la toma");
    return;
  }

  const track = cameraStream.getVideoTracks()[0];
  const value = Number(zoomControl.value);

  try {
    if (zoomCapability) {
      await track.applyConstraints({ advanced: [{ zoom: value }] });
      digitalZoom = 1;
      video.style.transform = "";
      showMessage("Zoom óptico");
    } else {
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
   ACUMULACIÓN DE LUZ (Lighten / Live Composite)
========================================================= */

// Compara un fotograma con la foto base y con el anterior y suma
// a la capa de trazas solo la luz nueva, con su color real.
function accumulateSource(source, prevRef) {
  if (!baseRefData || buffersReady === false) return;

  const width = ANALYSIS_WIDTH;
  const height = ANALYSIS_HEIGHT;
  const total = width * height;

  workCtx.drawImage(source, 0, 0, width, height);
  const current = workCtx.getImageData(0, 0, width, height).data;
  const ref = baseRefData;
  const prev = prevRef.data || baseRefData;

  // 1) Salto global de exposicion: se descarta el fotograma para no
  // grabar toda la escena como si fuese luz.
  let shiftSum = 0;
  let shiftCount = 0;
  for (let p = 0, i = 0; p < total; p += 17, i += 68) {
    const b = Math.max(current[i], current[i + 1], current[i + 2]);
    const pb = Math.max(prev[i], prev[i + 1], prev[i + 2]);
    if (b < 110 && pb < 110) {
      shiftSum += b - pb;
      shiftCount++;
    }
  }
  const globalShift = shiftCount ? shiftSum / shiftCount : 0;
  if (Math.abs(globalShift) > 24) {
    prevRef.data = current;
    return;
  }

  const sensitivity = Number(sensitivityControl?.value || 90);
  const normalized = (Math.min(250, Math.max(10, sensitivity)) - 10) / 240;
  const density = traceSpeed / 100;
  const sourceOnly = (captureModeControl?.value || "source") === "source";

  let brightFloor = 236 - normalized * 46;
  let satMin = 0.52 - normalized * 0.22;
  let whiteMin = 232 - normalized * 42;
  let deltaMin = 36 - normalized * 22;

  deltaMin -= density * 8;
  if (deltaMin < 6) deltaMin = 6;

  if (!sourceOnly) {
    brightFloor -= 30;
    satMin = Math.max(0.08, satMin - 0.22);
    whiteMin -= 25;
    deltaMin -= 6;
  }

  lightMask.fill(0);
  visitedMask.fill(0);

  // 2) Píxeles candidatos: más brillantes que la base y que el
  // fotograma anterior.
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

  // 3) Componentes conexas: la luz de un emisor es compacta; las
  // manchas grandes (persona iluminada, pared encendida) se
  // descartan para que no entren en la foto final.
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

    if (tail > maxComponentArea ||
        maxX - minX + 1 > maxBoxX ||
        maxY - minY + 1 > maxBoxY) {
      for (let k = 0; k < tail; k++) lightMask[queue[k]] = 0;
    }
  }

  // 4) Capa de luz de ESTE fotograma, con su color real.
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
    const alpha = Math.min(1, 0.45 + excess / 110);

    out[i] = r;
    out[i + 1] = g;
    out[i + 2] = b;
    out[i + 3] = Math.round(alpha * 255);
    changed = true;
  }

  prevRef.data = current;

  if (!changed) return;

  addCtx.putImageData(addImage, 0, 0);

  // 5) Fusión "Lighten" (máximo por canal): un píxel solo se
  // sustituye si el nuevo es más claro. No se suma luz.
  trailCtx.save();
  trailCtx.globalCompositeOperation = "lighten";
  trailCtx.imageSmoothingEnabled = true;
  trailCtx.drawImage(addCanvas, 0, 0);
  trailCtx.restore();
}

/* =========================================================
   VISTA PREVIA Y GRABACIÓN
========================================================= */

function drawRecordingFrame() {
  if (!recordingCanvas.width || !recordingCanvas.height) return;

  recordingCtx.globalCompositeOperation = "source-over";
  recordingCtx.fillStyle = "#080d18";
  recordingCtx.fillRect(0, 0, recordingCanvas.width, recordingCanvas.height);

  drawCover(
    recordingCtx,
    video,
    video.videoWidth || 1280,
    video.videoHeight || 720,
    recordingCanvas.width,
    recordingCanvas.height
  );
}

function processFrames() {
  if (!cameraStream) return;

  if (video.readyState >= 2) {
    if (isRecording && !isProcessing) {
      drawRecordingFrame();
    } else if (!showingResult && canvasDirty) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvasDirty = false;
    }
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
  if (isRecording || isStarting || isProcessing) return;

  if (!cameraStream) {
    const ready = await startCamera();
    if (!ready) return;
  }

  if (!window.MediaRecorder || !recordingCanvas.captureStream) {
    showMessage("Este navegador no permite grabar vídeo desde la cámara.");
    return;
  }

  isStarting = true;
  cameraButton.disabled = true;

  try {
    await waitForTimer(Number(timerControl?.value || 0));
    await new Promise(resolve => setTimeout(resolve, 250));

    resizeDisplayCanvas();
    setAnalysisSizeFromDisplay();

    clearTrails();
    showingResult = false;

    // Foto base: la escena sin personas, tomada ahora.
    if (!captureBase()) throw new Error("No se pudo capturar la escena inicial.");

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
    drawRecordingFrame();
    recorder.start(1000);

    isStarting = false;
    cameraButton.disabled = false;
    setMainButton(true);
    recordingStatus.textContent = "GRABANDO";
    showMessage("Grabando. Haz el lightpainting y pulsa Parar al terminar.");

  } catch (error) {
    console.error(error);
    isRecording = false;
    isStarting = false;
    cameraButton.disabled = false;
    setMainButton(false);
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

  showMessage("Preparando la toma...");
}

/* =========================================================
   COMPOSICIÓN FUERA DE LÍNEA (fotograma a fotograma)
========================================================= */

async function finishRecording() {
  const mimeType = recorder?.mimeType || "video/webm";
  pendingVideoBlob = new Blob(recordedChunks, { type: mimeType });
  recordedChunks = [];

  isProcessing = true;
  recordingStatus.textContent = "PROCESANDO 0%";
  showMessage("Componiendo la fotografía...");

  try {
    await buildComposite(pendingVideoBlob);
    pendingPhotoBlob = await createFinalPhoto();
    showFinalPreview();
  } catch (error) {
    console.error("Error al componer:", error);
    pendingPhotoBlob = null;
  }

  isProcessing = false;
  recordingStatus.textContent = "TOMA FINALIZADA";
  createSaveDialog();
  document.getElementById("saveDialog").classList.add("visible");
}

// Reproduce el propio video grabado y acumula todos sus fotogramas.
function buildComposite(blob) {
  return new Promise(resolve => {
    const url = URL.createObjectURL(blob);
    const hidden = document.createElement("video");
    hidden.muted = true;
    hidden.playsInline = true;
    hidden.preload = "auto";
    hidden.src = url;
    hidden.style.cssText = "position:fixed;left:-9999px;top:0;width:2px;height:2px;opacity:0;pointer-events:none;";
    document.body.appendChild(hidden);

    const prevRef = { data: baseRefData ? baseRefData.slice() : null };
    let done = false;
    let fallbackTimer = null;

    function finish() {
      if (done) return;
      done = true;
      if (fallbackTimer) clearInterval(fallbackTimer);
      hidden.pause();
      hidden.removeAttribute("src");
      hidden.load();
      hidden.remove();
      URL.revokeObjectURL(url);
      resolve();
    }

    hidden.addEventListener("ended", finish, { once: true });
    hidden.addEventListener("error", finish, { once: true });

    function step() {
      if (done) return;
      accumulateSource(hidden, prevRef);
      const pct = hidden.duration
        ? Math.min(100, Math.round(hidden.currentTime / hidden.duration * 100))
        : 0;
      recordingStatus.textContent = "PROCESANDO " + pct + "%";
      if (!hidden.ended) hidden.requestVideoFrameCallback(step);
    }

    function start() {
      if ("requestVideoFrameCallback" in HTMLVideoElement.prototype) {
        hidden.requestVideoFrameCallback(step);
      } else {
        fallbackTimer = setInterval(() => {
          if (done || hidden.ended) return;
          accumulateSource(hidden, prevRef);
          const pct = hidden.duration
            ? Math.min(100, Math.round(hidden.currentTime / hidden.duration * 100))
            : 0;
          recordingStatus.textContent = "PROCESANDO " + pct + "%";
        }, 33);
      }

      hidden.play().catch(() => finish());
    }

    if (hidden.readyState >= 1) start();
    else hidden.addEventListener("loadedmetadata", start, { once: true });
  });
}

/* =========================================================
   FOTOGRAFÍA FINAL: FOTO BASE + TRAZAS (sin personas)
========================================================= */

function composeFinalCanvas() {
  if (!basePhoto) return null;

  const finalCanvas = document.createElement("canvas");
  finalCanvas.width = basePhoto.width;
  finalCanvas.height = basePhoto.height;
  const finalCtx = finalCanvas.getContext("2d");

  finalCtx.drawImage(basePhoto, 0, 0);

  finalCtx.save();
  finalCtx.globalCompositeOperation = "lighten";
  finalCtx.imageSmoothingEnabled = true;
  finalCtx.drawImage(trailCanvas, 0, 0, finalCanvas.width, finalCanvas.height);
  finalCtx.restore();

  return finalCanvas;
}

function createFinalPhoto() {
  return new Promise(resolve => {
    const finalCanvas = composeFinalCanvas();
    if (!finalCanvas) return resolve(null);
    finalCanvas.toBlob(blob => resolve(blob), "image/jpeg", 0.95);
  });
}

function showFinalPreview() {
  const finalCanvas = composeFinalCanvas();
  if (!finalCanvas) return;

  if (canvas.width !== finalCanvas.width || canvas.height !== finalCanvas.height) {
    canvas.width = finalCanvas.width;
    canvas.height = finalCanvas.height;
  }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(finalCanvas, 0, 0);

  showingResult = true;
  canvasDirty = false;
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
    clearTrails();
    basePhoto = null;
    baseRefData = null;
    showingResult = false;
    canvasDirty = true;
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
  if (isProcessing) return;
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
  if (!cameraStream || isRecording || isProcessing) return;
  resizeDisplayCanvas();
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

console.log("Iván Capi Lightpainting preparado (v14)");
