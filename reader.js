const payloadRaw = sessionStorage.getItem("ekoweb-reader-payload");
let payload = null;
try {
    payload = payloadRaw ? JSON.parse(payloadRaw) : null;
} catch {
    payload = null;
}

const item = payload?.item || null;
const kind = payload?.kind || "";
const title = document.querySelector(".reader-title");
const backButton = document.querySelector(".reader-back");
const layoutToggle = document.querySelector(".reader-layout-toggle");
const progressControls = document.querySelector(".reader-progress");
const pageInput = document.querySelector(".reader-page-input");
const pageSave = document.querySelector(".reader-page-save");
const pageTotal = document.querySelector(".reader-page-total");
const stage = document.querySelector(".reader-stage");
const frame = document.querySelector(".reader-frame");
const loading = document.querySelector(".reader-loading");

const MANGA_HISTORY_KEY = "ekoweb-manga-history-v7";
let loadTimer = 0;
let totalPages = 0;
let archiveSubpath = String(item?.archiveSubpath || "");
let archiveSubpathPromise = null;

function readHistory() {
    try {
        const value = JSON.parse(localStorage.getItem(MANGA_HISTORY_KEY) || "[]");
        return Array.isArray(value) ? value : [];
    } catch {
        return [];
    }
}

function writeHistory(items) {
    localStorage.setItem(MANGA_HISTORY_KEY, JSON.stringify(items));
}

function savedPage() {
    const saved = readHistory().find((entry) => entry.identifier === item?.identifier);
    return Math.max(1, Number(saved?.page || item?.page || 1));
}

function savePage(page) {
    if (!item?.identifier) return;
    const items = readHistory().filter((entry) => entry.identifier !== item.identifier);
    items.unshift({
        ...item,
        page: Math.max(1, Number(page) || 1),
        lastReadAt: new Date().toISOString(),
    });
    writeHistory(items.slice(0, 300));
}

function updatePageDisplay(page) {
    const current = Math.max(1, Math.floor(Number(page) || 1));
    pageInput.value = current;
    pageInput.max = totalPages > 0 ? totalPages : "";
    pageTotal.textContent = totalPages > 0 ? `/ ${totalPages}` : "/ …";
}

async function loadTotalPages() {
    if (!item?.identifier) return;
    try {
        const response = await fetch(`/api/archive-page-count?identifier=${encodeURIComponent(item.identifier)}`, { cache: "no-store" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        totalPages = Math.max(0, Number(data.total || 0));
        updatePageDisplay(pageInput.value);
    } catch {
        totalPages = 0;
        updatePageDisplay(pageInput.value);
    }
}

function normalizePageNumber(page) {
    const normalized = String(page ?? "").replace(/[０-９]/g, (char) =>
        String.fromCharCode(char.charCodeAt(0) - 0xFEE0)
    );
    const value = Math.max(1, Math.floor(Number(normalized) || 1));
    return totalPages > 0 ? Math.min(totalPages, value) : value;
}

async function setManualPage(page, { reload = true } = {}) {
    const value = normalizePageNumber(page);
    savePage(value);
    updatePageDisplay(value);
    if (reload) {
        pageSave.disabled = true;
        pageSave.textContent = "定位中…";
        const bookPath = item.bookPath || await resolveBookPath();
        embed(archiveEmbedURL(item.identifier, value, bookPath), `正在打开第 ${value} 页……`);
        pageSave.disabled = false;
    }

    pageSave.textContent = "已跳转";
    pageSave.classList.add("saved");
    setTimeout(() => {
        pageSave.textContent = "跳转";
        pageSave.classList.remove("saved");
    }, 900);
}

function archiveEmbedURL(identifier, page, bookPath = "") {
    const id = encodeURIComponent(identifier);
    const inner = String(bookPath || "")
        .split("/")
        .filter(Boolean)
        .map((part) => encodeURIComponent(part))
        .join("/");
    const leaf = normalizePageNumber(page);
    const middle = inner ? `/${inner}` : "";
    return `https://archive.org/details/${id}${middle}/page/n${leaf}/mode/1up?view=theater&_ekoweb=${Date.now()}`;
}

async function resolveBookPath() {
    if (item?.bookPath) return item.bookPath;
    if (!item?.identifier) return "";
    try {
        const response = await fetch(`/api/archive-reader-path?identifier=${encodeURIComponent(item.identifier)}`, { cache: "no-store" });
        if (!response.ok) return "";
        const data = await response.json();
        const bookPath = String(data.bookPath || "").trim();
        if (bookPath) {
            item.bookPath = bookPath;
            savePage(savedPage());
        }
        return bookPath;
    } catch {
        return "";
    }
}


function leave() {
    // Archive.org 的官方阅读器会写入自己的浏览历史。
    // 不使用 history.back()，避免返回到 Archive.org 首页。
    location.replace("index.html");
}

function showError(message) {
    clearTimeout(loadTimer);
    loading.textContent = message;
    loading.hidden = false;
    frame.hidden = true;
}

function parseMessageData(raw) {
    if (raw && typeof raw === "object") return raw;
    if (typeof raw !== "string") return null;
    try { return JSON.parse(raw); } catch { return null; }
}

function trackArchivePage(event) {
    if (event.origin !== "https://archive.org") return;
    const data = parseMessageData(event.data);
    if (!data || data.type !== "bookReaderFragmentChange") return;
    const match = String(data.fragment || "").match(/page\/n?(\d+)/i);
    if (match) {
        const page = Number(match[1]) + 1;
        savePage(page);
        updatePageDisplay(page);
    }
}

function embed(url, message) {
    clearTimeout(loadTimer);
    loading.textContent = message;
    loading.hidden = false;
    frame.hidden = false;

    // 仍使用 Archive.org 官方 BookReader。
    // 先卸载当前 iframe，再载入新页，避免浏览器复用旧的第一页文档。
    frame.src = "about:blank";
    requestAnimationFrame(() => {
        frame.addEventListener("load", () => {
            clearTimeout(loadTimer);
            loading.hidden = true;
        }, { once: true });
        frame.src = url;
    });

    loadTimer = window.setTimeout(() => {
        loading.textContent = "阅读器仍在加载；网络较慢时可以继续等待。";
    }, 12000);
}

async function init() {
    if (!item || !kind) {
        showError("没有收到阅读内容，正在返回信息流……");
        setTimeout(() => location.href = "index.html", 900);
        return;
    }

    title.textContent = item.title || "";
    document.title = `${item.title || "Reader"} — EkoweEb`;

    if (kind === "manga" && item.identifier) {
        const page = savedPage();
        progressControls.hidden = false;
        updatePageDisplay(page);
        savePage(page);
        // 手机优先：不要等待 Archive.org 元数据，先立刻显示官方阅读器。
        embed(archiveEmbedURL(item.identifier, page, item.bookPath || ""), "正在加载官方完整 BookReader……");

        // 合集路径与总页数都在后台处理，避免两个慢请求阻塞首屏。
        archiveSubpathPromise = resolveBookPath();
        window.setTimeout(() => loadTotalPages(), 1800);
        return;
    }

    if (kind === "fashion" && item.url) {
        stage.classList.add("is-fashion");
        layoutToggle.hidden = false;
        embed(item.url, "正在加载服装阅读器……");
        return;
    }

    showError("这个条目缺少可用的阅读地址。");
}

layoutToggle.addEventListener("click", () => {
    const showingFullPage = stage.classList.toggle("show-source-header");
    layoutToggle.textContent = showingFullPage ? "隐藏站头" : "完整页";
});
pageSave?.addEventListener("click", () => {
    if (kind === "manga" && item?.identifier) {
        setManualPage(pageInput.value);
    }
});
pageInput?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && kind === "manga" && item?.identifier) {
        setManualPage(pageInput.value);
    }
});
backButton.addEventListener("click", leave);
window.addEventListener("message", trackArchivePage);
document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") leave();
});

init();
