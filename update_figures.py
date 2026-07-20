from __future__ import annotations

import json
import re
import time
from pathlib import Path
from urllib.parse import urlencode, urljoin

import requests
from bs4 import BeautifulSoup

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "figures_1990_2010.json"
START_YEAR = 1990
END_YEAR = 2010
DELAY_SECONDS = 1.8

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/150.0 Safari/537.36"
    ),
    "Accept-Language": "en-US,en;q=0.9,ja;q=0.8",
    "Referer": "https://myfigurecollection.net/",
}

session = requests.Session()
session.headers.update(HEADERS)


def clean_text(value: str | None) -> str:
    return " ".join((value or "").split())


def absolute_url(value: str | None) -> str:
    if not value:
        return ""
    if value.startswith("//"):
        return "https:" + value
    return urljoin("https://myfigurecollection.net/", value)


def search_url(year: int, page: int) -> str:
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


def fetch(url: str) -> str:
    last_error = None
    for attempt in range(5):
        try:
            response = session.get(url, timeout=40)
            if response.status_code == 403:
                raise RuntimeError("MFC 返回 403。请稍后再试，或关闭代理/VPN。")
            response.raise_for_status()
            return response.text
        except Exception as exc:
            last_error = exc
            wait = 4 + attempt * 4
            print(f"请求失败，{wait} 秒后重试：{exc}")
            time.sleep(wait)
    raise RuntimeError(str(last_error))


def parse_page(html: str, year: int) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    output = []
    seen = set()

    for link in soup.select('a[href*="/item/"]'):
        href = absolute_url(link.get("href"))
        match = re.search(r"/item/(\d+)", href)
        if not match:
            continue
        item_id = match.group(1)
        if item_id in seen:
            continue

        card = link
        for _ in range(5):
            if card.parent is None:
                break
            card = card.parent
            if card.select_one("img"):
                break

        img = link.select_one("img") or card.select_one("img")
        if not img:
            continue

        image = ""
        for name in ("data-src", "data-original", "data-lazy-src", "src"):
            if img.get(name):
                image = absolute_url(img.get(name))
                break
        if not image:
            continue

        title = clean_text(
            link.get("title")
            or link.get("aria-label")
            or img.get("alt")
            or link.get_text(" ", strip=True)
        )
        if not title:
            title_node = card.select_one("h1,h2,h3,h4,.title,[class*=title]")
            title = clean_text(title_node.get_text(" ", strip=True) if title_node else "")

        seen.add(item_id)
        detail_url = f"https://myfigurecollection.net/item/{item_id}"
        output.append({
            "id": item_id,
            "item_id": item_id,
            "title": title or f"MFC Item {item_id}",
            "url": detail_url,
            "detail_url": detail_url,
            "image": image,
            "image_url": image,
            "year": year,
            "description": f"MyFigureCollection · {year}",
            "category": "手办",
        })

    return output


def has_next(html: str, page: int) -> bool:
    soup = BeautifulSoup(html, "html.parser")
    for link in soup.select('a[href*="page="]'):
        match = re.search(r"[?&]page=(\d+)", link.get("href") or "")
        if match and int(match.group(1)) > page:
            return True
    return False


def main() -> None:
    all_items: list[dict] = []
    seen_ids: set[str] = set()

    for year in range(START_YEAR, END_YEAR + 1):
        page = 1
        while True:
            url = search_url(year, page)
            print(f"正在抓取 {year} 年，第 {page} 页……")
            html = fetch(url)
            items = parse_page(html, year)
            # 只接受真正的 MFC 详情页；缩略图地址绝不能作为点击链接。
            items = [
                item for item in items
                if re.fullmatch(r"https://myfigurecollection\.net/item/\d+", item.get("url", ""))
            ]

            added = 0
            for item in items:
                if item["id"] in seen_ids:
                    continue
                seen_ids.add(item["id"])
                all_items.append(item)
                added += 1

            OUT.write_text(
                json.dumps(all_items, ensure_ascii=False, indent=2),
                encoding="utf-8",
            )
            print(f"本页新增 {added} 个，累计 {len(all_items)} 个。")

            if not has_next(html, page):
                break
            page += 1
            time.sleep(DELAY_SECONDS)

        time.sleep(DELAY_SECONDS)

    print(f"完成：{len(all_items)} 个手办。文件：{OUT.name}")


if __name__ == "__main__":
    main()
