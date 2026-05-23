const canvas = document.getElementById("space");
const ctx = canvas.getContext("2d");
const folderStatus = document.getElementById("folderStatus");
const viewTitle = document.getElementById("viewTitle");
const planetPanel = document.getElementById("planetPanel");
const emptyState = document.getElementById("emptyState");
const overviewButton = document.getElementById("overviewButton");
const newGalaxyButton = document.getElementById("newGalaxyButton");
const testDueButton = document.getElementById("testDueButton");
const mergeButton = document.getElementById("mergeButton");
const backButton = document.getElementById("backButton");
const emptyTitle = emptyState.querySelector("h2");
const emptyText = emptyState.querySelector("p");

const TWO_PI = Math.PI * 2;

const state = {
  width: 0,
  height: 0,
  dpr: 1,
  config: null,
  currentNotes: [],
  rootNotes: [],
  galaxies: [],
  noteBodies: new Map(),
  overviewLayout: [],
  overviewLayoutKey: "",
  camera: { x: 0, y: 0 },
  interaction: null,
  suppressClickUntil: 0,
  stars: [],
  dust: [],
  activeGalaxyId: null,
  activeGalaxyName: "未归档空间",
  previousSpace: { id: null, name: "未归档空间" },
  mode: "space",
  transition: null,
  hoverTarget: null,
  hoverKey: "",
  pointer: { x: -9999, y: -9999 },
  lastFrame: performance.now(),
  startedAt: performance.now(),
};

init();

async function init() {
  resize();
  seedBackground();
  window.addEventListener("resize", () => {
    resize();
    seedBackground();
    state.overviewLayoutKey = "";
    syncNoteBodies(true);
  });
  canvas.addEventListener("pointermove", handlePointerMove);
  canvas.addEventListener("pointerdown", handlePointerDown);
  canvas.addEventListener("pointerup", handlePointerUp);
  canvas.addEventListener("pointercancel", handlePointerCancel);
  canvas.addEventListener("pointerleave", clearHover);
  canvas.addEventListener("click", handleCanvasClick);
  overviewButton.addEventListener("click", enterOverview);
  newGalaxyButton.addEventListener("click", createBlankGalaxy);
  testDueButton.addEventListener("click", forceCurrentSpaceDue);
  mergeButton.addEventListener("click", mergeCurrentSpace);
  backButton.addEventListener("click", handleBack);
  window.addEventListener("storage", (event) => {
    if (event.key === "review-planet-updated") refreshData();
  });

  await refreshData();
  if (!state.rootNotes.length && state.galaxies.length) {
    state.mode = "overview";
  }
  renderChrome();
  setInterval(refreshData, 15000);
  requestAnimationFrame(draw);
}

function resize() {
  state.dpr = Math.min(window.devicePixelRatio || 1, 2);
  state.width = window.innerWidth;
  state.height = window.innerHeight;
  canvas.width = Math.floor(state.width * state.dpr);
  canvas.height = Math.floor(state.height * state.dpr);
  canvas.style.width = `${state.width}px`;
  canvas.style.height = `${state.height}px`;
  ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
}

function seedBackground() {
  const count = Math.round(Math.min(420, Math.max(160, (state.width * state.height) / 5200)));
  state.stars = Array.from({ length: count }, (_, index) => {
    const seed = randomSeed(index * 97 + state.width * 0.13 + state.height * 0.17);
    return {
      x: seed() * state.width,
      y: seed() * state.height,
      r: 0.35 + seed() * 1.25,
      alpha: 0.18 + seed() * 0.72,
      twinkle: 0.45 + seed() * 1.7,
      depth: 0.25 + seed() * 0.9,
      vx: (seed() - 0.5) * 10,
      vy: (seed() - 0.5) * 7,
      orbit: seed() * TWO_PI,
      hue: seed() > 0.78 ? 36 : seed() > 0.52 ? 170 : 220,
    };
  });

  state.dust = Array.from({ length: 46 }, (_, index) => {
    const seed = randomSeed(index * 233 + 18);
    return {
      x: seed() * state.width,
      y: seed() * state.height,
      r: 80 + seed() * 260,
      alpha: 0.018 + seed() * 0.04,
      hue: [172, 44, 266, 202][index % 4],
      drift: seed() * TWO_PI,
    };
  });
}

async function refreshData() {
  try {
    const currentUrl = state.activeGalaxyId
      ? `/api/notes?galaxyId=${encodeURIComponent(state.activeGalaxyId)}`
      : "/api/notes";
    const [config, currentPayload, rootPayload, galaxiesPayload] = await Promise.all([
      fetchJson("/api/config"),
      fetchJson(currentUrl),
      fetchJson("/api/notes"),
      fetchJson("/api/galaxies"),
    ]);

    state.config = config;
    state.currentNotes = currentPayload.notes;
    state.rootNotes = rootPayload.notes;
    state.galaxies = galaxiesPayload.galaxies;
    state.overviewLayoutKey = "";
    if (state.activeGalaxyId) {
      const active = state.galaxies.find((galaxy) => galaxy.id === state.activeGalaxyId);
      state.activeGalaxyName = active ? active.name : "星系";
    } else {
      state.activeGalaxyName = "未归档空间";
    }

    syncNoteBodies();
    renderChrome();
  } catch (error) {
    folderStatus.textContent = `读取失败：${error.message}`;
  }
}

function syncNoteBodies(forceLayout = false) {
  const wanted = new Set(state.currentNotes.map((note) => note.id));
  for (const note of state.currentNotes) {
    if (!state.noteBodies.has(note.id) || forceLayout) {
      state.noteBodies.set(note.id, createNoteBody(note));
    }
  }
  for (const id of Array.from(state.noteBodies.keys())) {
    if (!wanted.has(id)) state.noteBodies.delete(id);
  }
}

function createNoteBody(note) {
  const seed = randomSeed((note.seed || 0.5) * 10_000_000);
  const margin = Math.min(state.width, state.height) * 0.12 + 36;
  return {
    id: note.id,
    x: margin + seed() * Math.max(120, state.width - margin * 2),
    y: margin + seed() * Math.max(120, state.height - margin * 2),
    vx: (seed() - 0.5) * 9,
    vy: (seed() - 0.5) * 9,
    phase: seed() * TWO_PI,
  };
}

function renderChrome() {
  const dueCount = state.currentNotes.filter((note) => note.schedule.status !== "growing").length;
  const galaxyCount = state.galaxies.length;

  if (state.mode === "overview" || isTransition("to-overview")) {
    viewTitle.textContent = "星系总览";
    folderStatus.textContent = `${galaxyCount} 个空间横向排列`;
    backButton.textContent = "返回";
    backButton.classList.remove("hidden");
    mergeButton.classList.add("hidden");
    newGalaxyButton.classList.remove("hidden");
    testDueButton.classList.add("hidden");
    overviewButton.disabled = true;
    emptyState.classList.add("hidden");
    return;
  }

  viewTitle.textContent = state.activeGalaxyName;
  folderStatus.textContent = state.activeGalaxyId
    ? `${state.currentNotes.length} 颗星球，${dueCount} 颗需要复习`
    : `${state.config?.notesDir || "notes"} · ${state.currentNotes.length} 颗未归档星球 · ${state.galaxies.length} 个星系`;
  backButton.textContent = "未归档";
  backButton.classList.toggle("hidden", !state.activeGalaxyId);
  mergeButton.classList.remove("hidden");
  newGalaxyButton.classList.remove("hidden");
  testDueButton.classList.remove("hidden");
  mergeButton.disabled = state.currentNotes.length === 0;
  testDueButton.disabled = state.currentNotes.length === 0;
  overviewButton.disabled = false;
  if (!state.currentNotes.length) {
    emptyTitle.textContent = state.activeGalaxyId ? "空白星系" : "等待第一颗知识星球";
    emptyText.textContent = state.activeGalaxyId
      ? "这个星系还没有笔记星球，可以先返回未归档空间或在 notes 文件夹中放入笔记。"
      : "notes 文件夹暂无 Markdown 笔记。";
  }
  emptyState.classList.toggle("hidden", state.currentNotes.length > 0);
}

function draw(now = performance.now()) {
  const dt = Math.min(0.05, (now - state.lastFrame) / 1000);
  state.lastFrame = now;
  const time = (now - state.startedAt) / 1000;

  drawBackground(time);
  updateTransition(now);
  applyTransitionCamera(now);

  ctx.save();
  ctx.translate(state.camera.x, state.camera.y);
  if (state.transition?.type === "to-overview") {
    drawSpaceToOverview(dt, time, transitionProgress(now));
  } else if (state.transition?.type === "to-space") {
    drawOverviewToSpace(dt, time, transitionProgress(now));
  } else if (state.mode === "overview") {
    drawOverview(time);
  } else {
    drawSpace(dt, time);
  }
  ctx.restore();

  requestAnimationFrame(draw);
}

function drawBackground(time) {
  const gradient = ctx.createLinearGradient(0, 0, 0, state.height);
  gradient.addColorStop(0, "#02040a");
  gradient.addColorStop(0.44, "#050711");
  gradient.addColorStop(1, "#020206");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, state.width, state.height);

  for (const cloud of state.dust) {
    const x = cloud.x + Math.cos(time * 0.025 + cloud.drift) * 14;
    const y = cloud.y + Math.sin(time * 0.02 + cloud.drift) * 10;
    const g = ctx.createRadialGradient(x, y, 0, x, y, cloud.r);
    g.addColorStop(0, `hsla(${cloud.hue}, 82%, 66%, ${cloud.alpha})`);
    g.addColorStop(0.46, `hsla(${cloud.hue}, 64%, 48%, ${cloud.alpha * 0.36})`);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, cloud.r, 0, TWO_PI);
    ctx.fill();
  }

  for (const star of state.stars) {
    const parallaxX = state.camera.x * star.depth * 0.18;
    const parallaxY = state.camera.y * star.depth * 0.14;
    const x = wrap(star.x + time * star.vx - parallaxX + Math.cos(time * 0.08 + star.orbit) * star.depth * 9, state.width);
    const y = wrap(star.y + time * star.vy - parallaxY + Math.sin(time * 0.07 + star.orbit) * star.depth * 7, state.height);
    const shimmer = 0.58 + Math.sin(time * star.twinkle + star.x * 0.01) * 0.42;
    const trail = Math.min(8, 1.5 + star.depth * 5);
    ctx.strokeStyle = `hsla(${star.hue}, 85%, 82%, ${star.alpha * shimmer * 0.08})`;
    ctx.lineWidth = Math.max(0.5, star.r * 0.55);
    ctx.beginPath();
    ctx.moveTo(x - star.vx * 0.08 - trail * 0.18, y - star.vy * 0.08);
    ctx.lineTo(x, y);
    ctx.stroke();
    ctx.fillStyle = `hsla(${star.hue}, 90%, 88%, ${star.alpha * shimmer * 0.82})`;
    ctx.beginPath();
    ctx.arc(x, y, star.r * star.depth, 0, TWO_PI);
    ctx.fill();
  }
}

function drawSpace(dt, time) {
  let nearest = null;
  let nearestDistance = Infinity;
  const pointer = getWorldPointer();

  for (const note of state.currentNotes) {
    const body = state.noteBodies.get(note.id);
    if (!body) continue;
    updateNoteBody(body, note, dt, time);
    drawNotePlanet(body, note, time);

    const radius = getNoteHitRadius(note);
    const distance = Math.hypot(pointer.x - body.x, pointer.y - body.y);
    if (distance < radius + 18 && distance < nearestDistance) {
      nearest = { type: "note", note, body };
      nearestDistance = distance;
    }
  }

  setHover(nearest);
}

function drawSpaceToOverview(dt, time, rawProgress) {
  const p = easeInOutCubic(rawProgress);
  const target = getOverviewLayout().find((item) => item.id === currentSpaceId()) || centerPoint();
  drawTransformedSpace(dt, time, target.x, target.y, 1 - p * 0.72, 1 - p * 0.45);

  ctx.save();
  ctx.globalAlpha = p;
  drawOverview(time, { interactive: false, selectedId: currentSpaceId() });
  ctx.restore();
  setHover(null);
}

function drawOverviewToSpace(dt, time, rawProgress) {
  const p = easeInOutCubic(rawProgress);
  const source = state.transition?.source || centerPoint();

  ctx.save();
  ctx.globalAlpha = 1 - p;
  drawOverview(time, { interactive: false, selectedId: state.transition?.targetId });
  ctx.restore();

  drawTransformedSpace(dt, time, source.x, source.y, 0.28 + p * 0.72, 0.35 + p * 0.65);
  setHover(null);
}

function drawTransformedSpace(dt, time, anchorX, anchorY, scale, alpha) {
  const center = centerPoint();
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(anchorX, anchorY);
  ctx.scale(scale, scale);
  ctx.translate(-center.x, -center.y);
  for (const note of state.currentNotes) {
    const body = state.noteBodies.get(note.id);
    if (!body) continue;
    updateNoteBody(body, note, dt, time);
    drawNotePlanet(body, note, time, { labelMinScale: scale });
  }
  ctx.restore();
}

function drawOverview(time, options = {}) {
  const items = getOverviewLayout();
  let nearest = null;
  let nearestDistance = Infinity;
  const pointer = getWorldPointer();

  for (const item of items) {
    drawOverviewGalaxy(item, time, options.selectedId === item.id);

    if (options.interactive === false) continue;
    const distance = Math.hypot(pointer.x - item.x, pointer.y - item.y);
    if (distance < item.hitRadius && distance < nearestDistance) {
      nearest = { type: "overview-galaxy", item };
      nearestDistance = distance;
    }
  }

  if (options.interactive !== false) setHover(nearest);
}

function drawOverviewGalaxy(item, time, selected) {
  const dueRatio = item.noteCount ? item.dueCount / item.noteCount : 0;
  const hue = dueRatio > 0 ? 42 - dueRatio * 28 : 204;
  const pulse = 1 + Math.sin(time * 1.2 + item.seed * 9) * 0.025;
  const radius = item.radius * pulse;

  const aura = ctx.createRadialGradient(item.x, item.y, 0, item.x, item.y, radius * 2.6);
  aura.addColorStop(0, `hsla(${hue}, 92%, 68%, ${selected ? 0.3 : 0.18})`);
  aura.addColorStop(0.42, `hsla(${hue + 38}, 72%, 54%, ${selected ? 0.12 : 0.07})`);
  aura.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(item.x, item.y, radius * 2.6, 0, TWO_PI);
  ctx.fill();

  ctx.save();
  ctx.translate(item.x, item.y);
  ctx.rotate(time * 0.08 + item.seed * TWO_PI);
  ctx.scale(1.45, 0.58);
  ctx.strokeStyle = `hsla(${hue}, 94%, 74%, ${0.28 + dueRatio * 0.28})`;
  ctx.lineWidth = selected ? 2.2 : 1.4;
  ctx.beginPath();
  ctx.arc(0, 0, radius * 1.02, 0, TWO_PI);
  ctx.stroke();
  ctx.restore();

  for (const mini of item.minis) {
    const a = mini.angle + time * mini.speed;
    const px = item.x + Math.cos(a) * mini.distance * 1.34;
    const py = item.y + Math.sin(a) * mini.distance * 0.72;
    const miniHue = mini.status === "blackhole" ? 354 : mini.status === "due" ? 28 : hue + mini.hueShift;
    ctx.fillStyle = `hsla(${miniHue}, 94%, ${mini.status === "blackhole" ? 34 : 76}%, ${mini.alpha})`;
    ctx.beginPath();
    ctx.arc(px, py, mini.radius, 0, TWO_PI);
    ctx.fill();
    if (mini.status === "due") {
      ctx.strokeStyle = "rgba(255, 176, 90, 0.45)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(px, py, mini.radius * 2.2, 0, TWO_PI);
      ctx.stroke();
    }
  }

  ctx.fillStyle = "rgba(255,255,255,0.94)";
  ctx.beginPath();
  ctx.arc(item.x, item.y, 2.2, 0, TWO_PI);
  ctx.fill();

  drawOverviewLabel(item, selected || state.hoverTarget?.item?.id === item.id);
}

function drawOverviewLabel(item, active) {
  const label = fitLabel(item.name, 14);
  const countText = `${item.noteCount} 颗`;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "13px Inter, Segoe UI, Microsoft YaHei, sans-serif";
  const width = Math.max(ctx.measureText(label).width, ctx.measureText(countText).width) + 24;
  const y = item.y + item.radius + 34;
  ctx.fillStyle = active ? "rgba(8, 15, 22, 0.72)" : "rgba(5, 9, 16, 0.5)";
  roundedRect(item.x - width / 2, y - 20, width, 40, 8);
  ctx.fill();
  ctx.strokeStyle = active ? "rgba(130, 247, 223, 0.38)" : "rgba(255, 255, 255, 0.12)";
  ctx.stroke();
  ctx.fillStyle = "rgba(238, 244, 255, 0.92)";
  ctx.fillText(label, item.x, y - 6);
  ctx.font = "11px Inter, Segoe UI, Microsoft YaHei, sans-serif";
  ctx.fillStyle = item.dueCount ? "#ffd0a8" : "rgba(223, 232, 255, 0.62)";
  ctx.fillText(item.dueCount ? `${countText} · ${item.dueCount} 待复习` : countText, item.x, y + 10);
  ctx.restore();
}

function updateNoteBody(body, note, dt, time) {
  if (body.dragging) return;
  const radius = getNoteHitRadius(note);
  body.x += (body.vx + Math.cos(time * 0.2 + body.phase) * 2.6) * dt;
  body.y += (body.vy + Math.sin(time * 0.17 + body.phase) * 2.2) * dt;
  keepBodyInView(body, radius);
}

function keepBodyInView(body, radius) {
  const pad = Math.max(42, radius + 22);
  const minX = -state.width * 0.35 + pad;
  const maxX = state.width * 1.35 - pad;
  const minY = -state.height * 0.35 + pad;
  const maxY = state.height * 1.35 - pad;
  if (body.x < minX) {
    body.x = minX;
    body.vx = Math.abs(body.vx);
  }
  if (body.x > maxX) {
    body.x = maxX;
    body.vx = -Math.abs(body.vx);
  }
  if (body.y < minY) {
    body.y = minY;
    body.vy = Math.abs(body.vy);
  }
  if (body.y > maxY) {
    body.y = maxY;
    body.vy = -Math.abs(body.vy);
  }
}

function drawNotePlanet(body, note, time, options = {}) {
  const radius = note.visual.radius;
  const status = note.schedule.status;
  const style = planetStyleForNote(note);
  const labelsAllowed = (options.labelMinScale ?? 1) > 0.62;

  if (status === "blackhole") {
    drawBlackhole(body, note, time);
    if (labelsAllowed) drawPlanetLabel(body, note.topic, radius, true);
    return;
  }

  const planet = ctx.createRadialGradient(
    body.x - radius * 0.32,
    body.y - radius * 0.38,
    radius * 0.15,
    body.x,
    body.y,
    radius * 1.2,
  );
  planet.addColorStop(0, style.highlight);
  planet.addColorStop(0.18, style.light);
  planet.addColorStop(0.62, style.mid);
  planet.addColorStop(1, style.dark);
  ctx.fillStyle = planet;
  ctx.beginPath();
  ctx.arc(body.x, body.y, radius, 0, TWO_PI);
  ctx.fill();
  drawPlanetTexture(body, note, time, style);
  drawPlanetSurfaceParticles(body, note, time, style);

  if (status === "due") {
    drawDueRing(body, note, time, radius);
  }

  if (labelsAllowed && note.visual.labelVisible) {
    drawPlanetLabel(body, note.topic, radius, status === "due");
  }
}

function drawPlanetTexture(body, note, time, style) {
  const radius = note.visual.radius;
  ctx.save();
  ctx.beginPath();
  ctx.arc(body.x, body.y, radius * 0.98, 0, TWO_PI);
  ctx.clip();

  if (style.kind === "gas") {
    for (let index = -3; index <= 3; index += 1) {
      const y = body.y + index * radius * 0.24 + Math.sin(time * 0.55 + index) * radius * 0.035;
      ctx.strokeStyle = index % 2 === 0 ? style.bandA : style.bandB;
      ctx.lineWidth = Math.max(2, radius * 0.12);
      ctx.beginPath();
      ctx.ellipse(body.x, y, radius * 1.04, radius * 0.18, Math.sin(index) * 0.08, 0, TWO_PI);
      ctx.stroke();
    }
  } else if (style.kind === "rock") {
    for (let index = 0; index < 9; index += 1) {
      const a = index * 2.399 + style.seed * 8;
      const d = radius * (0.18 + ((index * 17) % 9) / 14);
      const crater = radius * (0.06 + (index % 4) * 0.018);
      ctx.fillStyle = style.markA;
      ctx.beginPath();
      ctx.arc(body.x + Math.cos(a) * d, body.y + Math.sin(a) * d, crater, 0, TWO_PI);
      ctx.fill();
      ctx.strokeStyle = style.markB;
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
  } else if (style.kind === "ice") {
    for (let index = 0; index < 12; index += 1) {
      const a = index * 1.37 + style.seed * 4;
      ctx.strokeStyle = index % 2 ? style.markA : style.markB;
      ctx.lineWidth = Math.max(0.7, radius * 0.025);
      ctx.beginPath();
      ctx.moveTo(body.x + Math.cos(a) * radius * 0.12, body.y + Math.sin(a) * radius * 0.12);
      ctx.lineTo(body.x + Math.cos(a + 0.42) * radius * 0.88, body.y + Math.sin(a + 0.42) * radius * 0.88);
      ctx.stroke();
    }
  } else if (style.kind === "lava") {
    for (let index = 0; index < 8; index += 1) {
      const a = index * 1.91 + style.seed * 5 + Math.sin(time * 0.25 + index) * 0.06;
      ctx.strokeStyle = index % 2 ? style.markA : style.markB;
      ctx.lineWidth = Math.max(1, radius * 0.04);
      ctx.beginPath();
      ctx.moveTo(body.x + Math.cos(a) * radius * 0.12, body.y + Math.sin(a) * radius * 0.12);
      ctx.quadraticCurveTo(
        body.x + Math.cos(a + 0.7) * radius * 0.42,
        body.y + Math.sin(a - 0.5) * radius * 0.34,
        body.x + Math.cos(a + 1.1) * radius * 0.86,
        body.y + Math.sin(a + 1.1) * radius * 0.86,
      );
      ctx.stroke();
    }
  } else {
    for (let index = 0; index < 7; index += 1) {
      const a = index * 2.399 + style.seed * 6;
      const d = radius * (0.16 + ((index * 11) % 8) / 12);
      ctx.fillStyle = index % 2 ? style.markA : style.markB;
      ctx.beginPath();
      ctx.ellipse(
        body.x + Math.cos(a) * d,
        body.y + Math.sin(a) * d,
        radius * (0.12 + (index % 3) * 0.035),
        radius * (0.045 + (index % 2) * 0.03),
        a,
        0,
        TWO_PI,
      );
      ctx.fill();
    }
  }

  const shade = ctx.createRadialGradient(body.x - radius * 0.2, body.y - radius * 0.18, radius * 0.2, body.x, body.y, radius * 1.08);
  shade.addColorStop(0, "rgba(255,255,255,0)");
  shade.addColorStop(0.66, "rgba(0,0,0,0.08)");
  shade.addColorStop(1, "rgba(0,0,0,0.42)");
  ctx.fillStyle = shade;
  ctx.beginPath();
  ctx.arc(body.x, body.y, radius, 0, TWO_PI);
  ctx.fill();
  ctx.restore();
}

function drawPlanetSurfaceParticles(body, note, time, style) {
  const radius = note.visual.radius;
  const count = Math.max(14, Math.min(70, Math.round(radius * 2.4 + note.reviewCount * 4)));
  for (let index = 0; index < count; index += 1) {
    const seedAngle = index * 2.399 + body.phase;
    const drift = Math.sin(time * 0.7 + index * 1.71) * 0.09;
    const distance = Math.sqrt(((index * 29) % count) / count) * radius * 0.88;
    const x = body.x + Math.cos(seedAngle + drift) * distance;
    const y = body.y + Math.sin(seedAngle + drift) * distance;
    const light = 68 + ((index * 13) % 18);
    const alpha = 0.16 + note.visual.glow * 0.22;
    ctx.fillStyle = `hsla(${style.hue + ((index % 5) - 2) * 9}, ${style.saturation}%, ${light}%, ${alpha})`;
    ctx.beginPath();
    ctx.arc(x, y, 0.7 + (index % 3) * 0.22, 0, TWO_PI);
    ctx.fill();
  }
}

function drawDueRing(body, note, time, radius) {
  const red = note.schedule.overdueRatio;
  const hue = 178 - red * 176;
  const ringRadius = radius * (2.35 + Math.sin(time * 2.4 + body.phase) * 0.08);
  const particleCount = 128;

  ctx.save();
  ctx.translate(body.x, body.y);
  ctx.rotate(Math.sin(time * 0.42 + body.phase) * 0.12);
  ctx.scale(1, 0.46);

  for (let index = 0; index < particleCount; index += 1) {
    const lane = index % 4;
    const a = (index / particleCount) * TWO_PI + time * (0.52 + red * 0.72 + lane * 0.03);
    const wave = Math.sin(index * 12.7 + time * 3.2);
    const jitter = 1 + wave * 0.045 + (lane - 1.5) * 0.018;
    const size = 0.9 + lane * 0.28 + red * 0.95 + Math.max(0, wave) * 0.45;
    const alpha = 0.16 + red * 0.36 + Math.max(0, wave) * 0.16;
    ctx.fillStyle = `hsla(${hue + (index % 3) * 12}, 100%, ${72 - red * 8}%, ${alpha})`;
    ctx.beginPath();
    ctx.arc(Math.cos(a) * ringRadius * jitter, Math.sin(a) * ringRadius * jitter, size, 0, TWO_PI);
    ctx.fill();
  }
  ctx.restore();

  const burstCount = 44;
  for (let index = 0; index < burstCount; index += 1) {
    const a = index * 2.399 + time * (0.35 + red * 0.6) + body.phase;
    const d = radius * (2.3 + ((index * 17) % 11) * 0.16 + Math.sin(time * 2 + index) * 0.08);
    const px = body.x + Math.cos(a) * d;
    const py = body.y + Math.sin(a) * d;
    ctx.fillStyle = `hsla(${hue}, 100%, ${70 - red * 9}%, ${0.14 + red * 0.22})`;
    ctx.beginPath();
    ctx.arc(px, py, 1.2 + red * 1.1, 0, TWO_PI);
    ctx.fill();
  }
}

function drawBlackhole(body, note, time) {
  const radius = note.visual.radius;
  const growth = note.schedule.blackholeGrowth;
  const diskRadius = radius * (2.25 + growth * 0.5);
  const glow = ctx.createRadialGradient(body.x, body.y, radius * 0.3, body.x, body.y, diskRadius * 2.4);
  glow.addColorStop(0, "rgba(255, 71, 87, 0.28)");
  glow.addColorStop(0.28, "rgba(255, 179, 92, 0.13)");
  glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(body.x, body.y, diskRadius * 2.4, 0, TWO_PI);
  ctx.fill();

  ctx.save();
  ctx.translate(body.x, body.y);
  ctx.rotate(time * 0.56 + body.phase);
  ctx.scale(1, 0.38);
  for (let layer = 0; layer < 3; layer += 1) {
    ctx.strokeStyle = [
      `rgba(255, 89, 99, ${0.52 - layer * 0.11})`,
      `rgba(255, 183, 94, ${0.34 - layer * 0.07})`,
      `rgba(138, 91, 255, ${0.22 - layer * 0.04})`,
    ][layer];
    ctx.lineWidth = 2.2 - layer * 0.4;
    ctx.beginPath();
    ctx.arc(0, 0, diskRadius + layer * 8, Math.PI * 0.12, Math.PI * 1.88);
    ctx.stroke();
  }
  ctx.restore();

  for (let index = 0; index < 86; index += 1) {
    const spiral = index / 86;
    const angle = spiral * Math.PI * 9 - time * (1.3 + growth) + body.phase;
    const distance = radius * (0.85 + spiral * 2.7);
    const px = body.x + Math.cos(angle) * distance;
    const py = body.y + Math.sin(angle) * distance * 0.72;
    ctx.fillStyle = `rgba(${220 + (index % 35)}, ${62 + (index % 60)}, ${80 + (index % 40)}, ${0.08 + spiral * 0.22})`;
    ctx.beginPath();
    ctx.arc(px, py, 0.8 + spiral * 1.4, 0, TWO_PI);
    ctx.fill();
  }

  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.arc(body.x, body.y, radius * 0.88, 0, TWO_PI);
  ctx.fill();

  const horizon = ctx.createRadialGradient(body.x, body.y, radius * 0.6, body.x, body.y, radius * 1.18);
  horizon.addColorStop(0, "rgba(0,0,0,0)");
  horizon.addColorStop(0.62, "rgba(255, 66, 84, 0.18)");
  horizon.addColorStop(1, "rgba(255, 66, 84, 0.45)");
  ctx.fillStyle = horizon;
  ctx.beginPath();
  ctx.arc(body.x, body.y, radius * 1.18, 0, TWO_PI);
  ctx.fill();
}

function drawPlanetLabel(body, text, radius, urgent) {
  const maxWidth = Math.min(180, Math.max(72, state.width * 0.28));
  const label = fitLabel(text, 16);
  ctx.save();
  ctx.font = "12px Inter, Segoe UI, Microsoft YaHei, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const y = body.y + radius + 18;
  const width = Math.min(maxWidth, ctx.measureText(label).width + 18);
  ctx.fillStyle = urgent ? "rgba(42, 12, 18, 0.58)" : "rgba(5, 9, 16, 0.48)";
  roundedRect(body.x - width / 2, y - 12, width, 24, 7);
  ctx.fill();
  ctx.strokeStyle = urgent ? "rgba(255, 93, 108, 0.34)" : "rgba(255, 255, 255, 0.13)";
  ctx.stroke();
  ctx.fillStyle = urgent ? "#ffd7dc" : "rgba(238, 244, 255, 0.86)";
  ctx.fillText(label, body.x, y + 0.5);
  ctx.restore();
}

function roundedRect(x, y, width, height, radius) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function getOverviewLayout() {
  const layoutKey = [
    state.width,
    state.height,
    state.galaxies.map((galaxy) => `${galaxy.id}:${galaxy.noteCount}:${galaxy.dueCount}:${galaxy.blackholeCount}:${Math.round(galaxy.mass)}`).join(","),
  ].join("|");
  if (state.overviewLayoutKey === layoutKey) {
    return state.overviewLayout;
  }

  const items = [];
  for (const galaxy of state.galaxies) {
    items.push(makeOverviewItem({
      ...galaxy,
      notes: galaxy.notes,
    }));
  }

  const count = items.length;
  if (!count) {
    state.overviewLayout = items;
    state.overviewLayoutKey = layoutKey;
    return items;
  }
  const spacing = count === 1
    ? 0
    : Math.max(170, Math.min(290, (state.width - 180) / Math.max(1, count - 1)));
  const startX = state.width / 2 - ((count - 1) * spacing) / 2;
  const y = Math.max(230, state.height * 0.56);

  state.overviewLayout = items.map((item, index) => ({
    ...item,
    x: startX + index * spacing,
    y,
    hitRadius: item.radius + 52,
  }));
  state.overviewLayoutKey = layoutKey;
  return state.overviewLayout;
}

function makeOverviewItem(source) {
  const seed = source.seed || 0.5;
  const noteCount = Number.isFinite(source.noteCount) ? source.noteCount : source.notes.length;
  const mass = source.mass || source.notes.reduce((sum, note) => sum + (note.visual?.mass || note.radius || 4), 0);
  const radius = Math.max(34, Math.min(68, 30 + Math.sqrt(Math.max(1, mass)) * 2.2 + Math.sqrt(noteCount) * 3));
  const minis = makeMiniPlanets(source.notes, seed, radius);
  return {
    id: source.id,
    name: source.name,
    noteCount,
    dueCount: source.dueCount || 0,
    blackholeCount: source.blackholeCount || 0,
    seed,
    mass,
    radius,
    minis,
  };
}

function makeMiniPlanets(notes, seedValue, radius) {
  const seed = randomSeed(seedValue * 999999);
  if (!notes.length) return [];
  const visibleNotes = notes;
  const repeats = Math.max(10, Math.min(56, visibleNotes.length * 8));
  const minis = [];

  for (let index = 0; index < repeats; index += 1) {
    const note = visibleNotes[index % visibleNotes.length];
    const status = note.schedule?.status || note.status || "growing";
    const baseRadius = note.visual?.radius || note.radius || 4;
    minis.push({
      status,
      angle: seed() * TWO_PI,
      distance: Math.pow(seed(), 0.58) * radius,
      radius: Math.max(1.6, Math.min(5.5, baseRadius * 0.28 + seed() * 1.6)),
      speed: 0.035 + seed() * 0.07,
      alpha: 0.3 + seed() * 0.48,
      hueShift: seed() * 60 - 20,
    });
  }

  return minis;
}

function showPanel(target) {
  if (!target) {
    planetPanel.classList.add("hidden");
    return;
  }

  planetPanel.classList.remove("hidden");
  if (target.type === "overview-galaxy") {
    const item = target.item;
    planetPanel.innerHTML = `
      <h2>${escapeHtml(item.name)}</h2>
      <p>点击进入这个星系，星系会从缩略状态放大。</p>
      <dl>
        <dt>星球</dt><dd>${item.noteCount} 颗</dd>
        <dt>待复习</dt><dd>${item.dueCount} 颗</dd>
        <dt>黑洞</dt><dd>${item.blackholeCount} 颗</dd>
      </dl>
      <div class="status-pill ${item.dueCount ? "due" : ""}">${item.dueCount ? "有复习提醒" : "稳定运行"}</div>
    `;
    return;
  }

  const note = target.note;
  const statusText = {
    growing: "成长中",
    due: "需要复习",
    blackhole: "严重逾期",
  }[note.schedule.status];
  planetPanel.innerHTML = `
    <h2>${escapeHtml(note.topic)}</h2>
    <p>${escapeHtml(note.relPath)}</p>
    <dl>
      <dt>放入</dt><dd>${formatDate(note.addedAt)}</dd>
      <dt>复习</dt><dd>${note.reviewCount} 次</dd>
      <dt>下次</dt><dd>${formatDate(note.schedule.dueAt)}</dd>
      <dt>间隔</dt><dd>${note.schedule.intervalDays} 天</dd>
    </dl>
    <div class="status-pill ${note.schedule.status}">${statusText}，点击打开笔记</div>
  `;
}

function setHover(target) {
  const nextKey = getHoverKey(target);
  if (state.hoverKey === nextKey) {
    state.hoverTarget = target;
    canvas.style.cursor = target ? "pointer" : "default";
    return;
  }
  state.hoverKey = nextKey;
  state.hoverTarget = target;
  canvas.style.cursor = target ? "pointer" : "default";
  showPanel(target);
}

function getHoverKey(target) {
  if (!target) return "";
  if (target.type === "note") return `note:${target.note.id}:${target.note.schedule.status}:${target.note.reviewCount}`;
  if (target.type === "overview-galaxy") return `overview:${target.item.id}:${target.item.noteCount}:${target.item.dueCount}`;
  return target.type;
}

function clearHover() {
  if (state.interaction) return;
  state.pointer.x = -9999;
  state.pointer.y = -9999;
  setHover(null);
}

function handlePointerMove(event) {
  const rect = canvas.getBoundingClientRect();
  state.pointer.x = event.clientX - rect.left;
  state.pointer.y = event.clientY - rect.top;
  updatePointerInteraction(event);
}

function handlePointerDown(event) {
  if (state.transition || event.button !== 0) return;
  const rect = canvas.getBoundingClientRect();
  state.pointer.x = event.clientX - rect.left;
  state.pointer.y = event.clientY - rect.top;
  const world = getWorldPointer();
  const target = findTargetAt(world);
  const noteTarget = target?.type === "note" ? target : null;
  if (noteTarget) {
    noteTarget.body.dragging = false;
  }
  state.interaction = {
    pointerId: event.pointerId,
    type: noteTarget ? "hold-note" : "pan",
    target: noteTarget,
    startX: state.pointer.x,
    startY: state.pointer.y,
    lastX: state.pointer.x,
    lastY: state.pointer.y,
    startWorldX: world.x,
    startWorldY: world.y,
    offsetX: noteTarget ? noteTarget.body.x - world.x : 0,
    offsetY: noteTarget ? noteTarget.body.y - world.y : 0,
    readyAt: performance.now() + 220,
    moved: false,
    dragged: false,
  };
  canvas.setPointerCapture?.(event.pointerId);
}

function updatePointerInteraction(event) {
  const interaction = state.interaction;
  if (!interaction) return;

  const dx = state.pointer.x - interaction.lastX;
  const dy = state.pointer.y - interaction.lastY;
  const totalDx = state.pointer.x - interaction.startX;
  const totalDy = state.pointer.y - interaction.startY;
  const movedDistance = Math.hypot(totalDx, totalDy);
  if (movedDistance > 4) interaction.moved = true;

  if (interaction.type === "pan") {
    state.camera.x += dx;
    state.camera.y += dy;
    clampCamera();
    interaction.dragged = interaction.dragged || movedDistance > 5;
  } else if (interaction.type === "hold-note") {
    if (performance.now() >= interaction.readyAt || movedDistance > 10) {
      interaction.type = "drag-note";
      interaction.target.body.dragging = true;
      interaction.dragged = true;
      setHover(interaction.target);
    }
  }

  if (interaction.type === "drag-note") {
    const world = getWorldPointer();
    const body = interaction.target.body;
    body.x = world.x + interaction.offsetX;
    body.y = world.y + interaction.offsetY;
    body.vx = clamp(dx * 2.4, -18, 18);
    body.vy = clamp(dy * 2.4, -18, 18);
    keepBodyInView(body, getNoteHitRadius(interaction.target.note));
  }

  interaction.lastX = state.pointer.x;
  interaction.lastY = state.pointer.y;
  event.preventDefault();
}

function handlePointerUp(event) {
  const interaction = state.interaction;
  if (!interaction) return;
  canvas.releasePointerCapture?.(interaction.pointerId);

  if (interaction.target?.body) {
    interaction.target.body.dragging = false;
  }

  const wasDrag = interaction.dragged || Math.hypot(state.pointer.x - interaction.startX, state.pointer.y - interaction.startY) > 6;
  state.interaction = null;
  if (wasDrag) {
    state.suppressClickUntil = performance.now() + 320;
    setHover(findTargetAt(getWorldPointer()));
    event.preventDefault();
    return;
  }

  const target = findTargetAt(getWorldPointer());
  setHover(target);
  triggerTarget(target);
  state.suppressClickUntil = performance.now() + 320;
}

function handlePointerCancel(event) {
  const interaction = state.interaction;
  if (interaction?.target?.body) {
    interaction.target.body.dragging = false;
  }
  if (interaction) {
    canvas.releasePointerCapture?.(interaction.pointerId);
  }
  state.interaction = null;
  clearHover();
  event.preventDefault();
}

function handleCanvasClick() {
  if (performance.now() < state.suppressClickUntil) return;
  if (!state.hoverTarget || state.transition) return;
  triggerTarget(state.hoverTarget);
}

function triggerTarget(target) {
  if (!target || state.transition) return;
  if (target.type === "note") {
    window.open(`/reader.html?id=${encodeURIComponent(target.note.id)}`, "_blank", "noopener,noreferrer");
    return;
  }
  if (target.type === "overview-galaxy") {
    enterSpaceFromOverview(target.item);
  }
}

function getWorldPointer() {
  return {
    x: state.pointer.x - state.camera.x,
    y: state.pointer.y - state.camera.y,
  };
}

function findTargetAt(point) {
  if (state.mode === "overview" || state.transition?.type === "to-overview") {
    return findOverviewTargetAt(point);
  }
  return findNoteTargetAt(point);
}

function findNoteTargetAt(point) {
  let nearest = null;
  let nearestDistance = Infinity;
  for (const note of state.currentNotes) {
    const body = state.noteBodies.get(note.id);
    if (!body) continue;
    const radius = getNoteHitRadius(note);
    const distance = Math.hypot(point.x - body.x, point.y - body.y);
    if (distance < radius + 18 && distance < nearestDistance) {
      nearest = { type: "note", note, body };
      nearestDistance = distance;
    }
  }
  return nearest;
}

function findOverviewTargetAt(point) {
  let nearest = null;
  let nearestDistance = Infinity;
  for (const item of getOverviewLayout()) {
    const distance = Math.hypot(point.x - item.x, point.y - item.y);
    if (distance < item.hitRadius && distance < nearestDistance) {
      nearest = { type: "overview-galaxy", item };
      nearestDistance = distance;
    }
  }
  return nearest;
}

function clampCamera() {
  const maxX = Math.max(120, state.width * 0.38);
  const maxY = Math.max(90, state.height * 0.34);
  state.camera.x = clamp(state.camera.x, -maxX, maxX);
  state.camera.y = clamp(state.camera.y, -maxY, maxY);
}

async function enterOverview() {
  if (state.transition || state.mode === "overview") return;
  state.previousSpace = {
    id: state.activeGalaxyId,
    name: state.activeGalaxyName,
  };
  const target = getOverviewLayout().find((item) => item.id === currentSpaceId()) || centerPoint();
  state.transition = {
    type: "to-overview",
    startedAt: performance.now(),
    duration: 900,
    target,
    startCamera: { ...state.camera },
    endCamera: { x: 0, y: 0 },
  };
  renderChrome();
}

async function enterSpaceFromOverview(item) {
  if (state.transition) return;
  const id = item.id === "root" ? null : item.id;
  const name = item.id === "root" ? "未归档空间" : item.name;
  state.activeGalaxyId = id;
  state.activeGalaxyName = name;
  state.noteBodies.clear();
  await refreshData();
  state.transition = {
    type: "to-space",
    startedAt: performance.now(),
    duration: 900,
    source: { x: item.x, y: item.y },
    targetId: item.id,
    startCamera: { ...state.camera },
    endCamera: { x: 0, y: 0 },
  };
  renderChrome();
}

async function handleBack() {
  if (state.transition) return;
  if (state.mode === "overview") {
    const item = getOverviewLayout().find((overviewItem) => overviewItem.id === currentSpaceId());
    await enterSpaceFromOverview(item || {
      id: state.previousSpace.id || "root",
      name: state.previousSpace.name || "未归档空间",
      x: state.width / 2,
      y: state.height / 2,
    });
    return;
  }
  if (state.activeGalaxyId) {
    await setCurrentSpace(null, "未归档空间");
  }
}

async function setCurrentSpace(id, name) {
  state.activeGalaxyId = id;
  state.activeGalaxyName = name || "未归档空间";
  state.camera.x = 0;
  state.camera.y = 0;
  state.noteBodies.clear();
  await refreshData();
}

async function createBlankGalaxy() {
  if (state.transition) return;
  const name = window.prompt("输入空白星系名称");
  if (!name || !name.trim()) return;

  newGalaxyButton.disabled = true;
  try {
    await fetchJson("/api/galaxies", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        name: name.trim(),
        blank: true,
        noteIds: [],
      }),
    });
    await refreshData();
    state.mode = "overview";
    renderChrome();
  } catch (error) {
    window.alert(error.message || "新建星系失败");
  } finally {
    newGalaxyButton.disabled = false;
  }
}

async function forceCurrentSpaceDue() {
  if (!state.currentNotes.length || state.transition || state.mode !== "space") return;
  testDueButton.disabled = true;
  try {
    await fetchJson("/api/test/due", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        noteIds: state.currentNotes.map((note) => note.id),
      }),
    });
    await refreshData();
  } catch (error) {
    window.alert(error.message || "测试失败");
  } finally {
    testDueButton.disabled = false;
  }
}

async function mergeCurrentSpace() {
  if (!state.currentNotes.length || state.mode !== "space") return;
  const name = window.prompt("输入星系名称");
  if (!name || !name.trim()) return;

  mergeButton.disabled = true;
  try {
    const result = await fetchJson("/api/galaxies", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({
        name: name.trim(),
        noteIds: state.currentNotes.map((note) => note.id),
      }),
    });
    state.activeGalaxyId = null;
    state.activeGalaxyName = "未归档空间";
    state.noteBodies.clear();
    await refreshData();
    if (result.galaxy) {
      folderStatus.textContent = `已合并为 ${result.galaxy.name}，并移动到 notes/${result.galaxy.folder}`;
    }
  } catch (error) {
    window.alert(error.message || "合并失败");
  } finally {
    mergeButton.disabled = false;
  }
}

function updateTransition(now) {
  if (!state.transition) return;
  if (transitionProgress(now) < 1) return;

  const type = state.transition.type;
  if (state.transition.endCamera) {
    state.camera.x = state.transition.endCamera.x;
    state.camera.y = state.transition.endCamera.y;
  }
  state.transition = null;
  state.mode = type === "to-overview" ? "overview" : "space";
  renderChrome();
}

function applyTransitionCamera(now) {
  const transition = state.transition;
  if (!transition?.startCamera || !transition?.endCamera) return;
  const p = easeInOutCubic(transitionProgress(now));
  state.camera.x = lerp(transition.startCamera.x, transition.endCamera.x, p);
  state.camera.y = lerp(transition.startCamera.y, transition.endCamera.y, p);
}

function transitionProgress(now) {
  if (!state.transition) return 1;
  return clamp((now - state.transition.startedAt) / state.transition.duration, 0, 1);
}

function isTransition(type) {
  return state.transition?.type === type;
}

function currentSpaceId() {
  return state.activeGalaxyId || "root";
}

function centerPoint() {
  return {
    x: state.width / 2,
    y: state.height / 2,
  };
}

function getNoteHitRadius(note) {
  if (note.schedule.status === "due") return note.visual.radius * 2.4;
  if (note.schedule.status === "blackhole") return note.visual.radius * 2.1;
  return Math.max(16, note.visual.radius * 1.8);
}

function hueForNote(note) {
  const seed = Math.round((note.seed || 0.5) * 360);
  return [174, 202, 48, 266, 334, 118][seed % 6] + (seed % 19) - 9;
}

function planetStyleForNote(note) {
  const seed = note.seed || 0.5;
  const index = Math.floor(seed * 1000) % 6;
  const styles = [
    {
      kind: "ocean",
      hue: 184,
      saturation: 84,
      highlight: "rgba(236,255,255,0.96)",
      light: "hsl(178, 86%, 66%)",
      mid: "hsl(199, 70%, 39%)",
      dark: "rgba(4, 21, 35, 0.94)",
      markA: "rgba(149, 244, 196, 0.26)",
      markB: "rgba(220, 255, 245, 0.16)",
    },
    {
      kind: "rock",
      hue: 36,
      saturation: 58,
      highlight: "rgba(255,241,211,0.92)",
      light: "hsl(38, 72%, 64%)",
      mid: "hsl(24, 48%, 38%)",
      dark: "rgba(34, 20, 15, 0.96)",
      markA: "rgba(80, 48, 34, 0.28)",
      markB: "rgba(255, 226, 174, 0.18)",
    },
    {
      kind: "ice",
      hue: 207,
      saturation: 62,
      highlight: "rgba(255,255,255,0.98)",
      light: "hsl(196, 78%, 80%)",
      mid: "hsl(218, 54%, 50%)",
      dark: "rgba(12, 22, 48, 0.96)",
      markA: "rgba(220, 255, 255, 0.34)",
      markB: "rgba(119, 178, 255, 0.28)",
    },
    {
      kind: "gas",
      hue: 278,
      saturation: 74,
      highlight: "rgba(252,239,255,0.95)",
      light: "hsl(283, 82%, 66%)",
      mid: "hsl(247, 62%, 42%)",
      dark: "rgba(17, 12, 42, 0.96)",
      bandA: "rgba(255, 206, 246, 0.22)",
      bandB: "rgba(94, 255, 216, 0.18)",
      markA: "rgba(255, 206, 246, 0.22)",
      markB: "rgba(94, 255, 216, 0.18)",
    },
    {
      kind: "lava",
      hue: 7,
      saturation: 88,
      highlight: "rgba(255,228,189,0.92)",
      light: "hsl(18, 90%, 61%)",
      mid: "hsl(354, 66%, 32%)",
      dark: "rgba(20, 7, 8, 0.98)",
      markA: "rgba(255, 178, 65, 0.58)",
      markB: "rgba(255, 70, 60, 0.42)",
    },
    {
      kind: "forest",
      hue: 123,
      saturation: 62,
      highlight: "rgba(232,255,214,0.92)",
      light: "hsl(118, 68%, 62%)",
      mid: "hsl(156, 58%, 33%)",
      dark: "rgba(6, 27, 21, 0.96)",
      markA: "rgba(208, 246, 116, 0.24)",
      markB: "rgba(30, 111, 79, 0.34)",
    },
  ];
  return {
    ...styles[index],
    seed,
  };
}

async function fetchJson(url, options) {
  const response = await fetch(url, options);
  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(payload.message || payload.error || `HTTP ${response.status}`);
  }
  return payload;
}

function formatDate(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "未知";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fitLabel(text, limit) {
  const clean = String(text || "未命名").trim();
  return clean.length > limit ? `${clean.slice(0, limit - 1)}…` : clean;
}

function easeInOutCubic(value) {
  return value < 0.5 ? 4 * value * value * value : 1 - Math.pow(-2 * value + 2, 3) / 2;
}

function lerp(start, end, value) {
  return start + (end - start) * value;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function wrap(value, max) {
  if (max <= 0) return 0;
  return ((value % max) + max) % max;
}

function randomSeed(seedValue) {
  let seed = Math.floor(Math.abs(seedValue) * 1_000_000) % 2147483647;
  if (seed <= 0) seed += 2147483646;
  return function next() {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}
