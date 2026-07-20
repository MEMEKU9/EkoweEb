from __future__ import annotations

import json
import math
import hashlib
import os
import re
import threading
import time
import webbrowser
import xml.etree.ElementTree as ET
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlencode, urljoin, urlparse

import requests
from bs4 import BeautifulSoup
import fitz

ROOT = Path(__file__).resolve().parent
HOST = "0.0.0.0"
PORT = int(os.environ.get("PORT", "8765"))
IS_RENDER = bool(os.environ.get("RENDER"))
PAGE_SIZE = 10

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/150.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9,ja;q=0.8",
}

SESSION = requests.Session()
SESSION.headers.update(HEADERS)

CACHE: dict[str, tuple[float, object]] = {}
CACHE_SECONDS = 30 * 60


def clean_text(value: str | None) -> str:
    return " ".join((value or "").split())


def get(url: str, *, params=None, timeout=25) -> requests.Response:
    response = SESSION.get(
        url,
        params=params,
        timeout=timeout,
    )
    response.raise_for_status()
    return response


def get_json(url: str, *, params=None):
    return get(url, params=params).json()


def absolute_url(base: str, value: str | None) -> str:
    if not value:
        return ""

    if value.startswith("//"):
        return "https:" + value

    return urljoin(base, value)


def og_value(soup: BeautifulSoup, key: str) -> str:
    node = soup.select_one(
        f'meta[property="{key}"], meta[name="{key}"]'
    )

    return clean_text(node.get("content")) if node else ""


def deduplicate(items):
    output = []
    seen = set()

    for item in items:
        key = (
            item.get("url")
            or item.get("identifier")
            or item.get("title")
        )

        if not key or key in seen:
            continue

        seen.add(key)
        output.append(item)

    return output


# ---------- 生物：每次只取当前 10 条 ----------

def biology_page(page: int) -> dict:
    data = get_json(
        "https://api.inaturalist.org/v1/observations",
        params={
            "photos": "true",
            "quality_grade": "research",
            "order_by": "created_at",
            "order": "desc",
            "per_page": str(PAGE_SIZE),
            "page": str(page),
        },
    )

    items = []

    for observation in data.get("results", []):
        photos = observation.get("photos") or []

        if not photos:
            continue

        taxon = observation.get("taxon") or {}
        image = (
            photos[0].get("url") or ""
        ).replace("square", "medium")

        if not image:
            continue

        title = (
            taxon.get("preferred_common_name")
            or taxon.get("name")
            or "Unknown species"
        )

        date = observation.get("observed_on") or "recent"
        place = (
            observation.get("place_guess")
            or "location unknown"
        )

        items.append({
            "title": clean_text(title),
            "description": (
                f"iNaturalist · {date} · "
                f"{clean_text(place)}"
            ),
            "image": image,
            "url": (
                observation.get("uri")
                or (
                    "https://www.inaturalist.org/"
                    f"observations/{observation.get('id')}"
                )
            ),
            "category": "生物",
        })

    return {
        "items": items,
        "page": page,
        "hasNext": len(items) == PAGE_SIZE,
    }


# ---------- 服装：只建立轻量链接索引；当前页才读封面 ----------

def fashion_index():
    cached = CACHE.get("fashion-index")

    if (
        cached
        and time.time() - cached[0] < CACHE_SECONDS
    ):
        return cached[1]

    page_url = "https://www.archivepdf.net/scans"
    soup = BeautifulSoup(get(page_url).text, "html.parser")
    items = []

    for link in soup.select('a[href*="/scans/"]'):
        href = absolute_url(page_url, link.get("href"))

        if href.rstrip("/") == page_url.rstrip("/"):
            continue

        title = clean_text(
            link.get_text(" ", strip=True)
            or link.get("aria-label")
            or link.get("title")
        )

        if not title:
            continue

        items.append({
            "title": title[:180],
            "description": "ARCHIVE.pdf · Fashion archive",
            "image": "",
            "url": href,
            "category": "服装",
        })

    items = deduplicate(items)
    CACHE["fashion-index"] = (time.time(), items)

    return items


def enrich_fashion(items):
    output = []

    for item in items:
        copy = dict(item)

        try:
            soup = BeautifulSoup(
                get(item["url"], timeout=18).text,
                "html.parser",
            )

            copy["image"] = (
                og_value(soup, "og:image")
                or og_value(soup, "twitter:image")
            )

            copy["title"] = (
                og_value(soup, "og:title")
                or copy["title"]
            )
        except requests.RequestException:
            pass

        output.append(copy)

    return output


def fashion_page(page: int) -> dict:
    index = fashion_index()
    start = (page - 1) * PAGE_SIZE
    raw_items = index[start:start + PAGE_SIZE]
    items = enrich_fashion(raw_items)

    return {
        "items": items,
        "page": page,
        "hasNext": start + PAGE_SIZE < len(index),
    }


# ---------- 漫画 + 画集：当前页 10 条 ----------

NOT_ADULT = (
    ' AND NOT collection:eroticabooks'
    ' AND NOT subject:erotic'
    ' AND NOT subject:erotica'
    ' AND NOT subject:hentai'
    ' AND NOT subject:adult'
    ' AND NOT subject:ecchi'
    ' AND NOT subject:nsfw'
    ' AND NOT subject:pornography'
    ' AND NOT subject:nude'
)

MANGA_QUERY = (
    '(manga OR artbook OR "art book" '
    'OR illustrations OR "art works" '
    'OR artworks OR 画集 OR 設定資料集 '
    'OR "visual book") '
    'AND year:[1980 TO 2010] '
    'AND mediatype:texts'
    ' AND NOT access-restricted-item:true'
    ' AND (format:"Single Page Processed JP2 ZIP"'
    ' OR format:"Generic Raw Book Zip")'
    + NOT_ADULT
)

BLOCK_WORDS = (
    "erotic",
    "erotica",
    "hentai",
    "ecchi",
    "nsfw",
    "adult",
    "porn",
    "nude",
    "xxx",
    "18+",
    "seijin",
    "r18",
    "r-18",
)


def manga_page(page: int) -> dict:
    data = get_json(
        "https://archive.org/advancedsearch.php",
        params=[
            ("q", MANGA_QUERY),
            ("fl[]", "identifier"),
            ("fl[]", "title"),
            ("fl[]", "year"),
            ("sort[]", "downloads desc"),
            ("rows", str(PAGE_SIZE)),
            ("page", str(page)),
            ("output", "json"),
        ],
    )

    response = data.get("response") or {}
    docs = response.get("docs") or []
    items = []

    for doc in docs:
        identifier = clean_text(doc.get("identifier"))
        title = doc.get("title") or identifier

        if isinstance(title, list):
            title = title[0] if title else identifier

        title = clean_text(str(title))
        lower = f"{title} {identifier}".lower()

        if (
            not identifier
            or any(word in lower for word in BLOCK_WORDS)
        ):
            continue

        year = doc.get("year") or ""

        items.append({
            "identifier": identifier,
            "title": title,
            "description": (
                "Internet Archive · 漫画 / 画集"
                + (f" · {year}" if year else "")
            ),
            "image": (
                "https://archive.org/services/img/"
                f"{quote(identifier)}"
            ),
            "url": (
                "https://archive.org/details/"
                f"{quote(identifier)}"
            ),
            "category": "漫画",
            "year": year,
        })

    total = int(response.get("numFound") or 0)

    return {
        "items": items,
        "page": page,
        "hasNext": page * PAGE_SIZE < total,
    }


# ---------- 手办：直接读取 MFC 女性手办搜索结果，1990–2019 ----------

FIGURE_STATE = {
    "items": [],
    "seen_candidates": set(),
    "year": 1990,
    "source_page": 1,
    "finished": False,
}


def mfc_search_url(year: int, page: int) -> str:
    params = {
        "_tb": "item",
        "rootId": "0",
        "categoryId": "-1",
        "contentLevel": "-1",
        "year": str(year),
        "month": "0",
        "status": "-1",
        "releaseTypeId": "0",
        "tags[]": "female_figure",
        "sort": "date",
        "order": "asc",
        "output": "2",
        "tab": "search",
        "page": str(page),
    }
    return "https://myfigurecollection.net/?" + urlencode(params)


def first_value(node, names):
    for name in names:
        value = node.get(name)
        if value:
            return value
    return ""


def parse_mfc_result_page(html: str, year: int):
    soup = BeautifulSoup(html, "html.parser")
    items = []

    # 搜索页本身已经使用 female_figure 标签筛选；这里直接读取卡片，
    # 不再逐条访问详情页，避免几十次请求导致整页卡在 loading。
    for link in soup.select('a[href*="/item/"]'):
        href = absolute_url("https://myfigurecollection.net/", link.get("href"))
        match = re.search(r"/item/(\d+)", href)
        if not match:
            continue

        card = link
        for _ in range(4):
            if card.parent is None:
                break
            card = card.parent
            if card.select_one("img"):
                break

        image_node = link.select_one("img") or card.select_one("img")
        image = ""
        image_alt = ""
        if image_node:
            image = first_value(
                image_node,
                ("data-src", "data-original", "data-lazy-src", "src"),
            )
            image = absolute_url("https://myfigurecollection.net/", image)
            image_alt = clean_text(image_node.get("alt"))

        title = clean_text(
            link.get("title")
            or link.get("aria-label")
            or image_alt
            or link.get_text(" ", strip=True)
        )

        if not title:
            title_node = card.select_one("h1, h2, h3, h4, .title, [class*=title]")
            title = clean_text(title_node.get_text(" ", strip=True) if title_node else "")

        # 无图卡片通常是导航或推荐链接，不作为信息流条目。
        if not image:
            continue

        item_id = match.group(1)
        items.append({
            "id": item_id,
            "title": title or f"MFC Item {item_id}",
            "url": f"https://myfigurecollection.net/item/{item_id}",
            "image": image,
            "year": year,
            "description": f"MyFigureCollection · {year}",
            "category": "手办",
        })

    return deduplicate(items)


def source_has_next(html: str, current_page: int) -> bool:
    soup = BeautifulSoup(html, "html.parser")
    for link in soup.select('a[href*="page="]'):
        match = re.search(r"[?&]page=(\d+)", link.get("href") or "")
        if match and int(match.group(1)) > current_page:
            return True
    return False


def load_more_figure_index(target_count: int):
    attempts = 0
    while len(FIGURE_STATE["items"]) < target_count and not FIGURE_STATE["finished"]:
        attempts += 1
        if attempts > 60:
            break

        year = FIGURE_STATE["year"]
        source_page = FIGURE_STATE["source_page"]
        html = get(mfc_search_url(year, source_page), timeout=30).text
        candidates = parse_mfc_result_page(html, year)

        for candidate in candidates:
            item_id = candidate["id"]
            if item_id in FIGURE_STATE["seen_candidates"]:
                continue
            FIGURE_STATE["seen_candidates"].add(item_id)
            FIGURE_STATE["items"].append(candidate)
            if len(FIGURE_STATE["items"]) >= target_count:
                break

        if source_has_next(html, source_page):
            FIGURE_STATE["source_page"] += 1
        else:
            FIGURE_STATE["year"] += 1
            FIGURE_STATE["source_page"] = 1
            if FIGURE_STATE["year"] > 2019:
                FIGURE_STATE["finished"] = True


def figures_page(page: int) -> dict:
    start = (page - 1) * PAGE_SIZE
    target_count = start + PAGE_SIZE + 1
    load_more_figure_index(target_count)
    items = FIGURE_STATE["items"][start:start + PAGE_SIZE]

    return {
        "items": items,
        "page": page,
        "hasNext": len(FIGURE_STATE["items"]) > start + PAGE_SIZE or not FIGURE_STATE["finished"],
    }


# ---------- 自制移动端阅读器：统一下载 PDF，并由本地逐页渲染 ----------

PDF_CACHE = ROOT / ".pdf_cache"
PDF_CACHE.mkdir(exist_ok=True)
PDF_REGISTRY: dict[str, Path] = {}


def proxy_url(remote_url: str) -> str:
    return "/api/image?" + urlencode({"url": remote_url})


def safe_remote_url(url: str) -> str:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        raise ValueError("文件地址无效。")
    if parsed.hostname in ("127.0.0.1", "localhost"):
        raise ValueError("禁止读取本机地址。")
    return url


def download_pdf(remote_url: str, cache_key: str) -> tuple[str, Path, int]:
    remote_url = safe_remote_url(remote_url)
    token = hashlib.sha256(cache_key.encode("utf-8")).hexdigest()[:24]
    path = PDF_CACHE / f"{token}.pdf"

    if not path.exists() or path.stat().st_size < 1024:
        temp = path.with_suffix(".part")
        with SESSION.get(remote_url, stream=True, timeout=90, headers={**HEADERS, "Referer": remote_url}) as response:
            response.raise_for_status()
            content_type = (response.headers.get("Content-Type") or "").lower()
            if "pdf" not in content_type and not remote_url.lower().split("?")[0].endswith(".pdf"):
                raise RuntimeError("找到的文件不是 PDF。")
            total = 0
            with temp.open("wb") as file:
                for chunk in response.iter_content(256 * 1024):
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > 500 * 1024 * 1024:
                        raise RuntimeError("PDF 超过 500MB，已停止读取。")
                    file.write(chunk)
        temp.replace(path)

    try:
        with fitz.open(path) as doc:
            total_pages = doc.page_count
    except Exception:
        path.unlink(missing_ok=True)
        raise RuntimeError("PDF 文件损坏或无法解析。")

    if total_pages < 1:
        raise RuntimeError("PDF 中没有页面。")

    PDF_REGISTRY[token] = path
    return token, path, total_pages


def pdf_manifest(title: str, remote_url: str, cache_key: str, kind: str) -> dict:
    token, _, total = download_pdf(remote_url, cache_key)
    pages = [
        {
            "index": index + 1,
            "url": f"/api/pdf-page?token={token}&page={index + 1}",
        }
        for index in range(total)
    ]
    return {
        "kind": kind,
        "title": clean_text(title),
        "pageProgression": "lr",
        "pages": pages,
        "total": total,
    }


def find_fashion_pdf(page_url: str) -> tuple[str, str]:
    html = get(page_url, timeout=35).text
    soup = BeautifulSoup(html, "html.parser")
    candidates = []

    def add(value):
        if not value:
            return
        value = absolute_url(page_url, value.replace("\\/", "/"))
        if ".pdf" in value.lower() and value not in candidates:
            candidates.append(value)

    for node in soup.select("a[href], iframe[src], embed[src], object[data]"):
        add(node.get("href") or node.get("src") or node.get("data"))

    for match in re.findall(r'https?://[^"\'\s<>]+?\.pdf(?:\?[^"\'\s<>]*)?', html, re.I):
        add(match)

    if not candidates:
        raise RuntimeError("这个服装页面没有找到可读取的 PDF 文件。")

    title = og_value(soup, "og:title") or clean_text(soup.title.string if soup.title else "服装扫描")
    return title, candidates[0]


def fashion_reader_manifest(page_url: str) -> dict:
    title, pdf_url = find_fashion_pdf(page_url)
    return pdf_manifest(title, pdf_url, "fashion:" + page_url, "fashion")


def archive_page_count(identifier: str) -> int:
    metadata = get_json(f"https://archive.org/metadata/{quote(identifier)}")
    files = metadata.get("files") or []

    scan_name = ""
    djvu_name = ""
    for entry in files:
        name = str(entry.get("name") or "")
        lower = name.lower()
        if lower.endswith("_scandata.xml"):
            scan_name = name
            break
        if lower.endswith("_djvu.xml"):
            djvu_name = name

    name = scan_name or djvu_name
    if not name:
        return 0

    url = f"https://archive.org/download/{quote(identifier)}/{quote(name, safe='/')}"
    root = ET.fromstring(get(url, timeout=25).content)

    if scan_name:
        pages = root.findall(".//pageData/page")
        if not pages:
            pages = root.findall(".//page")
        return len(pages)

    return len(root.findall(".//OBJECT"))


def ia_reader_manifest(identifier: str) -> dict:
    metadata = get_json(f"https://archive.org/metadata/{quote(identifier)}")
    item_meta = metadata.get("metadata") or {}

    if item_meta.get("access-restricted-item") in (True, "true", "1"):
        raise RuntimeError("这个条目属于受限借阅内容，无法在自制阅读器中读取。")

    files = metadata.get("files") or []
    pdfs = []
    for entry in files:
        name = entry.get("name") or ""
        lower = name.lower()
        if not lower.endswith(".pdf"):
            continue
        if any(word in lower for word in ("text pdf", "bw.pdf", "_bw.pdf")):
            priority = 2
        else:
            priority = 0 if entry.get("source") == "original" else 1
        try:
            size = int(entry.get("size") or 0)
        except ValueError:
            size = 0
        pdfs.append((priority, -size, name))

    if not pdfs:
        raise RuntimeError("这个条目没有可下载的 PDF；旧 BookReader 接口也不稳定。")

    pdfs.sort()
    name = pdfs[0][2]
    remote_url = f"https://archive.org/download/{quote(identifier)}/{quote(name, safe='/')}"
    title = item_meta.get("title") or identifier
    return pdf_manifest(str(title), remote_url, "ia:" + identifier + ":" + name, "manga")


def reader_manifest(kind: str, identifier: str, page_url: str) -> dict:
    if kind == "manga":
        if not identifier:
            raise ValueError("缺少漫画 identifier。")
        return ia_reader_manifest(identifier)
    if kind == "fashion":
        if not page_url:
            raise ValueError("缺少服装扫描地址。")
        return fashion_reader_manifest(page_url)
    raise ValueError("未知阅读器类型。")


def stream_remote_image(handler, remote_url: str):
    remote_url = safe_remote_url(remote_url)
    response = SESSION.get(remote_url, stream=True, timeout=45, headers={**HEADERS, "Referer": remote_url})
    response.raise_for_status()
    data = response.content
    handler.send_response(200)
    handler.send_header("Content-Type", response.headers.get("Content-Type", "image/jpeg"))
    handler.send_header("Content-Length", str(len(data)))
    handler.send_header("Cache-Control", "public, max-age=3600")
    handler.end_headers()
    handler.wfile.write(data)


def render_pdf_page(handler, token: str, page_number: int):
    path = PDF_REGISTRY.get(token) or (PDF_CACHE / f"{token}.pdf")
    if not path.exists():
        handler.send_error(404, "PDF cache not found")
        return

    with fitz.open(path) as doc:
        if page_number < 1 or page_number > doc.page_count:
            handler.send_error(404, "Page not found")
            return
        page = doc.load_page(page_number - 1)
        # 约 144dpi，手机阅读清晰，同时避免单页过大。
        pix = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
        data = pix.tobytes("jpeg", jpg_quality=84)

    handler.send_response(200)
    handler.send_header("Content-Type", "image/jpeg")
    handler.send_header("Content-Length", str(len(data)))
    handler.send_header("Cache-Control", "no-store, max-age=0")
    handler.end_headers()
    handler.wfile.write(data)


LOADERS = {
    "biology": biology_page,
    "fashion": fashion_page,
    "manga": manga_page,
    "figures": figures_page,
}


class Handler(SimpleHTTPRequestHandler):
    def translate_path(self, path: str) -> str:
        requested = super().translate_path(path)
        relative = Path(requested).relative_to(Path.cwd())
        return str(ROOT / relative)

    def do_GET(self):
        parsed = urlparse(self.path)

        if parsed.path == "/api/archive-page-count":
            query = parse_qs(parsed.query)
            identifier = query.get("identifier", [""])[0]
            try:
                total = archive_page_count(identifier) if identifier else 0
                body = json.dumps({"total": total}, ensure_ascii=False).encode("utf-8")
                status = 200
            except Exception as error:
                print(f"页数读取失败：{error}")
                body = json.dumps({"total": 0, "error": str(error)}, ensure_ascii=False).encode("utf-8")
                status = 502

            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/api/reader":
            query = parse_qs(parsed.query)
            kind = query.get("kind", [""])[0]
            identifier = query.get("identifier", [""])[0]
            page_url = query.get("url", [""])[0]

            try:
                result = reader_manifest(
                    kind=kind,
                    identifier=identifier,
                    page_url=page_url,
                )
                body = json.dumps(
                    result,
                    ensure_ascii=False,
                ).encode("utf-8")
                status = 200
            except Exception as error:
                print(f"reader 加载失败：{error}")
                body = json.dumps(
                    {"pages": [], "error": str(error)},
                    ensure_ascii=False,
                ).encode("utf-8")
                status = 502

            self.send_response(status)
            self.send_header(
                "Content-Type",
                "application/json; charset=utf-8",
            )
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/api/pdf-page":
            query = parse_qs(parsed.query)
            token = query.get("token", [""])[0]
            try:
                page_number = int(query.get("page", ["1"])[0])
                render_pdf_page(self, token, page_number)
            except Exception as error:
                print(f"PDF 页面渲染失败：{error}")
                self.send_error(502, str(error))
            return

        if parsed.path == "/api/image":
            query = parse_qs(parsed.query)
            remote_url = query.get("url", [""])[0]

            try:
                stream_remote_image(self, remote_url)
            except Exception as error:
                print(f"图片转发失败：{error}")
                self.send_error(502, str(error))

            return

        if parsed.path.startswith("/api/"):
            endpoint = parsed.path.removeprefix("/api/")
            loader = LOADERS.get(endpoint)

            if not loader:
                self.send_error(404)
                return

            query = parse_qs(parsed.query)

            try:
                page = max(
                    1,
                    int(query.get("page", ["1"])[0]),
                )
            except ValueError:
                page = 1

            try:
                result = loader(page)
                body = json.dumps(
                    result,
                    ensure_ascii=False,
                ).encode("utf-8")
                status = 200
            except Exception as error:
                print(f"{endpoint} 加载失败：{error}")

                body = json.dumps({
                    "items": [],
                    "page": page,
                    "hasNext": False,
                    "error": str(error),
                }, ensure_ascii=False).encode("utf-8")

                status = 502

            self.send_response(status)
            self.send_header(
                "Content-Type",
                "application/json; charset=utf-8",
            )
            self.send_header(
                "Cache-Control",
                "no-store",
            )
            self.send_header(
                "Content-Length",
                str(len(body)),
            )
            self.end_headers()
            self.wfile.write(body)
            return

        if parsed.path == "/":
            self.path = "/index.html"

        return super().do_GET()


def open_browser(port: int):
    time.sleep(0.8)
    webbrowser.open(f"http://127.0.0.1:{port}/")


def create_server():
    if IS_RENDER:
        return ThreadingHTTPServer((HOST, PORT), Handler), PORT

    last_error = None
    for port in range(PORT, PORT + 20):
        try:
            return ThreadingHTTPServer((HOST, port), Handler), port
        except OSError as error:
            last_error = error

    raise RuntimeError(
        f"端口 {PORT} 到 {PORT + 19} 都被占用，请关闭旧的 EkoweEb 黑色窗口。"
    ) from last_error


if __name__ == "__main__":
    server, active_port = create_server()

    print("")
    print("EkoweEb v18 正在启动……")
    print(f"浏览器地址：http://{HOST}:{active_port}/")
    if active_port != PORT:
        print(f"检测到旧程序占用了 {PORT}，已自动改用 {active_port}。")
    print("漫画阅读器：独立页面内嵌 Internet Archive 官方 BookReader。")
    print("关闭这个窗口，网站就会停止。")
    print("")

    if not IS_RENDER:
        threading.Thread(
            target=open_browser,
            args=(active_port,),
            daemon=True,
        ).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
