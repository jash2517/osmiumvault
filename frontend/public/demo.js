"use strict";

// Browser helpers shared by the Next.js page and the offline HTML build.

function selectElement(selector) {
  return document.querySelector(selector);
}

function selectElements(selector) {
  return Array.from(document.querySelectorAll(selector));
}

function elementById(id) {
  return document.getElementById(id);
}

function clampProgress(value) {
  return Math.min(1, Math.max(0, value));
}

const PI = Math.PI;
const reducedMotion = matchMedia("(prefers-reduced-motion:reduce)");
const orbitCanvas = selectElement(".sky");
const bridgeCanvas = elementById("wave");
const bridgeImage = new Image();
bridgeImage.src = new URL(
  "bridge.webp",
  document.currentScript.src || location.href,
).href;

// Sample data. The first scenario drives the cube, bridge and capture walkthrough.
const layerNames = [
  "Project",
  "Knowledge",
  "Progress",
  "Next task",
  "Preferences",
  "Access",
];
const layerIcons = ["◇", "▤", "✓", "→", "✧", "⊙"];
const layerColors = [
  "#98ddf4",
  "#dde5ec",
  "#9cd9c1",
  "#e7c29b",
  "#c1b7e6",
  "#a8bfce",
];
const assistantNames = ["GPT", "Claude", "Gemini", "Coding agent", "Local AI"];
const collectionNames = ["Projects", "Preferences", "Private"];
const scenarios = [
  {
    name: "Development",
    question: "Continue building my project.",
    withoutMemory:
      "Which app are you building? What’s finished, and what should we work on next?",
    facts: [
      "AI Study Assistant",
      "Turn PDFs into flashcards and quizzes",
      "PDF upload and summarization complete",
      "Generate quizzes next",
      "Clean code and step-by-step explanations",
    ],
    withMemory:
      "Let’s generate a quiz from a PDF summary. I’ll walk through the code one step at a time.",
  },
  {
    name: "Study",
    question: "Continue my lesson.",
    withoutMemory: "What subject and topic are you studying?",
    facts: ["Java", "Arrays complete", "Learn hash maps next"],
    withMemory:
      "Let’s connect a key to a value. Flip the card to check your answer.",
  },
  {
    name: "Research",
    question: "Compare my options.",
    withoutMemory: "Which options and criteria?",
    facts: ["Compare keyword and semantic search", "Focus on relevance"],
    withMemory: "Try each search method for the query “cheap travel”.",
  },
  {
    name: "Writing",
    question: "Draft the opening.",
    withoutMemory: "What’s the topic and tone?",
    facts: ["Student newsletter", "Friendly coding club invitation"],
    withMemory: "Here’s a friendly invitation for the student newsletter.",
  },
  {
    name: "Freelance",
    question: "Plan the revision.",
    withoutMemory: "What did the client approve?",
    facts: ["Homepage approved", "Improve mobile checkout"],
    withMemory: "Keep the homepage intact and check the mobile purchase flow.",
  },
  {
    name: "Productivity",
    question: "Plan my morning.",
    withoutMemory: "When are you free?",
    facts: ["Free from 9 to 11", "Finish project outline"],
    withMemory: "Use the first hour to draft and the second to revise.",
  },
  {
    name: "Custom",
    question: "Continue where we left off.",
    withoutMemory: "What should I know?",
    facts: [],
    withMemory: "",
  },
];
const CUSTOM_SCENARIO = scenarios.findIndex(
  (example) => example.name === "Custom",
);

// Session-only state. resetDemo rebuilds the sample vault on each page load.
let memories;
let permissions;
let activityLog;
let sourceAssistant;
let destinationAssistant;
let scenarioIndex;
let tourStep;
let tourDrafts;
let lastMemoryId;
let comparisonIndex = 0;
let comparisonVersion = 0;
let memoryEnabled;
let storyDrafts;
let customConversation;
let contextQuery;
let capsulePaused = false;

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function layerStyle(index) {
  return `style="--t:${layerColors[index % layerColors.length]}"`;
}

function activeMemories(index) {
  return memories.filter(
    (memory) => memory.scenarioIndex === index && !memory.deleted,
  );
}

function canReadMemory(memory, assistant) {
  return (
    permissions[assistant][memory.collectionIndex].read &&
    !memory.blockedAssistants.includes(assistant)
  );
}

function readableMemories(index, assistant) {
  return activeMemories(index).filter((memory) =>
    canReadMemory(memory, assistant),
  );
}

function logActivity(message) {
  activityLog.unshift(`${new Date().toLocaleTimeString()} · ${message}`);
}

function getLayerIndex(exampleIndex, index) {
  // The main example uses all five content layers. Other examples omit Knowledge.
  const order = exampleIndex === 0 ? [0, 1, 2, 3, 4] : [0, 2, 3, 4];
  return order[index % order.length];
}

function createDrafts(exampleIndex) {
  return scenarios[exampleIndex].facts.map((text, index) => ({
    text,
    layerIndex: getLayerIndex(exampleIndex, index),
    collectionIndex: getLayerIndex(exampleIndex, index) === 4 ? 1 : 0,
    selected: true,
  }));
}

function createMemory(candidate, exampleIndex, assistant) {
  return {
    ...candidate,
    scenarioIndex: exampleIndex,
    source: assistant,
    id: ++lastMemoryId,
    deleted: false,
    blockedAssistants: [],
    history: [candidate.text],
  };
}

function createTabs(container, labels, onSelect) {
  labels.forEach((name, index) => {
    const button = document.createElement("button");
    button.textContent = name;
    button.onclick = () => onSelect(index);
    container.append(button);
  });
}

// Cube controls. Match each engraving by name so decorative slabs never shift the selected layer.
let selectedLayer = -1;
let hoveredLayer = -1;
createTabs(elementById("layers"), layerNames, (index) => {
  selectedLayer = index;
  renderScene();
});
selectElements("#layers button").forEach((button, index) => {
  button.onfocus = () => {
    selectedLayer = index;
    renderScene();
  };
  button.onmouseenter = () => {
    hoveredLayer = index;
    renderScene();
  };
  button.onmouseleave = () => {
    hoveredLayer = -1;
    renderScene();
  };
});
const cubeSlabs = selectElements(".slab");
const layerButtons = selectElements("#layers button");
const memoryLayers = layerNames.map((name, index) => {
  const slab = cubeSlabs.find((node) => node.dataset.layer === name);
  slab.querySelector(".etch").textContent =
    `${layerIcons[index]} ${name.toUpperCase()}`;
  slab.querySelector(".etch").append(slab.querySelector(".laserOrigin"));
  return slab;
});

function scrollProgress(section) {
  const bounds = section.getBoundingClientRect();
  return reducedMotion.matches
    ? 0.5
    : clampProgress(
        (selectElement("header").offsetHeight - bounds.top) /
          Math.max(1, bounds.height - selectElement(".pin").offsetHeight),
      );
}

// Canvas scenes. Scale the backing bitmap while keeping drawing coordinates in CSS pixels.

function prepareCanvas(canvas, width, height) {
  const pixelRatio = Math.min(2, devicePixelRatio);
  if (
    canvas.width !== Math.round(width * pixelRatio) ||
    canvas.height !== Math.round(height * pixelRatio)
  ) {
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
  }
  const context = canvas.getContext("2d");
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.clearRect(0, 0, width, height);
  return context;
}

function drawGlow(context, x, y, radius, color) {
  const gradient = context.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, "transparent");
  context.fillStyle = gradient;
  context.fillRect(x - radius, y - radius, 2 * radius, 2 * radius);
}

function drawDot(context, x, y, radius, color) {
  context.fillStyle = color;
  context.beginPath();
  context.arc(x, y, radius, 0, 2 * PI);
  context.fill();
}

// Paint the metallic texture once and reuse it on each orbit frame.
const sphereCanvas = document.createElement("canvas");
sphereCanvas.width = sphereCanvas.height = 800;
const sphereContext = sphereCanvas.getContext("2d");
sphereContext.translate(400, 400);
const metalGradient = sphereContext.createRadialGradient(
  -168,
  -205,
  4,
  0,
  0,
  383,
);
[
  "#f7ffff",
  "#8cabc4",
  "#344454",
  "#122132",
  "#04090f",
  "#163143",
  "#97e3ff",
].forEach((c, index) =>
  metalGradient.addColorStop([0, 0.21, 0.41, 0.58, 0.81, 0.96, 1][index], c),
);
drawDot(sphereContext, 0, 0, 382, metalGradient);
sphereContext.save();
sphereContext.beginPath();
sphereContext.arc(0, 0, 382, 0, 7);
sphereContext.clip();
sphereContext.rotate(-0.37);
for (let index = -380; index <= 380; index += 4) {
  const assistant = Math.sqrt(382 ** 2 - index * index);
  sphereContext.beginPath();
  sphereContext.ellipse(0, index * 0.92, assistant, assistant * 0.39, 0, 0, PI);
  sphereContext.strokeStyle = index % 36 ? "#c5eaff45" : "#03070c";
  sphereContext.lineWidth = index % 36 ? 1 : 6;
  sphereContext.stroke();
}
for (let j = 0; j < 13500; j++) {
  const x = Math.sin(j * 189.25) * 385;
  const y = Math.sin(j * 34.102) * 385;
  sphereContext.fillStyle = j % 17 ? "#d5edff35" : "#9bfaff";
  sphereContext.fillRect(x, y, 1 + (j % 3), 1);
}
sphereContext.restore();
let lastHeadingKey = "";

function drawOrbit(timeSeconds, progress) {
  const width = orbitCanvas.clientWidth;
  const height = orbitCanvas.clientHeight;
  const context = prepareCanvas(orbitCanvas, width, height);
  const centerX = width / 2;
  const centerY = height * 0.51;
  const compact = width < 720;
  const radius =
    Math.min(width * (compact ? 0.194 : 0.119), height * 0.285) *
    (1 + 0.1 * Math.sin(progress * PI));
  context.translate(centerX, centerY);
  drawGlow(context, 0, 0, radius * 2.4, "#24587b80");
  const nodes = [
    "GPT",
    "Claude",
    "Gemini",
    "Local AI",
    "Coding agent",
    "Research AI",
  ];
  const points = [];
  for (let index = 0; index < 3; index++) {
    const radiusX = width * [0.385, 0.34, 0.33][index];
    const radiusY = height * [0.21, 0.29, 0.32][index];
    const tilt = [-0.05, 0.6, -0.6][index];
    context.beginPath();
    for (let j = 0; j <= 200; j++) {
      const angle = (j * PI) / 100;
      context.lineTo(
        radiusX * Math.cos(angle),
        radiusY * Math.sin(angle) + tilt * height * 0.32 * Math.cos(angle),
      );
    }
    context.strokeStyle = "#9bcaec42";
    context.lineWidth = 0.85;
    context.stroke();
  }
  context.save();
  context.rotate(0.07 * Math.sin(timeSeconds * 0.34) + progress * 0.7);
  context.drawImage(sphereCanvas, -radius, -radius, 2 * radius, 2 * radius);
  context.restore();
  context.font = (compact ? 10 : 12) + "px monospace";
  context.textAlign = "center";
  for (let index = 0; index < 6; index++) {
    const orbitIndex = Math.floor(index / 2);
    const angle =
      [PI, 0, 4.23, 1.09, 2.19, 5.33][index] +
      0.09 * Math.sin(timeSeconds * 0.33 + orbitIndex) +
      progress * 0.08;
    const x = width * [0.385, 0.34, 0.33][orbitIndex] * Math.cos(angle);
    const y =
      height *
      ([0.21, 0.29, 0.32][orbitIndex] * Math.sin(angle) +
        [-0.05, 0.6, -0.6][orbitIndex] * 0.32 * Math.cos(angle));
    points.push([x, y]);
    const active = index < 2;
    drawGlow(
      context,
      x,
      y,
      active ? 39 : 19,
      active ? "#6ddaff88" : "#849eb077",
    );
    drawDot(context, x, y, active ? 6 : 3, active ? "#cefbff" : "#b8c3cf");
    context.fillStyle = active ? "#effaff" : "#aabac6";
    context.fillText(nodes[index], x, y + (y < -height * 0.17 ? -14 : 24));
  }
  let transferProgress = clampProgress((progress - 0.08) / 0.84);
  if (!elementById("allow").checked) {
    transferProgress = Math.min(transferProgress, 0.5);
  }
  const [x, y] = points[transferProgress < 0.5 ? 0 : 1];
  const distanceFromVault = Math.abs(transferProgress * 2 - 1);
  context.beginPath();
  context.moveTo(...points[0]);
  context.lineTo(0, 0);
  context.lineTo(...points[1]);
  context.strokeStyle = "#affaff60";
  context.stroke();
  drawGlow(
    context,
    x * distanceFromVault,
    y * distanceFromVault,
    28,
    "#aaffff",
  );
  drawDot(context, x * distanceFromVault, y * distanceFromVault, 4, "white");
  context.fillStyle = "#05101ac9";
  context.fillRect(-radius * 0.78, -13, radius * 1.56, 26);
  context.fillStyle = "#edfaff";
  context.fillText("OSMIUMVAULT", 0, 4);
  const headingIndex = reducedMotion.matches
    ? 0
    : progress < 0.15
      ? 0
      : progress < 0.43
        ? 1
        : progress < 0.72
          ? 2
          : 3;
  if (lastHeadingKey === `${headingIndex}-${elementById("allow").checked}`) {
    return;
  }
  lastHeadingKey = `${headingIndex}-${elementById("allow").checked}`;
  selectElement("h1").textContent = [
    "Connect once, run anywhere!",
    "Tell GPT once.",
    "Keep it in your vault.",
    "Continue in Claude.",
  ][headingIndex];
  elementById("lead").textContent = [
    "One private vault for your AI coding agents. Save a decision in GPT and pick up in Claude.",
    "“I’m building an AI Study Assistant. Quiz generation is next.”",
    "Review the decision. Choose which agents can read it.",
    elementById("allow").checked
      ? "Claude can retrieve the approved context for your study assistant."
      : "Claude needs permission to retrieve your decision.",
  ][headingIndex];
}

function drawBridge(timeSeconds) {
  const width = bridgeCanvas.clientWidth;
  const height = width * 0.282;
  const context = prepareCanvas(bridgeCanvas, width, height);
  if (bridgeImage.naturalWidth) {
    context.drawImage(bridgeImage, 41, 353, 1504, 420, 0, 0, width, height);
  }
  for (let k of [0.228, 0.772]) {
    const x = width * k;
    const y = height * 0.54;
    for (let j = 0; j < 95; j++) {
      const angle = j * 2.4 + timeSeconds * 0.16;
      const radius = height * 0.29 * Math.sin(j * 24.53);
      const particleX = x + radius * Math.cos(angle) * 0.48;
      const particleY = y + radius * Math.sin(angle);
      drawDot(context, particleX, particleY, 1, "#adeaffb0");
      if (j % 3 === 0) {
        context.strokeStyle = "#adf8ff35";
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(particleX, particleY);
        context.stroke();
      }
    }
  }
  const list = activeMemories(0);
  const count = list.length;
  if (!count) {
    selectElement(".packet").hidden = true;
    return;
  }
  const time = reducedMotion.matches ? 0 : timeSeconds * 0.31;
  const memoryIndex = Math.floor(time) % count;
  const packet = selectElement(".packet");
  if (!capsulePaused) {
    const memory = list[memoryIndex];
    const transferProgress = reducedMotion.matches
      ? 0.5
      : canReadMemory(memory, "Claude")
        ? time % 1
        : Math.min(0.5, time % 1);
    const x = 0.22 + 0.56 * transferProgress;
    const y =
      0.514 - 0.16 * Math.sin(2 * PI * (transferProgress * 1.27 + 0.105));
    packet.hidden = false;
    packet.style.left = x * 100 + "%";
    packet.style.top = bridgeCanvas.offsetTop + height * y + "px";
    packet.style.color = packet.style.borderColor =
      layerColors[memory.layerIndex];
    packet.textContent = `${layerIcons[memory.layerIndex]} ${memory.text}`;
    packet.title = memory.text;
    packet.dataset.mid = memory.id;
  }
}

const baseSlab = cubeSlabs[0];
baseSlab.querySelector(".etch").append(baseSlab.querySelector(".laserOrigin"));
const baseLayerIndex = layerNames.length;
const closingStart = 0.86;
let previousLayer = -1;

function renderCube() {
  const progress = scrollProgress(elementById("core"));
  // Cycle through the six labels between 12% and 84% of the scroll distance.
  const automatic = Math.min(
    layerNames.length - 1,
    Math.floor(clampProgress((progress - 0.12) / 0.72) * layerNames.length),
  );
  const activeIndex =
    hoveredLayer >= 0
      ? hoveredLayer
      : selectedLayer >= 0
        ? selectedLayer
        : progress >= closingStart
          ? baseLayerIndex
          : automatic;
  const activeSlab =
    activeIndex === baseLayerIndex ? baseSlab : memoryLayers[activeIndex];
  // Access begins at 72%. Hold the stack open until 86% before closing.
  const opening = Math.min(
    1,
    progress / 0.28,
    (1 - progress) / (1 - closingStart),
  );
  const expansion =
    reducedMotion.matches || hoveredLayer >= 0 || selectedLayer >= 0
      ? 1
      : Math.sin((opening * PI) / 2);
  const size = selectElement(".stack").offsetWidth;
  if (activeIndex !== previousLayer) {
    layerButtons.forEach((control, index) => {
      control.classList.toggle("on", activeIndex === index);
      control.setAttribute("aria-pressed", String(activeIndex === index));
    });
    updateLayerCaption(activeIndex, activeSlab);
    previousLayer = activeIndex;
  }
  selectElement(".stack").style.transform =
    `rotateX(62deg) rotateZ(${27 + progress * 34}deg)`;
  cubeSlabs.forEach((slab, index) => {
    const offset = index - (cubeSlabs.length - 1) / 2;
    const active = slab === activeSlab;
    slab.style.setProperty(
      "--depth",
      size * (index === 0 ? 0.32 : 0.052) + "px",
    );
    const height = size * (offset * (0.059 + 0.156 * expansion) + 0.12);
    slab.style.transform = `translateZ(${height}px)`;
    slab.classList.toggle("hot", active);
  });
  alignLaser(activeSlab);
}

// Measure the engraving after the stack and slabs have been transformed.

function alignLaser(activeSlab) {
  const anchor = activeSlab
    .querySelector(".laserOrigin")
    .getBoundingClientRect();
  const mechanism = selectElement(".mechanism").getBoundingClientRect();
  const label = selectElement(".annotation");
  label.style.top = anchor.top - mechanism.top + "px";
  label.style.setProperty(
    "--beam",
    Math.max(0, label.getBoundingClientRect().left - anchor.left) + "px",
  );
}

function renderScene(timeSeconds = 0) {
  renderCube();
  if (orbitCanvas.getBoundingClientRect().bottom > 0) {
    drawOrbit(timeSeconds, scrollProgress(elementById("universe")));
  }
  if (
    reducedMotion.matches ||
    (bridgeCanvas.getBoundingClientRect().top < innerHeight &&
      bridgeCanvas.getBoundingClientRect().bottom > 0)
  ) {
    drawBridge(timeSeconds);
  }
  document.documentElement.style.setProperty(
    "--progress",
    (100 * scrollY) / (document.documentElement.scrollHeight - innerHeight) +
      "%",
  );
}

function buttonMarkup(text, code, className = "") {
  return `<button class="${className}" onclick="${code}">${text}</button>`;
}

function memoryBadge(memory) {
  return `<span class="token" ${layerStyle(memory.layerIndex)}>${layerIcons[memory.layerIndex]} ${escapeHtml(memory.text)}</span>`;
}

function updateLayerCaption(index, activeSlab) {
  const caption = selectElement(".annotation");
  const isBase = index === baseLayerIndex;
  const color = isBase ? "#98ddf4" : layerColors[index];
  const description = isBase
    ? "OsmiumVault"
    : index === 5
      ? `${readableMemories(0, "Claude").length} of ${activeMemories(0).length} memories shared with Claude`
      : activeMemories(0).find((memory) => memory.layerIndex === index)?.text ||
        "No saved memory";
  caption.textContent = isBase
    ? "OsmiumVault"
    : `${layerIcons[index]} ${layerNames[index]}`;
  caption.style.setProperty("--t", color);
  selectElement(".readout").textContent = description;
  selectElement(".readout").style.color = color;
  activeSlab.style.setProperty("--t", color + "59");
}

addEventListener("scroll", () => {
  selectedLayer = -1;
  hoveredLayer = -1;
});

// Sharing. Collection access takes precedence over per-memory exclusions.

function toggleMemoryAccess(memoryId, assistant) {
  const memory = memories.find((entry) => entry.id === memoryId);
  memory.blockedAssistants = memory.blockedAssistants.includes(assistant)
    ? memory.blockedAssistants.filter((name) => name !== assistant)
    : [...memory.blockedAssistants, assistant];
  logActivity(
    `${assistant} · ${canReadMemory(memory, assistant) ? "allowed" : "blocked"} · ${memory.text}`,
  );
  refreshMemoryViews();
  if (tourStep >= 3) {
    renderTour();
  }
}

function refreshMemoryViews() {
  capsulePaused = false;
  const scenarioMemories = activeMemories(0);
  const received = readableMemories(0, "Claude");
  elementById("allow").checked = !!received.length;
  elementById("path").textContent =
    `${scenarioMemories.length} in vault   ·   ${received.length} shared with Claude   ·   ${scenarioMemories.length - received.length} withheld`;
  if (
    scenarioMemories.some(
      (memory) => !permissions.Claude[memory.collectionIndex].read,
    )
  ) {
    elementById("path").textContent +=
      " · Enable collection access in the vault first.";
  }
  elementById("shares").innerHTML = scenarioMemories
    .map((memory) => {
      const allowed = canReadMemory(memory, "Claude");
      const disabled = permissions.Claude[memory.collectionIndex].read
        ? ""
        : "disabled";
      return [
        `<button ${layerStyle(memory.layerIndex)} ${disabled} class="chip ${allowed ? "" : "off"}" `,
        `onclick="toggleMemoryAccess(${memory.id}, 'Claude')" aria-pressed="${allowed}">`,
        allowed ? "✓ " : "○ ",
        escapeHtml(memory.text),
        "</button>",
      ].join("");
    })
    .join("");

  previousLayer = -1;
  renderScene(performance.now() / 1000);
  runComparison(comparisonIndex, true);
}

const capsule = selectElement(".packet");
capsule.onmouseenter = capsule.onfocus = () => (capsulePaused = true);
capsule.onmouseleave = capsule.onblur = () => (capsulePaused = false);
capsule.onclick = () => {
  capsulePaused = true;
  capsule.classList.toggle("expanded");
};
capsule.addEventListener("keydown", (element) => {
  if (element.key === "Enter") {
    capsule.click();
  }
});
capsule.addEventListener("blur", () => capsule.classList.remove("expanded"));

function selectOptions(labels, selectedIndex) {
  return labels
    .map(
      (label, index) =>
        `<option value="${index}" ${index === selectedIndex ? "selected" : ""}>${label}</option>`,
    )
    .join("");
}

// Capture walkthrough. Keep edits in drafts until the user approves them.

function renderSourceConversation() {
  const copy = [
    "I’m building an AI Study Assistant.",
    "It turns PDFs into flashcards and quizzes.",
    "PDF upload and summarization are complete.",
    "Quiz generation is next.",
    "I prefer clean code and step-by-step explanations.",
  ];
  selectElement(".source").innerHTML = copy
    .map((sentence) => `<span>${sentence}</span>`)
    .join(" ");
}

function draftCards(drafts, isStory = false) {
  const draftList = isStory ? "storyDrafts" : "tourDrafts";
  return drafts
    .map((candidate, index) => {
      const state = candidate.selected ? "" : "off";
      const mark = candidate.selected ? "✓ " : "○ ";
      const color = layerColors[candidate.layerIndex];
      const dragAction = `event.dataTransfer.setData('text/plain', '${index}')`;
      const editAction = `resizeDraftFields(); ${draftList}[${index}].text = this.value.trim()`;
      const card = [
        `<div draggable="true" ondragstart="${dragAction}" class="token ${state}" style="--i:${index};--t:${color}">`,
        `<button aria-pressed="${candidate.selected}" onclick="toggleDraft(${index}, ${isStory})">`,
        mark,
        layerNames[candidate.layerIndex],
        "</button>",
        `<textarea rows="1" aria-label="Memory ${index + 1}" oninput="${editAction}">`,
        escapeHtml(candidate.text),
        "</textarea>",
      ];
      if (!isStory) {
        card.push(
          `<select aria-label="Collection" onchange="tourDrafts[${index}].collectionIndex = this.selectedIndex">`,
          selectOptions(collectionNames, candidate.collectionIndex),
          "</select>",
        );
      }
      card.push("</div>");
      return card.join("");
    })
    .join("");
}

function toggleDraft(index, isStory) {
  const drafts = isStory ? storyDrafts : tourDrafts;
  drafts[index].selected = !drafts[index].selected;
  if (isStory) {
    renderStoryDrafts();
  } else {
    renderTour();
  }
}

function renderStoryDrafts() {
  elementById("extracted").innerHTML =
    `${draftCards(storyDrafts, true)}<div class="well"><div class="gem"></div><br>${buttonMarkup("Save selected to vault", "saveStoryDrafts()", "primary")}</div>`;
  selectElements("#extracted .token").forEach((element, index) => {
    element.onfocusin = element.onmouseenter = () =>
      selectElements(".source span").forEach(
        (sentence, j) => (sentence.style.opacity = index === j ? 1 : 0.34),
      );
    element.onfocusout = element.onmouseleave = () =>
      selectElements(".source span").forEach(
        (sentence) => (sentence.style.opacity = 1),
      );
  });
  resizeDraftFields();
  const well = selectElement(".well");
  well.ondragover = (event) => event.preventDefault();
  well.ondrop = (event) => {
    event.preventDefault();
    const index = Number(event.dataTransfer.getData("text/plain"));
    const candidate = storyDrafts[index];
    if (candidate) {
      candidate.selected = true;
      saveStoryDrafts(candidate);
    }
  };
}

elementById("extract").onclick = () => {
  renderSourceConversation();
  elementById("receipt").textContent = "";
  storyDrafts = createDrafts(0);
  selectElement(".paper").classList.add("scanning");
  selectElements(".source span").forEach((sentence, index) => {
    sentence.style.color = layerColors[index];
  });
  clearTimeout(scanTimer);
  scanTimer = setTimeout(
    () => {
      selectElement(".paper").classList.remove("scanning");
      renderStoryDrafts();
    },
    reducedMotion.matches ? 0 : 790,
  );
};

function updateMemoryText(memory, text) {
  if (text && text !== memory.text) {
    logActivity(`Changed ${memory.text} → ${text}`);
    memory.history.push(text);
    memory.text = text;
  }
}

function saveStoryDrafts(single) {
  let savedCount = 0;
  storyDrafts.forEach((candidate, index) => {
    if (
      (single && single !== candidate) ||
      !permissions.GPT[candidate.collectionIndex].write
    ) {
      return;
    }
    const memory = activeMemories(0).find(
      (entry) => entry.layerIndex === candidate.layerIndex,
    );
    if (!candidate.selected || !candidate.text) {
      return;
    }
    if (memory) {
      if (!permissions.GPT[memory.collectionIndex].write) {
        return;
      }
      updateMemoryText(memory, candidate.text);
      memory.preview = false;
    } else {
      memories.push(createMemory(candidate, 0, "GPT"));
    }
    savedCount++;
    if (!reducedMotion.matches) {
      const element = selectElements("#extracted .token")[index];
      const startBounds = element.getBoundingClientRect();
      const endBounds = selectElement(".gem").getBoundingClientRect();
      element.animate(
        [
          {
            transform: "none",
            opacity: 1,
          },
          {
            transform: `translateY(${endBounds.y - startBounds.y}px) scale(.07)`,
            opacity: 0,
          },
        ],
        {
          duration: 540,
          delay: index * 65,
        },
      );
    }
  });
  logActivity("GPT saved " + savedCount);
  elementById("receipt").textContent =
    `${savedCount} saved. ${readableMemories(0, "Claude").length} available to Claude.`;
  refreshMemoryViews();
  if (scenarioIndex === 0) {
    tourDrafts = storyDrafts.map((draft) => ({
      ...draft,
    }));
  }
  renderTour();
}

function hasFullContext(exampleIndex, scenarioMemories) {
  return scenarios[exampleIndex].facts.every((fact) =>
    scenarioMemories.some((memory) => memory.text === fact),
  );
}

function buildReply(exampleIndex, scenarioMemories) {
  const example = scenarios[exampleIndex];
  if (scenarioMemories.length === 0) {
    return example.withoutMemory;
  }
  if (
    exampleIndex < CUSTOM_SCENARIO &&
    hasFullContext(exampleIndex, scenarioMemories)
  ) {
    return example.withMemory;
  }
  const availableDetails = scenarioMemories.map((memory) => memory.text);
  return "I can continue using these details. " + availableDetails.join(" · ");
}

function toggleFlashcard(button) {
  button.textContent = button.textContent.startsWith("What")
    ? "Key–value pairs ↻"
    : "What does a hash map store? ↻";
}

function changeSearchMethod(select) {
  select.nextElementSibling.textContent =
    select.selectedIndex === 1
      ? "Budget holidays · similar meaning"
      : "Cheap travel · exact words";
}

function toggleTask(button) {
  const completed = button.classList.toggle("on");
  button.textContent = completed
    ? "✓ " + button.textContent
    : button.textContent.slice(2);
}

function scenarioPreview(exampleIndex) {
  let content = "";
  switch (scenarios[exampleIndex].name) {
    case "Development":
      content = [
        "<small>AI Study Assistant</small>✓ PDF uploaded　✓ Summary ready",
        "<p>PDF summary · Plants use sunlight to convert water and carbon dioxide into sugars.</p>",
        buttonMarkup("Generate sample quiz →", "showQuiz(this)"),
      ].join("");
      break;
    case "Study":
      content = buttonMarkup(
        "What does a hash map store? ↻",
        "toggleFlashcard(this)",
      );
      break;
    case "Research":
      content = [
        '<select aria-label="Search method" onchange="changeSearchMethod(this)">',
        "<option>Keyword search</option><option>Semantic search</option>",
        "</select><p>Cheap travel · exact words</p>",
      ].join("");
      break;
    case "Writing":
      content =
        '<textarea aria-label="Edit draft">Curious about coding? Join us this Friday to build your first app with a teammate.</textarea>';
      break;
    case "Freelance":
      content = [
        "Confirm the approved homepage",
        "Test checkout on a phone",
        "Review the payment form",
      ]
        .map((task) => `<label><input type="checkbox"> ${task}</label><br>`)
        .join("");
      break;
    case "Productivity":
      content = ["09:00　Draft the outline", "10:00　Revise key points"]
        .map((task) => buttonMarkup(task, "toggleTask(this)"))
        .join("");
      break;
  }
  return `<div class="mini">${content}</div>`;
}

function checkQuizAnswer(button, correct) {
  const output = button.parentNode.querySelector("output");
  output.textContent = correct
    ? "Correct ✓"
    : "Try again. Water is an ingredient.";
}

function showQuiz(button) {
  button.outerHTML = [
    "<strong>What supplies energy for photosynthesis?</strong>",
    buttonMarkup("Sunlight", "checkQuizAnswer(this, true)"),
    buttonMarkup("Water", "checkQuizAnswer(this, false)"),
    "<output></output>",
  ].join("");
}

// A newer comparison cancels the previous animation after its next await.

async function runComparison(exampleIndex, immediate = false) {
  comparisonIndex = exampleIndex;
  const runVersion = ++comparisonVersion;
  const example = scenarios[exampleIndex];
  const questions = selectElements(".question");
  const [withoutMemory, withMemory] = selectElements(".reply");
  const scenarioMemories = readableMemories(exampleIndex, "Claude");
  function delay(milliseconds) {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
  }
  immediate = immediate || reducedMotion.matches;
  selectElements("#cases button").forEach((element, j) =>
    element.classList.toggle("on", exampleIndex === j),
  );
  withoutMemory.textContent = "";
  withMemory.textContent = "";
  elementById("used").textContent = "";
  elementById("preview").textContent = "";
  withoutMemory.className = withMemory.className = "reply";
  for (
    let characterCount = immediate ? example.question.length : 1;
    characterCount <= example.question.length;
    characterCount++
  ) {
    if (runVersion !== comparisonVersion) {
      return;
    }
    questions.forEach(
      (element) =>
        (element.textContent = example.question.slice(0, characterCount)),
    );
    if (!immediate) {
      await delay(35);
    }
  }
  if (runVersion !== comparisonVersion) {
    return;
  }
  withoutMemory.textContent = example.withoutMemory;
  withMemory.textContent = "Checking access…";
  if (!immediate) {
    await delay(600);
  }
  if (runVersion !== comparisonVersion) {
    return;
  }
  elementById("used").innerHTML = scenarioMemories.map(memoryBadge).join("");
  if (!immediate) {
    await delay(650);
  }
  if (runVersion !== comparisonVersion) {
    return;
  }
  withMemory.textContent = buildReply(exampleIndex, scenarioMemories);
  withoutMemory.classList.add("missing");
  withMemory.classList.add(scenarioMemories.length ? "highlight" : "missing");
  if (hasFullContext(exampleIndex, scenarioMemories)) {
    elementById("preview").innerHTML = scenarioPreview(exampleIndex);
  }
}

createTabs(
  elementById("cases"),
  scenarios.slice(0, CUSTOM_SCENARIO).map((example) => example.name),
  (index) => runComparison(index),
);
elementById("replay").onclick = () => runComparison(comparisonIndex);

function resizeDraftFields() {
  selectElements(".token textarea").forEach((element) => {
    element.style.height = "auto";
    element.style.height = element.scrollHeight + 3 + "px";
  });
}

let lastExtractedConversation = "";
let scanTimer;
let vaultTab = 0;
let vaultQuery = "";
let collectionFilter = -1;
let pendingConflicts = [];
let tourRenderVersion = 0;

// Sandbox navigation and approval. Reuse edited drafts on back navigation.

function selectScenario(exampleIndex) {
  if (scenarioIndex === exampleIndex) {
    return;
  }
  scenarioIndex = exampleIndex;
  tourDrafts = createDrafts(exampleIndex);
  lastExtractedConversation = "";
  contextQuery = "";
  pendingConflicts = [];
  renderTour();
}

function goToStep(nextStep) {
  if (
    nextStep === 2 &&
    scenarioIndex === CUSTOM_SCENARIO &&
    tourStep === 1 &&
    (!tourDrafts.length || customConversation !== lastExtractedConversation)
  ) {
    lastExtractedConversation = customConversation;
    tourDrafts = customConversation
      .split(/\n+|[.!?]+\s+/)
      .map((text) => text.trim())
      .filter(Boolean)
      .map((text, index) => ({
        text,
        layerIndex: index % 5,
        collectionIndex: /private/i.test(text) ? 2 : 0,
        selected: true,
      }));
    if (!tourDrafts.length) {
      elementById("status").textContent = "Add a fact to continue.";
      return;
    }
  }
  tourStep = nextStep;
  renderTour();
  if (
    elementById("try").getBoundingClientRect().top < -100 ||
    elementById("stage").getBoundingClientRect().top > innerHeight * 0.6
  ) {
    selectElement(".work").scrollIntoView({
      block: "start",
    });
  }
}

function setPermission(assistant, collectionIndex, key, allowed) {
  permissions[assistant][collectionIndex][key] = allowed;
  logActivity(
    `${assistant} · ${collectionNames[collectionIndex]} · ${key} ${allowed ? "on" : "off"}`,
  );
  refreshMemoryViews();
  renderTour();
}

let skipped = 0;
let approved = 0;
let duplicates = 0;

function finishReview() {
  goToStep(3);
  elementById("status").textContent =
    `${approved} saved · ${duplicates} already saved · ${skipped} skipped${skipped ? " (check save access or rejected changes)." : "."}`;
}

function saveTourDrafts() {
  pendingConflicts = [];
  skipped = 0;
  approved = 0;
  duplicates = 0;
  for (const candidate of tourDrafts) {
    if (!candidate.selected || !candidate.text) {
      continue;
    }
    if (!permissions[sourceAssistant][candidate.collectionIndex].write) {
      skipped++;
      continue;
    }
    const existing = activeMemories(scenarioIndex).find(
      (memory) =>
        (memory.layerIndex === candidate.layerIndex &&
          scenarioIndex !== CUSTOM_SCENARIO) ||
        (/light theme/i.test(candidate.text) &&
          /dark theme/i.test(memory.text)) ||
        (/dark theme/i.test(candidate.text) &&
          /light theme/i.test(memory.text)),
    );
    const duplicate = activeMemories(scenarioIndex).find(
      (memory) =>
        memory.text === candidate.text &&
        memory.collectionIndex === candidate.collectionIndex,
    );
    if (duplicate) {
      if (duplicate.preview) {
        duplicate.source = sourceAssistant;
        duplicate.preview = false;
        logActivity(`${sourceAssistant} approved ${duplicate.text}`);
        approved++;
      } else {
        duplicates++;
      }
      continue;
    }
    if (
      existing &&
      !permissions[sourceAssistant][existing.collectionIndex].write
    ) {
      skipped++;
      continue;
    }
    if (existing) {
      pendingConflicts.push({
        existing,
        candidate: {
          ...candidate,
        },
      });
    } else {
      approved++;
      memories.push(createMemory(candidate, scenarioIndex, sourceAssistant));
      logActivity(`${sourceAssistant} saved ${candidate.text}`);
    }
  }
  refreshMemoryViews();
  if (pendingConflicts.length) {
    renderTour();
    return;
  }
  finishReview();
}

function resolveConflict(choice) {
  const { existing, candidate } = pendingConflicts.shift();
  if (
    !permissions[sourceAssistant][candidate.collectionIndex].write ||
    !permissions[sourceAssistant][existing.collectionIndex].write
  ) {
    choice = 2;
  }
  if (choice === 0) {
    updateMemoryText(existing, candidate.text);
    existing.collectionIndex = candidate.collectionIndex;
    existing.source = sourceAssistant;
  }
  if (choice === 1) {
    memories.push(createMemory(candidate, scenarioIndex, sourceAssistant));
  }
  logActivity(
    `${["Replaced", "Kept both", "Rejected"][choice]} · ${candidate.text}`,
  );
  refreshMemoryViews();
  if (choice === 2) {
    skipped++;
  } else {
    approved++;
  }
  if (pendingConflicts.length) {
    renderTour();
  } else {
    finishReview();
  }
}

function selectAssistant(role, assistantIndex) {
  if (role === 0) {
    sourceAssistant = assistantNames[assistantIndex];
  } else {
    destinationAssistant = assistantNames[assistantIndex];
  }
  if (sourceAssistant === destinationAssistant) {
    if (role === 0) {
      destinationAssistant =
        assistantNames[(assistantIndex + 1) % assistantNames.length];
    } else {
      sourceAssistant =
        assistantNames[(assistantIndex + 1) % assistantNames.length];
    }
  }
  renderTour();
}

function searchContext() {
  return memoryEnabled
    ? readableMemories(scenarioIndex, destinationAssistant).filter((memory) =>
        memory.text.toLowerCase().includes(contextQuery.toLowerCase()),
      )
    : [];
}

function renderRecall() {
  const scenarioMemories = searchContext();
  const exampleIndex = scenarioIndex;
  const showPreview =
    exampleIndex < CUSTOM_SCENARIO &&
    hasFullContext(exampleIndex, scenarioMemories);
  elementById("out").innerHTML = [
    `<p>${escapeHtml(buildReply(exampleIndex, scenarioMemories))}</p>`,
    `<div class="wrap">${scenarioMemories.map(memoryBadge).join("")}</div>`,
    showPreview ? scenarioPreview(exampleIndex) : "",
  ].join("");

  logActivity(
    `${destinationAssistant} · ${memoryEnabled ? `retrieved ${scenarioMemories.length} memories` : "vault off"}`,
  );
}

const tourSteps = ["Connect", "Capture", "Save", "Access", "Recall", "Vault"];
const workspaceTabs = ["Memories", "Activity", "Access", "History", "Export"];

function assistantChoices(role) {
  const selected = role === 0 ? sourceAssistant : destinationAssistant;
  const buttons = assistantNames.map((name, index) => {
    const className = selected === name ? "on" : "";
    return buttonMarkup(name, `selectAssistant(${role}, ${index})`, className);
  });
  return `<div class="tabs">${buttons.join("")}</div>`;
}

function connectStep() {
  return [
    "<h3>Choose your assistants.</h3>",
    "<small>Save from</small>",
    assistantChoices(0),
    "<small>Continue in</small>",
    assistantChoices(1),
    `<div class="route">${sourceAssistant}　→　◇ OsmiumVault　→　${destinationAssistant}</div>`,
    '<p class="tiny">The tour starts with sample memories. Choose Custom for a blank conversation.</p>',
  ].join("");
}

function captureStep() {
  const buttons = scenarios.map((example, index) => {
    const className = scenarioIndex === index ? "on" : "";
    return buttonMarkup(example.name, `selectScenario(${index})`, className);
  });

  let conversation;
  if (scenarioIndex === CUSTOM_SCENARIO) {
    conversation = [
      '<textarea rows="5" aria-label="Custom facts" placeholder="One fact per line" oninput="customConversation = this.value">',
      escapeHtml(customConversation),
      "</textarea>",
    ].join("");
  } else {
    const facts = scenarios[scenarioIndex].facts.join(". ");
    conversation = `<div class="box"><small>You → ${sourceAssistant}</small><p>${escapeHtml(facts)}.</p></div>`;
  }
  return [
    `<h3>What should ${sourceAssistant} remember?</h3>`,
    `<div class="tabs">${buttons.join("")}</div>`,
    conversation,
  ].join("");
}

function collectionControls(permission) {
  const saving = permission === "write";
  const assistant = saving ? sourceAssistant : destinationAssistant;
  const variable = saving ? "sourceAssistant" : "destinationAssistant";
  return collectionNames
    .map((name, index) => {
      const checked = permissions[assistant][index][permission]
        ? "checked"
        : "";
      const action = `setPermission(${variable}, ${index}, '${permission}', this.checked)`;
      const label = saving ? "Save " + name : name;
      return `<label><input type="checkbox" ${checked} onchange="${action}"> ${label}</label>`;
    })
    .join(" ");
}

function reviewStep() {
  if (pendingConflicts.length > 0) {
    const { existing, candidate } = pendingConflicts[0];
    const actions = ["Replace", "Keep both", "Reject"].map((label, index) =>
      buttonMarkup(label, `resolveConflict(${index})`),
    );
    return [
      "<h3>Review a possible change.</h3>",
      `<p>Saved · ${escapeHtml(existing.text)}</p>`,
      `<p>Proposed · ${escapeHtml(candidate.text)}</p>`,
      actions.join(""),
    ].join("");
  }

  const selected = tourDrafts.filter(
    (candidate) => candidate.selected && candidate.text,
  );
  return [
    "<h3>Review the extracted memories.</h3>",
    '<p class="tiny">Select facts to add or update. Existing entries stay until you delete them.</p>',
    draftCards(tourDrafts),
    `<div class="route">${selected.length} selected · ${sourceAssistant}</div>`,
    collectionControls("write"),
  ].join("");
}

function accessStep() {
  const recipient = destinationAssistant;
  const available = activeMemories(scenarioIndex);
  const shared = readableMemories(scenarioIndex, recipient);
  const buttons = available.map((memory) => {
    const allowed = canReadMemory(memory, recipient);
    const disabled = permissions[recipient][memory.collectionIndex].read
      ? ""
      : "disabled";
    const action = `toggleMemoryAccess(${memory.id}, destinationAssistant)`;
    return [
      `<button ${layerStyle(memory.layerIndex)} class="chip ${allowed ? "" : "off"}" ${disabled} onclick="${action}">`,
      allowed ? "✓ " : "⊘ ",
      escapeHtml(memory.text),
      "</button>",
    ].join("");
  });
  return [
    `<h3>What can ${recipient} read?</h3>`,
    `<div class="route">◇ OsmiumVault → ${shared.length} of ${available.length} → ${recipient}</div>`,
    collectionControls("read"),
    `<div class="tabs">${buttons.join("")}</div>`,
    '<p class="tiny">Tap a memory to withhold it. A blocked collection overrides individual choices.</p>',
  ].join("");
}

function toggleRecall() {
  memoryEnabled = !memoryEnabled;
  renderTour();
}

function recallStep() {
  const label = memoryEnabled ? "OsmiumVault ON" : "OsmiumVault OFF";
  return [
    `<div class="flex"><h3>Continue in ${destinationAssistant}.</h3>`,
    buttonMarkup(label, "toggleRecall()", memoryEnabled ? "on" : ""),
    "</div>",
    `<p>You · ${escapeHtml(scenarios[scenarioIndex].question)}</p>`,
    '<input type="search" aria-label="Filter context" placeholder="Filter context by keyword" ',
    `value="${escapeHtml(contextQuery)}" oninput="contextQuery = this.value; renderRecall()">`,
    '<div id="out" aria-live="polite" class="mini">Checking access…</div>',
  ].join("");
}

function selectVaultTab(index) {
  vaultTab = index;
  renderTour();
}

function vaultStep() {
  const buttons = workspaceTabs.map((label, index) =>
    buttonMarkup(
      label,
      `selectVaultTab(${index})`,
      vaultTab === index ? "on" : "",
    ),
  );
  return [
    "<h3>Explore your vault.</h3>",
    `<div class="tabs">${buttons.join("")}</div>`,
    '<div id="workspace"></div>',
  ].join("");
}

function previousStep() {
  pendingConflicts = [];
  goToStep(tourStep - 1);
}

function renderNavigation() {
  const labels = [
    "Connect →",
    "Extract memories →",
    "Approve & save →",
    `Continue in ${destinationAssistant} →`,
    "Explore vault →",
    "Restart tour ↻",
  ];
  const back =
    tourStep === 0 ? "<span></span>" : buttonMarkup("← Back", "previousStep()");
  const nextStep = (tourStep + 1) % tourSteps.length;
  const action = tourStep === 2 ? "saveTourDrafts()" : `goToStep(${nextStep})`;
  const reviewingConflict = tourStep === 2 && pendingConflicts.length > 0;
  const next = reviewingConflict
    ? ""
    : buttonMarkup(labels[tourStep], action, "primary");
  elementById("moves").innerHTML = back + next;
}

function renderTour() {
  const renderVersion = ++tourRenderVersion;
  elementById("status").textContent = "";
  selectElement(".steps").innerHTML = tourSteps
    .map((label, index) => {
      const className = index <= tourStep ? "here" : "";
      const checkmark = index < tourStep ? "✓ " : "";
      return `<span class="${className}">${checkmark}${label}</span>`;
    })
    .join("");

  const screens = [
    connectStep,
    captureStep,
    reviewStep,
    accessStep,
    recallStep,
    vaultStep,
  ];
  const content = screens[tourStep]();
  elementById("stage").innerHTML = `<div class="pane">${content}</div>`;
  renderNavigation();
  resizeDraftFields();

  if (tourStep === 5) {
    renderWorkspace();
  } else if (tourStep === 4) {
    if (!memoryEnabled || reducedMotion.matches) {
      renderRecall();
    } else {
      // Ignore delayed responses if the user has already changed screens.
      setTimeout(() => {
        if (renderVersion === tourRenderVersion) {
          renderRecall();
        }
      }, 480);
    }
  }
}

// Vault workspace. Deleted records remain visible for restore and history.

function permissionCard(assistant, assistantIndex) {
  const rows = collectionNames.map((collection, collectionIndex) => {
    const settings = permissions[assistant][collectionIndex];
    const checkboxes = ["read", "write"].map((permission) => {
      const checked = settings[permission] ? "checked" : "";
      const label = permission === "read" ? "Read" : "Save";
      const action = `setPermission(assistantNames[${assistantIndex}], ${collectionIndex}, '${permission}', this.checked)`;
      return `<label><input type="checkbox" ${checked} onchange="${action}">${label}</label>`;
    });
    return `<div class="flex">${collection}${checkboxes.join("")}</div>`;
  });
  return `<div class="memo"><small>${assistant}</small>${rows.join("")}</div>`;
}

function historyCard(memory) {
  const scenario = scenarios[memory.scenarioIndex];
  const status = memory.deleted ? " · Deleted" : "";
  const versions = memory.history.map(
    (text, index) => `v${index + 1}　${escapeHtml(text)}`,
  );
  return [
    `<div class="memo" ${layerStyle(memory.layerIndex)}>`,
    `<small>${scenario.name} / ${memory.source}${status}</small>`,
    versions.join("<br>"),
    "</div>",
  ].join("");
}

function renderWorkspace() {
  const container = elementById("workspace");
  switch (workspaceTabs[vaultTab]) {
    case "Memories":
      container.innerHTML = [
        '<div class="pair">',
        `<input aria-label="Search vault" type="search" value="${escapeHtml(vaultQuery)}" `,
        'placeholder="Search all examples" oninput="vaultQuery = this.value; renderMemoryList()">',
        '<select aria-label="Collection filter" onchange="collectionFilter = this.selectedIndex - 1; renderMemoryList()">',
        selectOptions(
          ["All collections", ...collectionNames],
          collectionFilter + 1,
        ),
        '</select></div><div id="matches"></div>',
      ].join("");
      renderMemoryList();
      break;
    case "Activity":
      container.innerHTML = "<pre></pre>";
      container.firstChild.textContent = activityLog.join("\n");
      break;
    case "Access":
      container.innerHTML = assistantNames.map(permissionCard).join("");
      break;
    case "History":
      container.innerHTML = memories.map(historyCard).join("");
      break;
    case "Export":
      container.innerHTML =
        "<p>Download active examples across all collections, including private entries. Deleted memories and history are excluded.</p>" +
        buttonMarkup("Export JSON ↓", "downloadMemories()", "primary");
      break;
  }
}

function memoryCard(memory) {
  const details = [
    memory.source,
    scenarios[memory.scenarioIndex].name,
    layerNames[memory.layerIndex],
    "v" + memory.history.length,
  ];
  const disabled = memory.deleted ? "disabled" : "";
  const update = memory.deleted
    ? ""
    : buttonMarkup("Update", `editMemory(${memory.id}, this)`);
  const toggle = buttonMarkup(
    memory.deleted ? "Restore" : "Delete",
    `editMemory(${memory.id})`,
  );
  return [
    `<div class="memo" ${layerStyle(memory.layerIndex)}>`,
    `<small>${details.join(" · ")}</small>`,
    '<div class="line">',
    `<input type="text" aria-label="Memory text" ${disabled} value="${escapeHtml(memory.text)}">`,
    '<select aria-label="Collection">',
    selectOptions(collectionNames, memory.collectionIndex),
    "</select>",
    update,
    toggle,
    "</div></div>",
  ].join("");
}

function renderMemoryList() {
  const query = vaultQuery.toLowerCase();
  const matches = memories.filter((memory) => {
    const inCollection =
      collectionFilter < 0 || memory.collectionIndex === collectionFilter;
    return inCollection && memory.text.toLowerCase().includes(query);
  });
  elementById("matches").innerHTML = matches.length
    ? matches.map(memoryCard).join("")
    : "No matches.";
}

function editMemory(memoryId, button) {
  const memory = memories.find((entry) => entry.id === memoryId);
  if (button) {
    const text = button.parentNode.firstChild.value.trim();
    if (!text) {
      elementById("status").textContent = "Enter memory text or choose Delete.";
      return;
    }
    updateMemoryText(memory, text);
    memory.preview = false;
    const nextGroup = button.parentNode.querySelector("select").selectedIndex;
    if (memory.collectionIndex !== nextGroup) {
      logActivity(`Moved ${memory.text} → ${collectionNames[nextGroup]}`);
      memory.collectionIndex = nextGroup;
    }
  } else {
    memory.deleted = !memory.deleted;
    logActivity((memory.deleted ? "Deleted " : "Restored ") + memory.text);
  }
  refreshMemoryViews();
  renderMemoryList();
  elementById("status").textContent = "Vault updated.";
}

function downloadMemories() {
  const downloadLink = document.createElement("a");
  downloadLink.download = "osmiumvault.json";
  downloadLink.href = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          memories
            .filter((memory) => !memory.deleted)
            .map((memory) => ({
              memory: memory.text,
              source: memory.source,
              type: layerNames[memory.layerIndex],
              collection: collectionNames[memory.collectionIndex],
              scenario: scenarios[memory.scenarioIndex].name,
            })),
          null,
          2,
        ),
      ],
      {
        type: "application/json",
      },
    ),
  );
  downloadLink.click();
  setTimeout(() => URL.revokeObjectURL(downloadLink.href), 2000);
}

// Startup and reset. Both builds use the same initial permissions and examples.

function resetDemo() {
  clearTimeout(scanTimer);
  selectElement(".paper").classList.remove("scanning");
  capsulePaused = false;
  selectedLayer = -1;
  hoveredLayer = -1;
  lastExtractedConversation = "";
  lastMemoryId = 0;
  tourStep = 0;
  scenarioIndex = 0;
  vaultTab = 0;
  comparisonIndex = 0;
  vaultQuery = "";
  contextQuery = "";
  customConversation = "";
  collectionFilter = -1;
  pendingConflicts = [];
  memoryEnabled = true;
  sourceAssistant = "GPT";
  destinationAssistant = "Claude";
  permissions = {};
  assistantNames.forEach(
    (assistant) =>
      (permissions[assistant] = collectionNames.map((_, index) => ({
        write: index !== 2,
        read: index !== 2,
      }))),
  );
  activityLog = ["Loaded example vault"];
  memories = scenarios.flatMap((_, index) =>
    createDrafts(index).map((candidate) => ({
      ...createMemory(candidate, index, "GPT"),
      preview: true,
    })),
  );
  tourDrafts = createDrafts(0);
  renderSourceConversation();
  elementById("extracted").textContent = elementById("receipt").textContent =
    "";
  refreshMemoryViews();
  renderTour();
}

elementById("reset").onclick = resetDemo;
resetDemo();

function openVault() {
  if (location.hash === "#vault") {
    tourStep = 5;
    vaultTab = 0;
    renderTour();
    selectElement(".work").scrollIntoView({
      behavior: "instant",
    });
  }
}

addEventListener("hashchange", openVault);
openVault();

const starfield = selectElement(".starfield");
let stars = [];
let starfieldWidth = 0;
let starfieldHeight = 0;
let lastStarFrame = -Infinity;

function drawStarfield(timeSeconds) {
  const width = starfield.clientWidth;
  const height = starfield.clientHeight;
  if (width !== starfieldWidth || height !== starfieldHeight) {
    starfieldWidth = width;
    starfieldHeight = height;
    const count = Math.min(900, Math.round((width * height) / 2400));
    stars = Array.from({ length: count }, (_, index) => {
      const position = index + 1;
      return {
        x: ((position * 0.754877666) % 1) * width,
        y: ((position * 0.569840296) % 1) * height,
        radius: 0.25 + ((position * 0.381966011) % 1) * 0.55,
        phase: position * 2.399963,
        speed: 0.65 + (index % 13) * 0.1,
      };
    });
  }

  const context = prepareCanvas(starfield, width, height);
  for (const star of stars) {
    const pulse = (1 + Math.sin(timeSeconds * star.speed + star.phase)) / 2;
    context.globalAlpha = 0.12 + pulse * 0.46;
    drawDot(context, star.x, star.y, star.radius, "#c4eafa");
  }
  context.globalAlpha = 1;
}

drawStarfield(0);

// The starfield animates independently of the scroll-driven scenes.
let frameId = 0;
let comparisonStarted = false;
let lastFrameTime = -100;
let needsRedraw = true;

function scheduleFrame() {
  needsRedraw = true;
  if (!document.hidden && !frameId) {
    frameId = requestAnimationFrame(animateFrame);
  }
}

function animateFrame(now) {
  frameId = 0;
  if (document.hidden) {
    return;
  }
  const orbitVisible = orbitCanvas.getBoundingClientRect().bottom > 0;
  const bounds = bridgeCanvas.getBoundingClientRect();
  const animated =
    !reducedMotion.matches &&
    (orbitVisible || (bounds.top < innerHeight && bounds.bottom > 0));
  if (needsRedraw || (!reducedMotion.matches && now - lastStarFrame >= 40)) {
    drawStarfield(reducedMotion.matches ? 0 : now / 1000);
    lastStarFrame = now;
  }
  if (needsRedraw || (animated && now - lastFrameTime > 32)) {
    needsRedraw = false;
    lastFrameTime = now;
    renderScene(reducedMotion.matches ? 0 : now / 1000);
    if (
      !comparisonStarted &&
      elementById("cases").getBoundingClientRect().top < innerHeight * 0.76
    ) {
      comparisonStarted = true;
      runComparison(comparisonIndex);
    }
  }
  if (!reducedMotion.matches) {
    frameId = requestAnimationFrame(animateFrame);
  }
}
document.addEventListener("visibilitychange", scheduleFrame);
addEventListener("resize", resizeDraftFields);
reducedMotion.addEventListener("change", scheduleFrame);
for (const event of ["scroll", "resize", "pageshow"]) {
  addEventListener(event, scheduleFrame, {
    passive: true,
  });
}
bridgeImage.onload = scheduleFrame;
scheduleFrame();
