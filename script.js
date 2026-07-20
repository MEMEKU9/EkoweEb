const cardGrid = document.querySelector(".card-grid");
const feedCategory = document.querySelector(".feed-category");
const footerText = document.querySelector("footer p");
const mainButtons = [...document.querySelectorAll(".channel-list button")];

const historyToggle = document.querySelector(".manga-history-toggle");

const previousButton = document.querySelector(".pager-previous");
const nextButton = document.querySelector(".pager-next");
const pageIndicator = document.querySelector(".pager-indicator");

const readerShell = document.querySelector(".reader-shell");
const readerTitle = document.querySelector(".reader-title");
const readerPageInput = document.querySelector(".reader-page-input");
const readerTotal = document.querySelector(".reader-total");
const readerClose = document.querySelector(".reader-close");
const readerJump = document.querySelector(".reader-jump");
const readerPrev = document.querySelector(".reader-prev");
const readerNext = document.querySelector(".reader-next");
const readerPrevBottom = document.querySelector(".reader-prev-bottom");
const readerNextBottom = document.querySelector(".reader-next-bottom");
const readerBottomIndicator = document.querySelector(".reader-bottom-indicator");
const readerZoomOut = document.querySelector(".reader-zoom-out");
const readerZoomIn = document.querySelector(".reader-zoom-in");
const readerFit = document.querySelector(".reader-fit");
const readerStage = document.querySelector(".reader-stage");
const readerImage = document.querySelector(".reader-image");
const readerLoading = document.querySelector(".reader-loading");

const readerState = {
    pages: [],
    total: 0,
    index: 0,
    zoom: 1,
    kind: "",
    item: null,
    pageObjects: new Map(),
    loadGeneration: 0
};

const endpointMap = {
    生物: "/api/biology",
    服装: "/api/fashion",
    漫画: "/api/manga",
    手办: "/api/figures"
};

const categoryPages = {
    生物: 1,
    服装: 1,
    漫画: 1,
    手办: 1,
    已看: 1
};

const state = {
    category: "生物",
    mangaHistoryMode: false,
    page: categoryPages.生物,
    discoveredMaxPage: categoryPages.生物,
    requestId: 0,
    currentBook: null
};

const pageCache = {
    生物: new Map(),
    服装: new Map(),
    漫画: new Map(),
    手办: new Map()
};

const hasNextCache = {
    生物: new Map(),
    服装: new Map(),
    漫画: new Map(),
    手办: new Map()
};

const SEEN_KEY = "ekoweb-seen-items-v7";
const MANGA_HISTORY_KEY = "ekoweb-manga-history-v7";
const UI_STATE_KEY = "ekoweb-ui-state-v1";

function saveUIState() {
    sessionStorage.setItem(
        UI_STATE_KEY,
        JSON.stringify({
            category: state.category,
            mangaHistoryMode: state.mangaHistoryMode,
            page: state.page,
            categoryPages
        })
    );
}

function restoreUIState() {
    try {
        const saved = JSON.parse(sessionStorage.getItem(UI_STATE_KEY) || "null");
        if (!saved || !endpointMap[saved.category] && saved.category !== "已看") {
            return;
        }

        Object.assign(categoryPages, saved.categoryPages || {});
        state.category = saved.category;
        state.mangaHistoryMode =
            state.category === "漫画" && Boolean(saved.mangaHistoryMode);

        // 生物仍遵守“重新进入时从第一页开始”；其他栏目恢复离开前页码。
        state.page = state.category === "生物"
            ? 1
            : Math.max(1, Number(saved.page || categoryPages[state.category] || 1));
        categoryPages[state.category] = state.page;
        state.discoveredMaxPage = state.page;
    } catch {
        sessionStorage.removeItem(UI_STATE_KEY);
    }
}

function readList(key) {
    try {
        const parsed = JSON.parse(localStorage.getItem(key) || "[]");
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function writeList(key, items) {
    localStorage.setItem(key, JSON.stringify(items));
}

function readSeenItems() {
    return readList(SEEN_KEY);
}

function readMangaHistory() {
    return readList(MANGA_HISTORY_KEY);
}

function saveSeenItem(item) {
    const items = readSeenItems().filter((saved) => saved.url !== item.url);

    items.unshift({
        ...item,
        seenAt: new Date().toISOString()
    });

    writeList(SEEN_KEY, items.slice(0, 500));
}

function saveMangaProgress(item, page) {
    const items = readMangaHistory().filter(
        (saved) => saved.identifier !== item.identifier
    );

    items.unshift({
        ...item,
        page: Math.max(0, Number(page) || 0),
        lastReadAt: new Date().toISOString()
    });

    writeList(MANGA_HISTORY_KEY, items.slice(0, 300));
}

function setFooter(text) {
    footerText.textContent = `EkoweEb v18 · ${text}`;
}

function makePlaceholder(label) {
    const safe = String(label || "NO IMAGE").slice(0, 18);

    const svg = `
        <svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">
            <rect width="100%" height="100%" fill="#dedede"/>
            <text
                x="50%"
                y="50%"
                dominant-baseline="middle"
                text-anchor="middle"
                font-family="Segoe UI, sans-serif"
                font-size="48"
                fill="#969696"
            >${safe}</text>
        </svg>
    `;

    return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`;
}

function updateNavigation() {
    mainButtons.forEach((button) => {
        button.classList.toggle(
            "active",
            button.dataset.category === state.category
        );
    });

    historyToggle.hidden = state.category !== "漫画";
    historyToggle.classList.toggle("active", state.mangaHistoryMode);
    historyToggle.textContent = state.mangaHistoryMode
        ? "返回漫画"
        : "历史";

    feedCategory.textContent = state.mangaHistoryMode
        ? "漫画 · 历史"
        : state.category;
}

function updatePager() {
    const isBiology = state.category === "生物";
    const historyMode =
        state.category === "已看" ||
        (state.category === "漫画" && state.mangaHistoryMode);

    pageIndicator.textContent = isBiology && !historyMode
        ? `第 ${state.page} 页`
        : `${state.page} / ${state.discoveredMaxPage}`;

    previousButton.disabled =
        state.page <= 1 ||
        (isBiology && !historyMode);

    nextButton.disabled =
        state.page >= state.discoveredMaxPage;
}

function showMessage(text) {
    cardGrid.innerHTML = "";

    const message = document.createElement("p");
    message.className = "feed-message";
    message.textContent = text;

    cardGrid.appendChild(message);
}

function createCard(item, viewName) {
    const card = document.createElement("article");
    const image = document.createElement("img");
    const text = document.createElement("div");
    const title = document.createElement("h2");
    const description = document.createElement("p");

    card.className = "card";
    card.tabIndex = 0;

    image.src = item.image || makePlaceholder(item.category || viewName);
    image.alt = item.title;
    image.loading = "lazy";

    image.addEventListener(
        "error",
        () => {
            image.src = makePlaceholder(item.category || viewName);
        },
        { once: true }
    );

    text.className = "card-text";
    title.textContent = item.title;
    description.textContent = item.description || "";

    text.append(title, description);

    if (viewName === "漫画 · 阅读历史") {
        const progress = document.createElement("p");
        progress.className = "history-meta";
        progress.textContent = `上次读到第 ${item.page || 0} 页`;
        text.appendChild(progress);
    }

    card.append(image, text);

    const activate = () => {
        if (
            state.category === "漫画" ||
            viewName === "漫画 · 阅读历史"
        ) {
            openStandaloneReader(item, "manga");
            return;
        }

        if (state.category === "服装") {
            saveSeenItem(item);
            openStandaloneReader(item, "fashion");
            return;
        }

        saveSeenItem(item);
        saveUIState();

        if (state.category === "手办") {
            const itemId = String(item.item_id || item.id || "").match(/\d+/)?.[0];
            const detailUrl = itemId
                ? `https://myfigurecollection.net/item/${itemId}`
                : item.detail_url;
            if (!detailUrl) {
                throw new Error("这个手办条目缺少详情页地址。");
            }
            window.location.assign(detailUrl);
            return;
        }

        window.location.assign(item.url);
    };

    card.addEventListener("click", activate);
    card.addEventListener("keydown", (event) => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            activate();
        }
    });

    return card;
}

function renderItems(viewName, items) {
    cardGrid.innerHTML = "";
    feedCategory.textContent = viewName;

    if (!items.length) {
        showMessage(
            viewName === "已看"
                ? "还没有点开过任何内容。"
                : viewName === "漫画 · 阅读历史"
                ? "还没有漫画阅读记录。"
                : "这一页暂时没有内容。"
        );

        updatePager();
        return;
    }

    items.forEach((item) => {
        cardGrid.appendChild(createCard(item, viewName));
    });

    updatePager();
}


function archiveOfficialReaderURL(item) {
    const identifier = encodeURIComponent(item.identifier || "");
    const page = savedMangaPage(item);
    const leaf = Math.max(0, page - 1);
    return `https://archive.org/details/${identifier}/page/n${leaf}/mode/1up`;
}

function openStandaloneReader(item, kind) {
    const canOpen =
        (kind === "manga" && item.identifier) ||
        (kind === "fashion" && item.url);

    if (!canOpen) {
        throw new Error("这个条目缺少可用的阅读地址。");
    }

    if (kind === "manga") {
        saveMangaProgress(item, savedMangaPage(item));
    }

    saveUIState();
    sessionStorage.setItem(
        "ekoweb-reader-payload",
        JSON.stringify({ item, kind })
    );

    // 使用独立本地阅读页承载官方阅读器，不覆盖信息流，也不跳出 EkoweEb UI。
    window.location.assign("reader.html");
}

function readerManifestURL(item, kind) {
    const params = new URLSearchParams({ kind });

    if (kind === "manga") {
        params.set("identifier", item.identifier);
    } else {
        params.set("url", item.url);
    }

    return `/api/reader?${params.toString()}`;
}

function savedMangaPage(item) {
    const saved = readMangaHistory().find(
        (entry) => entry.identifier === item.identifier
    );

    return Math.max(1, Number(saved?.page || item.page || 1));
}

function updateReaderControls() {
    const total = Math.max(1, readerState.total || readerState.pages.length || 1);
    const shownPage = Math.min(total, readerState.index + 1);

    readerPageInput.value = shownPage;
    readerPageInput.max = total;
    readerTotal.textContent = `/ ${total}`;
    readerBottomIndicator.textContent = `${shownPage} / ${total}`;

    const atStart = readerState.index <= 0;
    const atEnd = readerState.index >= total - 1;

    readerPrev.disabled = atStart;
    readerPrevBottom.disabled = atStart;
    readerNext.disabled = atEnd;
    readerNextBottom.disabled = atEnd;
}

function saveCurrentReaderProgress() {
    if (readerState.kind === "manga" && readerState.item) {
        saveMangaProgress(readerState.item, readerState.index + 1);
    }
}

function revokePage(index) {
    const objectURL = readerState.pageObjects.get(index);
    if (objectURL) {
        URL.revokeObjectURL(objectURL);
        readerState.pageObjects.delete(index);
    }
}

function clearReaderPageObjects() {
    for (const index of [...readerState.pageObjects.keys()]) {
        revokePage(index);
    }
}

function keepOnlyCurrentAndNext() {
    const allowed = new Set([readerState.index, readerState.index + 1]);
    for (const index of [...readerState.pageObjects.keys()]) {
        if (!allowed.has(index)) {
            revokePage(index);
        }
    }
}

async function fetchReaderPage(index, generation) {
    if (index < 0 || index >= readerState.total) {
        return null;
    }

    const existing = readerState.pageObjects.get(index);
    if (existing) {
        return existing;
    }

    const page = readerState.pages[index];
    if (!page?.url) {
        throw new Error("页面地址不存在。");
    }

    const response = await fetch(page.url, { cache: "no-store" });
    if (!response.ok) {
        throw new Error(`第 ${index + 1} 页读取失败：HTTP ${response.status}`);
    }

    const blob = await response.blob();
    if (generation !== readerState.loadGeneration) {
        return null;
    }

    const objectURL = URL.createObjectURL(blob);
    readerState.pageObjects.set(index, objectURL);
    return objectURL;
}

async function renderReaderPage() {
    if (!readerState.total || !readerState.pages.length) {
        readerLoading.textContent = "没有找到可读取的页面。";
        readerLoading.hidden = false;
        readerImage.hidden = true;
        updateReaderControls();
        return;
    }

    const generation = ++readerState.loadGeneration;
    keepOnlyCurrentAndNext();

    readerLoading.textContent = "正在读取页面……";
    readerLoading.hidden = false;
    readerImage.hidden = true;
    updateReaderControls();
    saveCurrentReaderProgress();

    try {
        const currentURL = await fetchReaderPage(readerState.index, generation);
        if (!currentURL || generation !== readerState.loadGeneration) {
            return;
        }

        readerImage.alt = `${readerState.item?.title || ""} 第 ${readerState.index + 1} 页`;
        readerImage.src = currentURL;
        readerImage.style.width = `${readerState.zoom * 100}%`;

        await new Promise((resolve, reject) => {
            if (readerImage.complete && readerImage.naturalWidth) {
                resolve();
                return;
            }
            readerImage.onload = resolve;
            readerImage.onerror = reject;
        });

        if (generation !== readerState.loadGeneration) {
            return;
        }

        readerLoading.hidden = true;
        readerImage.hidden = false;
        readerStage.scrollTo({ top: 0, left: 0 });

        // 一本书在浏览器中始终只保留“当前页 + 下一页”。
        keepOnlyCurrentAndNext();
        fetchReaderPage(readerState.index + 1, generation)
            .then(() => keepOnlyCurrentAndNext())
            .catch((error) => console.warn("下一页预载失败：", error));
    } catch (error) {
        if (generation !== readerState.loadGeneration) {
            return;
        }
        readerLoading.textContent = error.message || "这一页加载失败。";
        readerLoading.hidden = false;
        readerImage.hidden = true;
    }
}

function goToReaderPage(index) {
    const total = readerState.total;
    if (!total) {
        return;
    }

    readerState.index = Math.max(0, Math.min(index, total - 1));
    renderReaderPage();
}

async function openReader(item, kind) {
    state.currentBook = { ...item };
    readerState.item = { ...item };
    readerState.kind = kind;
    readerState.pages = [];
    readerState.total = 0;
    readerState.index = 0;
    readerState.zoom = 1;
    readerState.loadGeneration += 1;
    clearReaderPageObjects();

    readerTitle.textContent = item.title;
    readerLoading.textContent = "正在读取页面列表……";
    readerLoading.hidden = false;
    readerImage.hidden = true;
    readerShell.hidden = false;
    document.body.style.overflow = "hidden";

    try {
        const response = await fetch(readerManifestURL(item, kind), { cache: "no-store" });
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || `HTTP ${response.status}`);
        }

        readerState.pages = data.pages || [];
        readerState.total = Number(data.total || readerState.pages.length || 0);

        if (kind === "manga") {
            readerState.index = savedMangaPage(item) - 1;
        }

        readerState.index = Math.max(0, Math.min(readerState.index, Math.max(0, readerState.total - 1)));
        renderReaderPage();
    } catch (error) {
        readerLoading.textContent = `读取失败：${error.message}`;
        readerLoading.hidden = false;
        readerImage.hidden = true;
        readerState.pages = [];
        readerState.total = 0;
        updateReaderControls();
    }
}

function closeReader() {
    saveCurrentReaderProgress();
    readerState.loadGeneration += 1;
    readerImage.removeAttribute("src");
    clearReaderPageObjects();
    readerShell.hidden = true;
    document.body.style.overflow = "";

    readerState.pages = [];
    readerState.total = 0;
    readerState.item = null;
    state.currentBook = null;

    if (state.category === "漫画" && state.mangaHistoryMode) {
        loadCurrentPage();
    }
}

readerClose.addEventListener("click", closeReader);

function previousReaderPage() {
    goToReaderPage(readerState.index - 1);
}

function nextReaderPage() {
    goToReaderPage(readerState.index + 1);
}

readerPrev.addEventListener("click", previousReaderPage);
readerPrevBottom.addEventListener("click", previousReaderPage);
readerNext.addEventListener("click", nextReaderPage);
readerNextBottom.addEventListener("click", nextReaderPage);

readerJump.addEventListener("click", () => {
    const requested = Number(readerPageInput.value) || 1;
    goToReaderPage(requested - 1);
});

readerPageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
        const requested = Number(readerPageInput.value) || 1;
        goToReaderPage(requested - 1);
    }
});

readerZoomOut.addEventListener("click", () => {
    readerState.zoom = Math.max(0.5, readerState.zoom - 0.25);
    readerImage.style.width = `${readerState.zoom * 100}%`;
});

readerZoomIn.addEventListener("click", () => {
    readerState.zoom = Math.min(3, readerState.zoom + 0.25);
    readerImage.style.width = `${readerState.zoom * 100}%`;
});

readerFit.addEventListener("click", () => {
    readerState.zoom = 1;
    readerImage.style.width = "100%";
    readerStage.scrollTo({ top: 0, left: 0 });
});

readerStage.addEventListener("keydown", (event) => {
    if (event.key === "ArrowLeft") {
        previousReaderPage();
    }
    if (event.key === "ArrowRight") {
        nextReaderPage();
    }
});

function loadLocalPage(viewName, source) {
    const totalPages = Math.max(
        1,
        Math.ceil(source.length / 10)
    );

    state.discoveredMaxPage = totalPages;
    state.page = Math.max(
        1,
        Math.min(state.page, totalPages)
    );

    const start = (state.page - 1) * 10;
    renderItems(
        viewName,
        source.slice(start, start + 10)
    );

    setFooter(`${source.length} local items`);
}

async function fetchPage(category, page) {
    const endpoint = endpointMap[category];
    const response = await fetch(
        `${endpoint}?page=${page}`,
        { cache: "no-store" }
    );

    const data = await response.json();

    if (!response.ok) {
        throw new Error(data.error || `HTTP ${response.status}`);
    }

    pageCache[category].set(page, data.items || []);
    hasNextCache[category].set(page, Boolean(data.hasNext));

    return data;
}

async function prefetchNext(category, page) {
    const nextPage = page + 1;

    if (pageCache[category].has(nextPage)) {
        state.discoveredMaxPage = Math.max(
            state.discoveredMaxPage,
            nextPage
        );
        updatePager();
        return;
    }

    try {
        const data = await fetchPage(category, nextPage);

        if ((data.items || []).length) {
            state.discoveredMaxPage = Math.max(
                state.discoveredMaxPage,
                nextPage
            );
            updatePager();
        }
    } catch (error) {
        console.warn("下一页预载失败：", error);
    }
}

function trimCache(category) {
    const cache = pageCache[category];

    if (category === "生物") {
        for (const key of [...cache.keys()]) {
            if (key < state.page || key > state.page + 1) {
                cache.delete(key);
                hasNextCache[category].delete(key);
            }
        }
        return;
    }

    for (const key of [...cache.keys()]) {
        if (
            key < state.page - 1 ||
            key > state.page + 1
        ) {
            cache.delete(key);
            hasNextCache[category].delete(key);
        }
    }
}

async function loadRemotePage() {
    const category = state.category;
    const currentRequest = ++state.requestId;

    updateNavigation();

    const cached = pageCache[category].get(state.page);

    if (cached) {
        renderItems(category, cached);
        setFooter(`page ${state.page}`);
        trimCache(category);
        prefetchNext(category, state.page);
        return;
    }

    showMessage("loading...");
    setFooter("external feed loading...");

    try {
        const data = await fetchPage(category, state.page);

        if (currentRequest !== state.requestId) {
            return;
        }

        renderItems(category, data.items || []);
        setFooter(`page ${state.page}`);

        trimCache(category);

        if (data.hasNext) {
            prefetchNext(category, state.page);
        }
    } catch (error) {
        if (currentRequest !== state.requestId) {
            return;
        }

        state.discoveredMaxPage = state.page;
        showMessage(`内容加载失败：${error.message}`);
        updatePager();
        setFooter("external feed unavailable");
    }
}

function loadCurrentPage() {
    updateNavigation();

    if (state.category === "已看") {
        loadLocalPage("已看", readSeenItems());
        return;
    }

    if (
        state.category === "漫画" &&
        state.mangaHistoryMode
    ) {
        loadLocalPage(
            "漫画 · 阅读历史",
            readMangaHistory()
        );
        return;
    }

    loadRemotePage();
}

mainButtons.forEach((button) => {
    button.addEventListener("click", () => {
        categoryPages[state.category] = state.page;

        state.category = button.dataset.category;
        state.mangaHistoryMode = false;
        state.page = categoryPages[state.category] || 1;
        state.discoveredMaxPage = state.page;
        saveUIState();

        loadCurrentPage();
    });
});

historyToggle.addEventListener("click", () => {
    if (!state.mangaHistoryMode) {
        categoryPages.漫画 = state.page;
        state.page = 1;
    } else {
        state.page = categoryPages.漫画 || 1;
    }

    state.mangaHistoryMode = !state.mangaHistoryMode;
    state.discoveredMaxPage = state.page;
    saveUIState();
    loadCurrentPage();
});

previousButton.addEventListener("click", () => {
    if (state.page <= 1 || state.category === "生物") {
        return;
    }

    state.page -= 1;
    categoryPages[state.category] = state.page;
    saveUIState();
    loadCurrentPage();
    window.scrollTo({ top: 0, behavior: "smooth" });
});

nextButton.addEventListener("click", () => {
    if (state.page >= state.discoveredMaxPage) {
        return;
    }

    const oldPage = state.page;

    if (state.category === "生物") {
        pageCache.生物.delete(oldPage);
        hasNextCache.生物.delete(oldPage);

        state.page = oldPage + 1;
        categoryPages.生物 = state.page;
        for (const page of [...pageCache.生物.keys()]) {
            if (page < state.page) {
                pageCache.生物.delete(page);
                hasNextCache.生物.delete(page);
            }
        }
    } else {
        state.page += 1;
        categoryPages[state.category] = state.page;
    }

    saveUIState();
    loadCurrentPage();
    window.scrollTo({ top: 0, behavior: "smooth" });
});

restoreUIState();
loadCurrentPage();
