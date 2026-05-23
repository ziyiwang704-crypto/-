const params = new URLSearchParams(window.location.search);
const noteId = params.get("id");
const readerTitle = document.getElementById("readerTitle");
const readerPath = document.getElementById("readerPath");
const content = document.getElementById("markdownContent");
const completeReview = document.getElementById("completeReview");
const backToUniverse = document.getElementById("backToUniverse");

initReader();

async function initReader() {
  if (!noteId) {
    showError("缺少笔记 ID");
    return;
  }

  try {
    const payload = await fetchJson(`/api/notes/${encodeURIComponent(noteId)}/content`);
    document.title = `${payload.note.topic} · 笔记复习`;
    readerTitle.textContent = payload.note.topic;
    readerPath.textContent = payload.note.relPath;
    content.innerHTML = renderMarkdown(payload.content);
  } catch (error) {
    showError(error.message || "读取笔记失败");
  }

  completeReview.addEventListener("click", confirmReview);
  backToUniverse.addEventListener("click", returnToUniverse);
}

function returnToUniverse() {
  if (window.history.length > 1) {
    window.history.back();
    return;
  }
  window.location.href = "/";
}

async function confirmReview() {
  completeReview.disabled = true;
  completeReview.textContent = "正在记录";
  try {
    await fetchJson(`/api/notes/${encodeURIComponent(noteId)}/review`, {
      method: "POST",
    });
    completeReview.textContent = "已完成";
    localStorage.setItem("review-planet-updated", String(Date.now()));
    setTimeout(() => {
      window.close();
    }, 650);
  } catch (error) {
    completeReview.disabled = false;
    completeReview.textContent = "确认复习完成";
    window.alert(error.message || "记录失败");
  }
}

function showError(message) {
  readerTitle.textContent = "读取失败";
  readerPath.textContent = message;
  content.innerHTML = `<p>${escapeHtml(message)}</p>`;
  completeReview.disabled = true;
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

function renderMarkdown(markdown) {
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n");
  const html = [];
  let inCode = false;
  let codeLines = [];
  let listType = null;
  let paragraph = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${inlineMarkdown(paragraph.join(" "))}</p>`);
    paragraph = [];
  };

  const closeList = () => {
    if (!listType) return;
    html.push(`</${listType}>`);
    listType = null;
  };

  const openList = (type) => {
    if (listType === type) return;
    closeList();
    listType = type;
    html.push(`<${type}>`);
  };

  for (const rawLine of lines) {
    const line = rawLine;

    if (/^```/.test(line.trim())) {
      if (inCode) {
        html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCode = false;
      } else {
        flushParagraph();
        closeList();
        inCode = true;
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      closeList();
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${inlineMarkdown(heading[2])}</h${level}>`);
      continue;
    }

    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    if (unordered) {
      flushParagraph();
      openList("ul");
      html.push(`<li>${inlineMarkdown(unordered[1])}</li>`);
      continue;
    }

    const ordered = line.match(/^\s*\d+\.\s+(.+)$/);
    if (ordered) {
      flushParagraph();
      openList("ol");
      html.push(`<li>${inlineMarkdown(ordered[1])}</li>`);
      continue;
    }

    const quote = line.match(/^>\s?(.+)$/);
    if (quote) {
      flushParagraph();
      closeList();
      html.push(`<blockquote>${inlineMarkdown(quote[1])}</blockquote>`);
      continue;
    }

    paragraph.push(line.trim());
  }

  flushParagraph();
  closeList();
  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }

  return html.join("\n");
}

function inlineMarkdown(value) {
  let text = escapeHtml(value);
  text = text.replace(/`([^`]+)`/g, "<code>$1</code>");
  text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  text = text.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return text;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
