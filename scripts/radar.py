"""用 TrendRadar 抓取榜单，生成 GitHub Pages 可直接读取的每日快照。"""

import argparse
import json
import re
from datetime import date, datetime
from itertools import zip_longest
from pathlib import Path
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import requests

OUTPUT = Path("public/radar/data")
ARCHIVE_URL = "https://destinyoooo.github.io/radar/data/archive.json"
BOARDS = {
    "weibo": ("微博", "weibo.com"),
    "zhihu": ("知乎", "zhihu.com"),
    "bilibili-hot-search": ("哔哩哔哩", "bilibili.com"),
    "baidu": ("百度", "baidu.com"),
}
TECH = {
    "juejin": ("掘金", "juejin.cn"),
    "v2ex-share": ("V2EX", "v2ex.com"),
    "github-trending-today": ("GitHub", "github.com"),
}
SOURCES = BOARDS | TECH
TAGS = {
    "数据库": r"数据库|向量检索|MySQL|Redis|PostgreSQL|MongoDB|SQL",
    "云原生": r"云原生|容器化|Kubernetes|Docker|K8s|DevOps",
    "后端": r"后端|并发编程|微服务|分布式系统|\bGo\b|Golang|Java(?!Script)|Python|Rust",
    "前端": r"前端|浏览器|React|Vue|JavaScript|TypeScript|CSS",
    "人工智能": r"大模型|人工智能|智能体|深度学习|ChatGPT|Claude|DeepSeek|GPT-\d|(?<![a-z])AI(?![a-z])|LLM",
    "开发工具": r"开发工具|编译器|命令行|插件|终端|VS Code|Cursor|Codex|WAF|IDE\b",
    "开源": r"开源|GitHub",
}


def collect():
    # 仅读取上游的独立采集模块，避免加载推送和 AI 服务。
    from fetcher import DataFetcher

    results, _, _ = DataFetcher().crawl_websites(
        list(SOURCES),
        domain_rules={key: domain for key, (_, domain) in SOURCES.items()},
    )
    return results


def articles(results, key):
    items = []
    for title, record in results.get(key, {}).items():
        url = record["url"] or record["mobileUrl"]
        if url and urlsplit(url).scheme == "https":
            items.append({"title": " ".join(title.split()), "url": url})
    return items


def rank_topics(boards):
    # 只合并去掉排版差异后相同的标题，保留 C++、C# 等有意义的符号。
    topics = {}
    for board in boards:
        for rank, item in enumerate(board["items"], 1):
            key = re.sub(r"[\s，。！？、：；“”‘’【】「」,.!?:;]+", "", item["title"]).casefold()
            topic = topics.setdefault(key, {"title": item["title"], "sources": {}, "best": rank})
            topic["sources"].setdefault(board["name"], item["url"])
            topic["best"] = min(topic["best"], rank)
    return sorted(topics.values(), key=lambda topic: (-len(topic["sources"]), topic["best"]))


def news(items, slot, previous):
    # 时间线按当天首次采集时间分组，来源不一定提供发布时间。
    seen = {item["url"] for item in previous}
    fresh = []
    # 交替展示各来源，避免首屏被一个来源占满。
    for row in zip_longest(*items.values()):
        for key, item in zip(items, row):
            if not item or item["url"] in seen:
                continue
            tag = next((name for name, pattern in TAGS.items() if re.search(pattern, item["title"], re.I)), None)
            if not tag and (key in BOARDS or key == "v2ex-share"):
                continue
            if key == "github-trending-today":
                tag = "开源"
            fresh.append({**item, "source": SOURCES[key][0], "tag": tag or "开发交流", "time": slot})
            seen.add(item["url"])
    return fresh + previous


def snapshot(results, now, previous):
    items = {key: articles(results, key) for key in TECH | BOARDS}
    if not any(items.values()):
        raise RuntimeError("所有来源均无有效数据，保留已发布的快照")
    updated = now.strftime("%H:%M")
    boards = []
    for key, (name, _) in BOARDS.items():
        board = {"id": key, "name": name, "items": items[key]}
        if not items[key]:
            board = next((b for b in previous.get("boards", []) if b["id"] == key), board)
        boards.append(board)

    return {
        "date": now.date().isoformat(),
        "updated": updated,
        "boards": boards,
        "topics": rank_topics(boards),
        "tech": news(items, f"{now.hour // 2 * 2:02d}:00", previous.get("tech", [])),
        "missing": [SOURCES[key][0] for key, entries in items.items() if not entries],
    }


def history(restore):
    if restore:
        response = requests.get(ARCHIVE_URL, params={"run": datetime.now().timestamp()}, timeout=30)
        if response.status_code == 404:
            return {}
        response.raise_for_status()
        return response.json()
    path = OUTPUT / "archive.json"
    return json.loads(path.read_bytes()) if path.exists() else {}


def publish(archive, current):
    archive[current["date"]] = current
    dates = sorted(archive, reverse=True)
    OUTPUT.mkdir(parents=True, exist_ok=True)

    def save(filename, data):
        with (OUTPUT / filename).open("w", encoding="utf-8") as out:
            json.dump(data, out, ensure_ascii=False, separators=(",", ":"))

    # Actions 只需恢复一次归档，访客只下载所选日期。
    for day in dates[1:]:
        save(date.fromisoformat(day).isoformat() + ".json", archive[day])
    save("latest.json", {**current, "dates": dates})
    save("archive.json", archive)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--restore", action="store_true", help="从已发布的 Pages 站点恢复历史")
    args = parser.parse_args()
    archive = history(args.restore)
    results = collect()
    now = datetime.now(ZoneInfo("Asia/Shanghai"))
    publish(archive, snapshot(results, now, archive.get(now.date().isoformat(), {})))
