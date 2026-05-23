const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const ROOT_DIR = __dirname;
const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const NOTES_DIR = path.join(ROOT_DIR, "notes");
const DATA_DIR = path.join(ROOT_DIR, "data");
const STATE_FILE = path.join(DATA_DIR, "state.json");
const PORT = Number(process.env.PORT || 4173);
const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEW_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60];

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
};

ensureWorkspace();

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    serveStatic(req, res, url.pathname);
  } catch (error) {
    const statusCode = Number(error.statusCode || 500);
    sendJson(res, statusCode, {
      error: statusCode >= 500 ? "internal_error" : "request_error",
      message: error.message,
    });
  }
});

server.listen(PORT, () => {
  console.log(`复习星球已启动: http://localhost:${PORT}`);
  console.log(`笔记文件夹: ${NOTES_DIR}`);
});

function ensureWorkspace() {
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.mkdirSync(NOTES_DIR, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(STATE_FILE)) {
    saveState({
      version: 1,
      createdAt: new Date().toISOString(),
      notes: {},
      galaxies: {},
    });
  }
}

async function handleApi(req, res, url) {
  const method = req.method || "GET";
  const parts = url.pathname.split("/").filter(Boolean);

  if (method === "GET" && url.pathname === "/api/config") {
    sendJson(res, 200, {
      notesDir: NOTES_DIR,
      reviewIntervalsDays: REVIEW_INTERVALS_DAYS,
      now: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/notes") {
    const state = scanNotes(loadState());
    const scope = url.searchParams.get("scope") || "root";
    const galaxyId = url.searchParams.get("galaxyId");
    const notes = Object.values(state.notes)
      .filter((note) => {
        if (galaxyId) return note.galaxyId === galaxyId;
        if (scope === "all") return true;
        return !note.galaxyId;
      })
      .map((note) => enrichNote(note));

    sendJson(res, 200, {
      notes,
      scope,
      galaxyId,
      now: new Date().toISOString(),
    });
    return;
  }

  if (method === "GET" && url.pathname === "/api/galaxies") {
    const state = scanNotes(loadState());
    sendJson(res, 200, {
      galaxies: buildGalaxyList(state),
      now: new Date().toISOString(),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/galaxies") {
    const body = await readJsonBody(req);
    const state = scanNotes(loadState());
    const galaxy = createGalaxy(state, body);
    saveState(state);
    sendJson(res, 201, {
      galaxy,
      galaxies: buildGalaxyList(state),
    });
    return;
  }

  if (method === "POST" && url.pathname === "/api/test/due") {
    const body = await readJsonBody(req);
    const state = scanNotes(loadState());
    const notes = forceNotesDue(state, body);
    saveState(state);
    sendJson(res, 200, {
      notes: notes.map((note) => enrichNote(note)),
      now: new Date().toISOString(),
    });
    return;
  }

  if (parts.length === 4 && method === "POST" && parts[0] === "api" && parts[1] === "notes" && parts[3] === "review") {
    const id = decodeURIComponent(parts[2]);
    const state = scanNotes(loadState());
    const note = state.notes[id];
    if (!note) {
      sendJson(res, 404, { error: "note_not_found" });
      return;
    }

    const reviewedAt = new Date().toISOString();
    note.lastReviewedAt = reviewedAt;
    note.reviewCount = Number(note.reviewCount || 0) + 1;
    note.reviewHistory = Array.isArray(note.reviewHistory) ? note.reviewHistory : [];
    note.reviewHistory.push({ reviewedAt });
    if (note.reviewHistory.length > 120) note.reviewHistory.shift();
    saveState(state);

    sendJson(res, 200, {
      note: enrichNote(note),
    });
    return;
  }

  if (parts.length === 4 && method === "GET" && parts[0] === "api" && parts[1] === "notes" && parts[3] === "content") {
    const id = decodeURIComponent(parts[2]);
    const state = scanNotes(loadState());
    const note = state.notes[id];
    if (!note) {
      sendJson(res, 404, { error: "note_not_found" });
      return;
    }

    const absolutePath = resolveNotePath(note.relPath);
    if (!absolutePath || !fs.existsSync(absolutePath)) {
      sendJson(res, 404, { error: "note_file_missing" });
      return;
    }

    sendJson(res, 200, {
      note: enrichNote(note),
      content: fs.readFileSync(absolutePath, "utf8"),
    });
    return;
  }

  sendJson(res, 404, {
    error: "not_found",
  });
}

function loadState() {
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf8");
    const state = JSON.parse(raw);
    return {
      version: state.version || 1,
      createdAt: state.createdAt || new Date().toISOString(),
      notes: state.notes && typeof state.notes === "object" ? state.notes : {},
      galaxies: state.galaxies && typeof state.galaxies === "object" ? state.galaxies : {},
    };
  } catch {
    return {
      version: 1,
      createdAt: new Date().toISOString(),
      notes: {},
      galaxies: {},
    };
  }
}

function saveState(state) {
  const tempFile = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tempFile, STATE_FILE);
}

function scanNotes(state) {
  const files = walkMarkdownFiles(NOTES_DIR);
  const now = new Date().toISOString();
  const notesByPath = new Map(Object.values(state.notes).map((note) => [note.relPath, note]));
  const seenIds = new Set();

  for (const absolutePath of files) {
    const relPath = toRelativeNotePath(absolutePath);
    const stats = fs.statSync(absolutePath);
    let note = notesByPath.get(relPath);

    if (!note) {
      const id = crypto.randomUUID();
      note = {
        id,
        relPath,
        addedAt: now,
        firstSeenAt: now,
        fileCreatedAt: new Date(stats.birthtimeMs || Date.now()).toISOString(),
        reviewCount: 0,
        reviewHistory: [],
      };
      state.notes[id] = note;
    }

    note.relPath = relPath;
    note.title = extractNoteTitle(absolutePath);
    note.fileName = path.basename(absolutePath);
    note.size = stats.size;
    note.modifiedAt = new Date(stats.mtimeMs).toISOString();
    note.fileCreatedAt = note.fileCreatedAt || new Date(stats.birthtimeMs || Date.now()).toISOString();
    note.firstSeenAt = note.firstSeenAt || now;
    note.addedAt = note.addedAt || note.firstSeenAt;
    note.topic = note.title || stripMarkdownExtension(note.fileName);
    note.seed = note.seed || hashNumber(note.id);
    seenIds.add(note.id);
  }

  for (const id of Object.keys(state.notes)) {
    if (!seenIds.has(id)) {
      delete state.notes[id];
      for (const galaxy of Object.values(state.galaxies)) {
        galaxy.noteIds = (galaxy.noteIds || []).filter((noteId) => noteId !== id);
      }
    }
  }

  for (const galaxy of Object.values(state.galaxies)) {
    galaxy.noteIds = (galaxy.noteIds || []).filter((id) => state.notes[id]);
  }

  saveState(state);
  return state;
}

function walkMarkdownFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const result = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.name.startsWith(".")) continue;
    const absolutePath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkMarkdownFiles(absolutePath));
      continue;
    }

    const ext = path.extname(entry.name).toLowerCase();
    if (entry.isFile() && (ext === ".md" || ext === ".markdown")) {
      result.push(absolutePath);
    }
  }

  return result;
}

function extractNoteTitle(absolutePath) {
  const fallback = stripMarkdownExtension(path.basename(absolutePath));
  let text = "";
  try {
    text = fs.readFileSync(absolutePath, "utf8").slice(0, 16000);
  } catch {
    return fallback;
  }

  const frontmatter = text.match(/^---\s*[\r\n]+([\s\S]*?)[\r\n]+---/);
  if (frontmatter) {
    const titleLine = frontmatter[1].split(/\r?\n/).find((line) => /^title\s*:/i.test(line.trim()));
    if (titleLine) {
      const title = titleLine.replace(/^title\s*:/i, "").trim().replace(/^["']|["']$/g, "");
      if (title) return title.slice(0, 80);
    }
  }

  const heading = text.match(/^#\s+(.+)$/m);
  if (heading && heading[1].trim()) {
    return cleanMarkdownText(heading[1]).slice(0, 80);
  }

  const firstLine = text
    .replace(/^---[\s\S]*?---/, "")
    .split(/\r?\n/)
    .map((line) => cleanMarkdownText(line))
    .find((line) => line && !line.startsWith("```"));

  return (firstLine || fallback).slice(0, 80);
}

function enrichNote(note) {
  const reviewCount = Number(note.reviewCount || 0);
  const intervalIndex = Math.min(reviewCount, REVIEW_INTERVALS_DAYS.length - 1);
  const intervalDays = REVIEW_INTERVALS_DAYS[intervalIndex];
  const intervalMs = intervalDays * DAY_MS;
  const baseTime = parseDate(note.lastReviewedAt || note.addedAt || note.firstSeenAt || note.fileCreatedAt);
  const addedTime = parseDate(note.addedAt || note.firstSeenAt || note.fileCreatedAt);
  const now = Date.now();
  const dueAtMs = baseTime + intervalMs;
  const blackholeAtMs = baseTime + intervalMs * 2;
  const progress = clamp((now - baseTime) / intervalMs, 0, 2);
  const overdueRatio = clamp((now - dueAtMs) / intervalMs, 0, 1);
  const blackholeGrowth = clamp((now - blackholeAtMs) / (intervalMs * 2), 0, 1);
  const ageDays = Math.max(0, (now - addedTime) / DAY_MS);
  const status = now >= blackholeAtMs ? "blackhole" : now >= dueAtMs ? "due" : "growing";
  const baseRadius = 3.2 + Math.min(22, Math.log1p(ageDays) * 2.2 + reviewCount * 4.2 + Math.min(progress, 1) * 4.5);
  const radius = status === "blackhole" ? 13 + reviewCount * 1.8 + blackholeGrowth * 22 : baseRadius;
  const glow = status === "blackhole" ? 0.35 + blackholeGrowth * 0.55 : clamp(0.18 + reviewCount * 0.12 + Math.min(progress, 1) * 0.18, 0.18, 0.92);

  return {
    id: note.id,
    title: note.title,
    topic: note.topic,
    fileName: note.fileName,
    relPath: note.relPath,
    addedAt: note.addedAt,
    firstSeenAt: note.firstSeenAt,
    fileCreatedAt: note.fileCreatedAt,
    modifiedAt: note.modifiedAt,
    size: note.size,
    reviewCount,
    lastReviewedAt: note.lastReviewedAt || null,
    galaxyId: note.galaxyId || null,
    seed: note.seed || hashNumber(note.id),
    schedule: {
      status,
      intervalDays,
      dueAt: new Date(dueAtMs).toISOString(),
      blackholeAt: new Date(blackholeAtMs).toISOString(),
      progress,
      overdueRatio,
      blackholeGrowth,
    },
    visual: {
      radius,
      glow,
      labelVisible: radius >= 12 || reviewCount >= 2 || status !== "growing",
      mass: Math.round((radius + reviewCount * 3 + glow * 10) * 10) / 10,
    },
  };
}

function buildGalaxyList(state) {
  return Object.values(state.galaxies)
    .map((galaxy) => {
      const notes = (galaxy.noteIds || [])
        .map((id) => state.notes[id])
        .filter(Boolean)
        .map((note) => enrichNote(note));
      const dueCount = notes.filter((note) => note.schedule.status === "due" || note.schedule.status === "blackhole").length;
      const mass = notes.reduce((sum, note) => sum + note.visual.mass, 0);
      const blackholeCount = notes.filter((note) => note.schedule.status === "blackhole").length;

      return {
        id: galaxy.id,
        name: galaxy.name,
        folder: galaxy.folder,
        createdAt: galaxy.createdAt,
        noteCount: notes.length,
        dueCount,
        blackholeCount,
        mass,
        seed: galaxy.seed || hashNumber(galaxy.id),
        notes: notes.slice(0, 12).map((note) => ({
          id: note.id,
          title: note.title,
          status: note.schedule.status,
          radius: note.visual.radius,
          seed: note.seed,
        })),
      };
    })
    .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

function createGalaxy(state, body) {
  const name = String(body && body.name ? body.name : "").trim();
  if (!name) {
    const error = new Error("星系名称不能为空");
    error.statusCode = 400;
    throw error;
  }

  const requestedIds = Array.isArray(body.noteIds) ? body.noteIds : [];
  const noteIds = requestedIds.filter((id) => state.notes[id]);
  const allowEmpty = Boolean(body && body.blank);
  if (noteIds.length === 0 && !allowEmpty) {
    const error = new Error("当前页面没有可合并的笔记");
    error.statusCode = 400;
    throw error;
  }

  const folder = uniqueFolderName(sanitizeFolderName(name));
  const folderPath = path.join(NOTES_DIR, folder);
  fs.mkdirSync(folderPath, { recursive: true });

  const galaxy = {
    id: crypto.randomUUID(),
    name,
    folder,
    createdAt: new Date().toISOString(),
    noteIds: [],
    seed: hashNumber(`${name}:${Date.now()}`),
  };

  for (const noteId of noteIds) {
    const note = state.notes[noteId];
    const sourcePath = resolveNotePath(note.relPath);
    if (!sourcePath || !fs.existsSync(sourcePath)) continue;

    const destinationPath = uniqueFilePath(folderPath, path.basename(sourcePath));
    fs.renameSync(sourcePath, destinationPath);

    if (note.galaxyId && state.galaxies[note.galaxyId]) {
      state.galaxies[note.galaxyId].noteIds = (state.galaxies[note.galaxyId].noteIds || []).filter((id) => id !== noteId);
    }

    note.relPath = toRelativeNotePath(destinationPath);
    note.galaxyId = galaxy.id;
    galaxy.noteIds.push(noteId);
  }

  state.galaxies[galaxy.id] = galaxy;
  scanNotes(state);
  return buildGalaxyList(state).find((item) => item.id === galaxy.id) || galaxy;
}

function forceNotesDue(state, body) {
  const requestedIds = Array.isArray(body && body.noteIds) ? body.noteIds : [];
  const targetNotes = requestedIds.length
    ? requestedIds.map((id) => state.notes[id]).filter(Boolean)
    : Object.values(state.notes);
  const now = Date.now();

  for (const note of targetNotes) {
    const reviewCount = Number(note.reviewCount || 0);
    const intervalIndex = Math.min(reviewCount, REVIEW_INTERVALS_DAYS.length - 1);
    const intervalMs = REVIEW_INTERVALS_DAYS[intervalIndex] * DAY_MS;
    const fakeBaseTime = now - intervalMs * 1.18;
    note.lastReviewedAt = new Date(fakeBaseTime).toISOString();
    note.testForcedDueAt = new Date().toISOString();
    note.reviewHistory = Array.isArray(note.reviewHistory) ? note.reviewHistory : [];
  }

  return targetNotes;
}

function serveStatic(req, res, pathname) {
  let requestedPath = pathname === "/" ? "/index.html" : decodeURIComponent(pathname);
  if (requestedPath === "/reader") requestedPath = "/reader.html";
  const absolutePath = path.normalize(path.join(PUBLIC_DIR, requestedPath));

  if (!absolutePath.startsWith(PUBLIC_DIR)) {
    sendText(res, 403, "Forbidden");
    return;
  }

  if (!fs.existsSync(absolutePath) || fs.statSync(absolutePath).isDirectory()) {
    sendText(res, 404, "Not found");
    return;
  }

  const ext = path.extname(absolutePath).toLowerCase();
  res.writeHead(200, {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(absolutePath).pipe(res);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 2_000_000) {
        reject(new Error("request_too_large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (error) {
        reject(error);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    "Content-Type": "text/plain; charset=utf-8",
  });
  res.end(text);
}

function resolveNotePath(relPath) {
  const absolutePath = path.normalize(path.join(NOTES_DIR, relPath || ""));
  return absolutePath.startsWith(NOTES_DIR) ? absolutePath : null;
}

function toRelativeNotePath(absolutePath) {
  return path.relative(NOTES_DIR, absolutePath).replace(/\\/g, "/");
}

function stripMarkdownExtension(fileName) {
  return fileName.replace(/\.(md|markdown)$/i, "");
}

function cleanMarkdownText(text) {
  return String(text || "")
    .replace(/^#+\s*/, "")
    .replace(/[*_`>#\-\[\]()]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parseDate(value) {
  const time = new Date(value || Date.now()).getTime();
  return Number.isFinite(time) ? time : Date.now();
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function hashNumber(value) {
  const hash = crypto.createHash("sha1").update(String(value)).digest();
  return hash.readUInt32BE(0) / 0xffffffff;
}

function sanitizeFolderName(name) {
  const safe = name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").replace(/\s+/g, " ").trim();
  return safe || "未命名星系";
}

function uniqueFolderName(baseName) {
  let name = baseName;
  let index = 2;
  while (fs.existsSync(path.join(NOTES_DIR, name))) {
    name = `${baseName}-${index}`;
    index += 1;
  }
  return name;
}

function uniqueFilePath(dir, fileName) {
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  let target = path.join(dir, fileName);
  let index = 2;

  while (fs.existsSync(target)) {
    target = path.join(dir, `${base}-${index}${ext}`);
    index += 1;
  }

  return target;
}
