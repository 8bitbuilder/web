const PREDICT_INTERVAL_MS = 300;
const CONFIDENCE_THRESHOLD = 0.9;
const FLICK_DURATION_MS = 600;
const SORT_COOLDOWN_MS = 2000;
const DEFAULT_SERVO_ANGLES = {
  left: 180,
  center: 90,
  right: 0,
};
const SERVO_POSITION_LABELS = {
  left: "Left",
  center: "Center",
  right: "Right",
};
const CLASS_SERVO_POSITIONS = {
  apple: "right",
  strawberry: "left",
};
const DEFAULT_MODEL_URL = "";
const STORAGE_KEY = "tm_model_url";
const SERVO_ANGLES_KEY = "tiny_sorter_servo_angles";
const LEGACY_SERVO_POSITION_KEYS = {
  left: "up",
  right: "down",
};

let model = null;
let stream = null;
let predictTimer = null;
let isRunning = false;
let isPredicting = false;
let port = null;
let writer = null;
let isConnected = false;
let lastPredictionPosition = null;
let lastSentCommand = null;
let returnTimer = null;
let sortCooldownUntil = 0;
let servoAngles = loadServoAngles();

const textEncoder = new TextEncoder();
const modelUrlInput = document.getElementById("model-url");
const loadModelBtn = document.getElementById("load-model-btn");
const modelStatus = document.getElementById("model-status");
const webcam = document.getElementById("webcam");
const placeholder = document.getElementById("camera-placeholder");
const overlay = document.getElementById("live-overlay");
const liveLabel = document.getElementById("live-label");
const liveConfidence = document.getElementById("live-confidence");
const startBtn = document.getElementById("start-btn");
const stopBtn = document.getElementById("stop-btn");
const statusBadge = document.getElementById("status-badge");
const connectBtn = document.getElementById("connect-btn");
const serialStatus = document.getElementById("serial-status");
const servoPositionButtons = Array.from(
  document.querySelectorAll("[data-servo-position]"),
);
const servoAngleEditors = Array.from(
  document.querySelectorAll("[data-angle-edit]"),
);

function setSerialStatus(text, type = "idle") {
  serialStatus.textContent = text;
  serialStatus.className = `serial-status status-${type}`;
}

function isValidServoAngle(angle) {
  return Number.isInteger(angle) && angle >= 0 && angle <= 180;
}

// Helper functions for name input 

function levenshteinDistance(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);

  for (let i = 1; i <= a.length; i++) {
    let previous = dp[0];
    dp[0] = i;

    for (let j = 1; j <= b.length; j++) {
      const current = dp[j];

      dp[j] = Math.min(
        dp[j] + 1,
        dp[j - 1] + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1)
      );

      previous = current;
    }
  }

  return dp[b.length];
}

function matchClassName(label) {
  const normalized = normalizeClassName(label);
  const validClasses = [
    ...Object.keys(CLASS_SERVO_POSITIONS),
    "nothing",
    "background"
  ];

  let closest = null;
  let smallestDistance = 4;

  for (const validClass of validClasses) {
    const distance = levenshteinDistance(normalized, validClass);

    if (distance < smallestDistance) {
      closest = validClass;
      smallestDistance = distance;
    }
  }

  return closest;
}

function loadServoAngles() {
  try {
    const savedAngles = JSON.parse(localStorage.getItem(SERVO_ANGLES_KEY));
    if (!savedAngles || typeof savedAngles !== "object") {
      return { ...DEFAULT_SERVO_ANGLES };
    }

    return Object.fromEntries(
      Object.entries(DEFAULT_SERVO_ANGLES).map(([position, defaultAngle]) => {
        const legacyPosition = LEGACY_SERVO_POSITION_KEYS[position];
        const savedAngle = Number(
          savedAngles[position] ?? savedAngles[legacyPosition],
        );

        return [
          position,
          isValidServoAngle(savedAngle) ? savedAngle : defaultAngle,
        ];
      }),
    );
  } catch {
    return { ...DEFAULT_SERVO_ANGLES };
  }
}

function saveServoAngles() {
  localStorage.setItem(SERVO_ANGLES_KEY, JSON.stringify(servoAngles));
}

function renderServoAngles() {
  servoAngleEditors.forEach((editor) => {
    const position = editor.dataset.angleEdit;
    editor.textContent = `${servoAngles[position]}\u00B0`;
    editor.title = `Edit ${SERVO_POSITION_LABELS[position]} angle`;
  });

  servoPositionButtons.forEach((button) => {
    const position = button.dataset.servoPosition;
    button.setAttribute(
      "aria-label",
      `Move servo ${SERVO_POSITION_LABELS[position]} to ${servoAngles[position]} degrees`,
    );
  });
}

function setServoButtonState() {
  servoPositionButtons.forEach((button) => {
    button.classList.toggle("is-unavailable", !isConnected);
    button.title = isConnected
      ? ""
      : "Connect Arduino to move the servo. Click a degree value to edit it.";
  });
}

function clearReturnTimer() {
  if (returnTimer !== null) {
    clearTimeout(returnTimer);
    returnTimer = null;
  }
}

function resetSerialConnection(message, type = "idle") {
  clearReturnTimer();

  if (writer) {
    try {
      writer.releaseLock();
    } catch (err) {
      console.warn("Could not release the serial writer:", err);
    }
  }

  writer = null;
  port = null;
  isConnected = false;
  lastPredictionPosition = null;
  lastSentCommand = null;
  sortCooldownUntil = 0;
  connectBtn.textContent = "Connect Arduino";
  connectBtn.disabled = !("serial" in navigator);
  setServoButtonState();
  setSerialStatus(message, type);
}

function formatServoCommand(position) {
  return `${position}:${servoAngles[position]}`;
}

async function sendServoPosition(position, options = {}) {
  if (!isConnected || !writer) return;

  const command = formatServoCommand(position);
  if (!options.force && command === lastSentCommand) return;

  try {
    await writer.write(textEncoder.encode(`${command}\n`));
    lastSentCommand = command;
    console.log(`Servo command: ${command}`);
  } catch (err) {
    console.error("Serial write failed:", err);
    resetSerialConnection(`Arduino disconnected: ${err.message}`, "error");
  }
}

async function connectArduino() {
  connectBtn.disabled = true;
  connectBtn.textContent = "Connecting...";

  try {
    port = await navigator.serial.requestPort();
    await port.open({ baudRate: 9600 });
    writer = port.writable.getWriter();
    isConnected = true;
    lastPredictionPosition = null;
    lastSentCommand = null;
    sortCooldownUntil = 0;
    connectBtn.textContent = "Disconnect Arduino";
    connectBtn.disabled = false;
    setServoButtonState();
    setSerialStatus("Arduino connected at 9600 baud", "ready");
    await sendServoPosition("center");
  } catch (err) {
    console.error("Could not connect to Arduino:", err);
    resetSerialConnection(`Connection failed: ${err.message}`, "error");
  }
}

async function disconnectArduino() {
  clearReturnTimer();
  const activeWriter = writer;
  const activePort = port;
  writer = null;
  port = null;

  isConnected = false;
  connectBtn.disabled = true;
  connectBtn.textContent = "Disconnecting...";
  setServoButtonState();

  try {
    if (activeWriter) {
      try {
        await activeWriter.write(textEncoder.encode(`${formatServoCommand("center")}\n`));
        await activeWriter.close();
      } finally {
        activeWriter.releaseLock();
      }
    }

    if (activePort) {
      await activePort.close();
    }

    resetSerialConnection("Arduino disconnected");
  } catch (err) {
    console.error("Could not close the Arduino port cleanly:", err);
    resetSerialConnection(`Arduino disconnected: ${err.message}`, "error");
  }
}

async function toggleArduinoConnection() {
  if (isConnected) {
    await disconnectArduino();
  } else {
    await connectArduino();
  }
}

function handleSerialDisconnect() {
  resetSerialConnection("Arduino disconnected", "error");
}

function normalizeModelUrl(url) {
  const trimmed = url.trim();
  if (!trimmed) return "";
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

function normalizeClassName(label) {
  return String(label).normalize("NFKC").trim().toLowerCase();
}

async function fetchModelMetadata(baseUrl) {
  const response = await fetch(`${baseUrl}metadata.json`, { cache: "no-store" });
  if (!response.ok) {
    throw new Error(`Could not load metadata.json (${response.status})`);
  }

  const metadata = await response.json();
  if (!Array.isArray(metadata.labels)) {
    throw new Error("metadata.json does not contain class labels");
  }

  return metadata;
}

function tmPredictionsToResults(predictions) {
  return predictions
    .map((prediction) => ({
      label: matchClassName(prediction.className),
      probability: prediction.probability,
      confidence: Math.round(prediction.probability * 10000) / 100,
    }))
    .sort((a, b) => b.probability - a.probability);
}

function setModelStatus(text, type = "idle") {
  modelStatus.textContent = text;
  modelStatus.className = `model-status status-${type}`;
}

function setStatus(text, type = "idle") {
  statusBadge.textContent = text;
  statusBadge.className = `badge badge-${type}`;
}

function predictionToServoPosition(prediction) {
  if (!prediction || prediction.probability < CONFIDENCE_THRESHOLD) {
    return "center";
  }

  const className = normalizeClassName(prediction.label);
  return CLASS_SERVO_POSITIONS[className] ?? "center";
}

async function moveServo(targetPosition) {
  // The original p5 sketch freezes its camera for two seconds after sorting.
  // Here we keep the camera live, but ignore another eject command during the
  // same interval. Neutral commands remain allowed so the next item can reset
  // the classifier latch.
  if (targetPosition !== "center" && Date.now() < sortCooldownUntil) return;

  if (targetPosition === "center" && returnTimer !== null) {
    lastPredictionPosition = "center";
    return;
  }

  // A class must change before it can trigger another flick. This prevents the
  // same object from firing the servo again after the automatic return.
  if (targetPosition === lastPredictionPosition) return;
  lastPredictionPosition = targetPosition;
  clearReturnTimer();

  if (targetPosition === "center") {
    await sendServoPosition("center");
    return;
  }

  await sendServoPosition(targetPosition);
  if (!isConnected) return;
  sortCooldownUntil = Date.now() + SORT_COOLDOWN_MS;

  returnTimer = setTimeout(() => {
    returnTimer = null;
    void sendServoPosition("center");
  }, FLICK_DURATION_MS);
}

function editServoAngle(position) {
  const label = SERVO_POSITION_LABELS[position];
  const nextValue = window.prompt(
    `${label} servo angle (0-180)`,
    String(servoAngles[position]),
  );

  if (nextValue === null) return;

  const trimmedValue = nextValue.trim();
  const angle = Number(trimmedValue);
  if (!trimmedValue || !isValidServoAngle(angle)) {
    setSerialStatus("Enter a whole-number angle from 0 to 180.", "error");
    return;
  }

  servoAngles = {
    ...servoAngles,
    [position]: angle,
  };
  saveServoAngles();
  renderServoAngles();
  setSerialStatus(
    `${label} angle set to ${angle} degrees`,
    isConnected ? "ready" : "idle",
  );
}

async function moveServoToPosition(position) {
  const label = SERVO_POSITION_LABELS[position];
  if (!isConnected) {
    setSerialStatus("Connect the Arduino before moving the servo.", "error");
    return;
  }

  clearReturnTimer();
  lastPredictionPosition = null;
  sortCooldownUntil = 0;
  await sendServoPosition(position, { force: true });
  if (isConnected) {
    setSerialStatus(
      `Servo moved ${label.toLowerCase()} to ${servoAngles[position]} degrees`,
      "ready",
    );
  }
}

async function showLivePrediction(predictions) {
  const top = predictions[0];
  if (!top) return;

  liveLabel.textContent = top.label;
  liveConfidence.textContent = `${top.confidence}%`;
  overlay.classList.remove("hidden");

  if (isConnected) {
    await moveServo(predictionToServoPosition(top));
  }
}

async function loadTeachableMachineModel(url) {
  const baseUrl = normalizeModelUrl(url);
  if (!baseUrl.includes("teachablemachine.withgoogle.com/models/")) {
    const error = new Error("Enter a Teachable Machine model link");
    setModelStatus(error.message, "error");
    throw error;
  }

  loadModelBtn.disabled = true;
  setModelStatus("Loading model...", "loading");

  try {
    const metadata = await fetchModelMetadata(baseUrl);
    const classLabels = metadata.labels.map(matchClassName);
    const normalizedLabels = classLabels;
    const missingClasses = Object.keys(CLASS_SERVO_POSITIONS)
      .filter((requiredClass) => !normalizedLabels.includes(requiredClass));

    if (missingClasses.length) {
      const labelsText = classLabels.join(", ") || "none";
      throw new Error(
        `Model classes must include: ${missingClasses.join(", ")}. Found: ${labelsText}`,
      );
    }

    model = await tmImage.load(`${baseUrl}model.json`, `${baseUrl}metadata.json`);
    localStorage.setItem(STORAGE_KEY, baseUrl);
    modelUrlInput.value = baseUrl;
    const hasEmptyClass = normalizedLabels.includes("nothing") ||
      normalizedLabels.includes("background");
    const labelsText = classLabels.join(", ");
    if (hasEmptyClass) {
      setModelStatus(`Loaded - classes: ${labelsText}`, "ready");
    } else {
      setModelStatus(
        `Loaded - classes: ${labelsText}. Add a "nothing" class for an empty sorter.`,
        "warning",
      );
    }
    startBtn.disabled = false;
    return model;
  } catch (err) {
    model = null;
    startBtn.disabled = true;
    setModelStatus(`Failed to load model: ${err.message}`, "error");
    throw err;
  } finally {
    loadModelBtn.disabled = false;
  }
}

async function predictFrame() {
  if (!model || !isRunning || isPredicting) return;
  isPredicting = true;

  try {
    const raw = await model.predict(webcam, false);
    await showLivePrediction(tmPredictionsToResults(raw));
  } catch (err) {
    console.error("Prediction error:", err);
  } finally {
    isPredicting = false;
  }
}

async function startCamera() {
  if (!model) {
    setModelStatus("Load a model first", "error");
    return;
  }

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 640 }, height: { ideal: 480 } },
      audio: false,
    });

    webcam.srcObject = stream;
    await webcam.play();
    placeholder.classList.add("hidden");
    isRunning = true;
    lastPredictionPosition = null;
    predictTimer = setInterval(() => void predictFrame(), PREDICT_INTERVAL_MS);
    startBtn.disabled = true;
    stopBtn.disabled = false;
    setStatus("Live", "live");
  } catch (err) {
    setStatus(`Camera error: ${err.message}`, "error");
    console.error("Could not start camera:", err);
  }
}

async function stopCamera() {
  isRunning = false;
  clearInterval(predictTimer);
  predictTimer = null;
  clearReturnTimer();

  if (stream) {
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
  }

  webcam.srcObject = null;
  placeholder.classList.remove("hidden");
  overlay.classList.add("hidden");
  startBtn.disabled = !model;
  stopBtn.disabled = true;
  setStatus("Idle", "idle");
  lastPredictionPosition = null;
  sortCooldownUntil = 0;
  await sendServoPosition("center");
}

loadModelBtn.addEventListener("click", async () => {
  try {
    await loadTeachableMachineModel(modelUrlInput.value);
  } catch {
    // loadTeachableMachineModel already displays the error.
  }
});

modelUrlInput.addEventListener("keydown", (event) => {
  if (event.key === "Enter") loadModelBtn.click();
});

startBtn.addEventListener("click", startCamera);
stopBtn.addEventListener("click", stopCamera);
connectBtn.addEventListener("click", toggleArduinoConnection);

servoPositionButtons.forEach((button) => {
  button.addEventListener("click", (event) => {
    const angleEditor = event.target.closest("[data-angle-edit]");
    if (angleEditor) {
      editServoAngle(angleEditor.dataset.angleEdit);
      return;
    }

    void moveServoToPosition(button.dataset.servoPosition);
  });
});

(async function init() {
  renderServoAngles();
  setServoButtonState();

  if (!("serial" in navigator)) {
    connectBtn.disabled = true;
    setSerialStatus("Web Serial requires Chrome or Edge.", "error");
  } else {
    navigator.serial.addEventListener("disconnect", handleSerialDisconnect);
  }

  const initialUrl = localStorage.getItem(STORAGE_KEY) || DEFAULT_MODEL_URL;
  if (!initialUrl) return;

  modelUrlInput.value = initialUrl;
  try {
    await loadTeachableMachineModel(initialUrl);
  } catch {
    // The visible model status explains why the saved model did not load.
  }
})();
