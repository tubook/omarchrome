#!/usr/bin/env python3
"""Omarchrome Smart Tab Group Classifier.

Reads local Chrome/Chromium/Brave/Edge Bookmarks (JSON) and History (SQLite,
copied to a temporary file to avoid browser write locks), analyzes domains and
titles using an offline heuristic engine plus optional AI semantic clustering
(Ollama, Gemini, or OpenAI-compatible endpoints), and atomically updates
~/.config/hypr/omarchrome/tab-groups.json for live hot-reload.

Pure Python 3 standard library, zero external dependencies.
"""

import argparse
import collections
import json
import math
import os
import re
import shutil
import sqlite3
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

VALID_COLORS = (
    "grey",
    "blue",
    "red",
    "yellow",
    "green",
    "pink",
    "purple",
    "cyan",
    "orange",
)

CHROME_EPOCH_OFFSET_SEC = 11644473600

BROWSER_PROFILE_RELPATHS = (
    os.path.join("google-chrome", "Default"),
    os.path.join("chromium", "Default"),
    os.path.join("BraveSoftware", "Brave-Browser", "Default"),
    os.path.join("microsoft-edge", "Default"),
)

IGNORED_BOOKMARK_FOLDERS = {
    "",
    "bookmarks",
    "bookmarks bar",
    "bookmark bar",
    "other bookmarks",
    "mobile bookmarks",
    "synced bookmarks",
    "favorites",
    "favorites bar",
    "unsorted bookmarks",
}

MULTI_PART_TLDS = {
    "co.uk",
    "org.uk",
    "ac.uk",
    "com.cn",
    "net.cn",
    "org.cn",
    "gov.cn",
    "com.au",
    "co.jp",
    "ne.jp",
    "or.jp",
    "com.tw",
    "com.hk",
    "com.sg",
    "com.br",
}

# Built-in domain & keyword heuristics for offline zero-dependency classification.
OFFLINE_CATEGORIES = [
    {
        "name": "Dev",
        "color": "blue",
        "domains": (
            "github.com",
            "*.github.io",
            "gitlab.com",
            "bitbucket.org",
            "stackoverflow.com",
            "npmjs.com",
            "vercel.com",
            "cloudflare.com",
            "crates.io",
            "pypi.org",
            "hub.docker.com",
            "localhost",
            "127.0.0.1",
            "linear.app",
            "sentry.io",
            "grafana.com",
        ),
        "title_keywords": (
            "pull request",
            "github",
            "gitlab",
            "stack overflow",
            "api reference",
            "repository",
            "commit",
            "jenkins",
            "grafana",
            "kibana",
            "prometheus",
            "swagger",
            "openapi",
            "localhost",
        ),
        "host_keywords": ("git", "ci", "dev", "api", "sentry", "grafana", "jenkins", "jira"),
    },
    {
        "name": "AI",
        "color": "purple",
        "domains": (
            "chatgpt.com",
            "chat.openai.com",
            "openai.com",
            "claude.ai",
            "anthropic.com",
            "gemini.google.com",
            "aistudio.google.com",
            "deepseek.com",
            "*.deepseek.com",
            "perplexity.ai",
            "poe.com",
            "huggingface.co",
            "openrouter.ai",
            "cursor.com",
        ),
        "title_keywords": (
            "chatgpt",
            "claude",
            "gemini",
            "deepseek",
            "hugging face",
            "llm",
            "prompt",
            "copilot",
        ),
        "host_keywords": ("ai", "llm", "gpt", "chat"),
    },
    {
        "name": "Docs",
        "color": "green",
        "domains": (
            "developer.mozilla.org",
            "docs.google.com",
            "notion.so",
            "*.notion.site",
            "*.feishu.cn",
            "yuque.com",
            "wikipedia.org",
            "*.wikipedia.org",
            "*.readthedocs.io",
            "wiki.archlinux.org",
            "wiki.hypr.land",
            "omarchy.org",
            "confluence.atlassian.com",
        ),
        "title_keywords": (
            "documentation",
            "manual",
            "wiki",
            "handbook",
            "guide",
            "reference",
            "tutorial",
            "mdn",
            "rfc ",
        ),
        "host_keywords": ("docs", "doc", "wiki", "manual", "learn", "guide"),
    },
    {
        "name": "Video",
        "color": "red",
        "domains": (
            "youtube.com",
            "youtu.be",
            "bilibili.com",
            "*.bilibili.com",
            "twitch.tv",
            "netflix.com",
            "vimeo.com",
            "iqiyi.com",
            "youku.com",
        ),
        "title_keywords": ("youtube", "bilibili", "twitch", "netflix", "livestream", "podcast"),
        "host_keywords": ("video", "tv", "stream", "live"),
    },
    {
        "name": "Social",
        "color": "pink",
        "domains": (
            "x.com",
            "twitter.com",
            "reddit.com",
            "*.reddit.com",
            "v2ex.com",
            "zhihu.com",
            "*.zhihu.com",
            "xiaohongshu.com",
            "news.ycombinator.com",
            "threads.net",
            "bsky.app",
            "weibo.com",
            "discord.com",
            "slack.com",
        ),
        "title_keywords": ("hacker news", "reddit", "v2ex", "discord", "slack", "forum"),
        "host_keywords": ("forum", "bbs", "community", "social"),
    },
    {
        "name": "Mail",
        "color": "cyan",
        "domains": (
            "mail.google.com",
            "outlook.live.com",
            "outlook.office.com",
            "mail.proton.me",
            "mail.qq.com",
            "mail.163.com",
            "fastmail.com",
        ),
        "title_keywords": ("inbox", "gmail", "outlook", "webmail", "proton mail"),
        "host_keywords": ("mail", "webmail"),
    },
    {
        "name": "Design",
        "color": "yellow",
        "domains": (
            "figma.com",
            "dribbble.com",
            "behance.net",
            "canva.com",
            "excalidraw.com",
            "miro.com",
            "framer.com",
        ),
        "title_keywords": ("figma", "design", "prototype", "wireframe", "whiteboard"),
        "host_keywords": ("design", "figma", "proto", "prototype"),
    },
    {
        "name": "Shopping",
        "color": "orange",
        "domains": (
            "amazon.com",
            "*.amazon.com",
            "taobao.com",
            "*.taobao.com",
            "tmall.com",
            "*.tmall.com",
            "jd.com",
            "*.jd.com",
            "ebay.com",
            "aliexpress.com",
        ),
        "title_keywords": ("shopping", "checkout", "cart", "store"),
        "host_keywords": ("shop", "store", "mall"),
    },
]


def get_config_home() -> str:
    return os.environ.get("XDG_CONFIG_HOME") or os.path.expanduser("~/.config")


def get_state_home() -> str:
    return os.environ.get("XDG_STATE_HOME") or os.path.expanduser("~/.local/state")


def get_default_output_path() -> str:
    return os.path.join(get_config_home(), "hypr", "omarchrome", "tab-groups.json")


def get_group_events_path() -> str:
    return os.path.join(get_state_home(), "omarchrome", "group-events.jsonl")


def collect_manual_group_events(events_path: str | None = None) -> tuple[dict[str, dict], list[dict]]:
    """Read user manual tab-grouping events from group-events.jsonl.

    Returns (domain_votes, recent_examples) where domain_votes maps
    domain -> {"group": topGroupTitle, "color": preferredColor, "count": votes}.
    """
    path = events_path or get_group_events_path()
    if not os.path.isfile(path):
        return {}, []

    votes_by_domain: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)
    color_by_group: dict[str, collections.Counter] = collections.defaultdict(collections.Counter)
    recent_examples: list[dict] = []

    try:
        with open(path, "r", encoding="utf-8") as fh:
            for raw_line in fh:
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    ev = json.loads(line)
                except ValueError:
                    continue
                if not isinstance(ev, dict):
                    continue
                domain = str(ev.get("domain") or "").strip().lower()
                group_title = sanitize_group_name(str(ev.get("groupTitle") or ""))
                color = str(ev.get("groupColor") or "grey").strip().lower()
                if not domain or not group_title or group_title.lower() == "other":
                    continue
                votes_by_domain[domain][group_title] += 1
                if color in VALID_COLORS:
                    color_by_group[group_title.lower()][color] += 1
                recent_examples.append({
                    "domain": domain,
                    "title": str(ev.get("title") or "")[:80],
                    "group": group_title,
                })
    except OSError:
        return {}, []

    learned: dict[str, dict] = {}
    for domain, counter in votes_by_domain.items():
        top_group, count = counter.most_common(1)[0]
        colors = color_by_group.get(top_group.lower())
        top_color = colors.most_common(1)[0][0] if colors else deterministic_color(top_group.lower())
        learned[domain] = {"group": top_group, "color": top_color, "count": count}

    return learned, recent_examples[-25:]


def discover_browser_profiles(explicit_dir: str | None = None) -> list[str]:
    if explicit_dir:
        expanded = os.path.expanduser(explicit_dir)
        return [expanded] if os.path.isdir(expanded) else []

    config_home = get_config_home()
    found = []
    for rel in BROWSER_PROFILE_RELPATHS:
        candidate = os.path.join(config_home, rel)
        if os.path.isdir(candidate):
            found.append(candidate)
    return found


def normalize_hostname(raw_url: str) -> str:
    if not raw_url or not raw_url.startswith(("http://", "https://")):
        return ""
    try:
        host = (urllib.parse.urlparse(raw_url).hostname or "").strip().lower()
    except ValueError:
        return ""
    if not host:
        return ""
    if host.startswith("www."):
        host = host[4:]
    return host


def is_ip_address(host: str) -> bool:
    return bool(re.fullmatch(r"\d{1,3}(\.\d{1,3}){3}", host)) or ":" in host


def extract_registrable_domain(host: str) -> str:
    if not host or host == "localhost" or is_ip_address(host):
        return host
    parts = host.split(".")
    if len(parts) <= 2:
        return host
    last_two = ".".join(parts[-2:])
    if last_two in MULTI_PART_TLDS and len(parts) >= 3:
        return ".".join(parts[-3:])
    return last_two


def matches_pattern(host: str, pattern: str) -> bool:
    pat = pattern.strip().lower()
    if not host or not pat:
        return False
    if pat.startswith("*."):
        suffix = pat[2:]
        return host == suffix or host.endswith("." + suffix)
    return host == pat


def deterministic_color(seed: str) -> str:
    h = 0
    for ch in seed:
        h = (h * 31 + ord(ch)) & 0xFFFFFFFF
    return VALID_COLORS[h % len(VALID_COLORS)]


def sanitize_group_name(raw_name: str) -> str:
    cleaned = re.sub(r"\s+", " ", (raw_name or "").strip())
    return cleaned[:28]


def collect_bookmarks(profile_dirs: list[str]) -> dict[str, dict]:
    """Collect bookmark domains, folder votes, and sample titles."""
    stats: dict[str, dict] = {}

    def walk(node: dict, folder_stack: list[str]) -> None:
        node_type = node.get("type")
        if node_type == "url":
            host = normalize_hostname(node.get("url") or "")
            if not host:
                return
            entry = stats.setdefault(
                host,
                {"bookmark_count": 0, "folders": collections.Counter(), "titles": []},
            )
            entry["bookmark_count"] += 1
            for folder in reversed(folder_stack):
                if folder.lower() not in IGNORED_BOOKMARK_FOLDERS:
                    entry["folders"][folder] += 1
                    break
            title = (node.get("name") or "").strip()
            if title and len(entry["titles"]) < 5 and title not in entry["titles"]:
                entry["titles"].append(title)
        elif node_type == "folder":
            name = (node.get("name") or "").strip()
            next_stack = folder_stack + ([name] if name else [])
            for child in node.get("children") or []:
                if isinstance(child, dict):
                    walk(child, next_stack)

    for pdir in profile_dirs:
        bm_path = os.path.join(pdir, "Bookmarks")
        if not os.path.isfile(bm_path):
            continue
        try:
            with open(bm_path, "r", encoding="utf-8") as fh:
                data = json.load(fh)
            roots = data.get("roots") or {}
            for root_node in roots.values():
                if isinstance(root_node, dict):
                    walk(root_node, [])
        except (OSError, ValueError, TypeError):
            continue

    return stats


def collect_history(profile_dirs: list[str], days_lookback: int = 90) -> dict[str, dict]:
    """Copy Chrome History SQLite DB to a temp file and aggregate domain scores."""
    stats: dict[str, dict] = {}
    now_unix = time.time()
    cutoff_chrome_us = int((now_unix - days_lookback * 86400 + CHROME_EPOCH_OFFSET_SEC) * 1_000_000)

    for pdir in profile_dirs:
        hist_path = os.path.join(pdir, "History")
        if not os.path.isfile(hist_path):
            continue

        tmp_fd, tmp_copy = tempfile.mkstemp(prefix="omarchrome_hist_", suffix=".sqlite")
        os.close(tmp_fd)
        try:
            shutil.copy2(hist_path, tmp_copy)
            conn = sqlite3.connect(f"file:{tmp_copy}?mode=ro", uri=True)
            try:
                cur = conn.execute(
                    """
                    SELECT url, title, visit_count, last_visit_time
                    FROM urls
                    WHERE last_visit_time >= ? AND visit_count > 0
                    ORDER BY visit_count DESC
                    LIMIT 5000
                    """,
                    (cutoff_chrome_us,),
                )
                for url, title, visit_count, last_visit_time in cur:
                    host = normalize_hostname(url or "")
                    if not host:
                        continue
                    age_days = max(
                        0.0,
                        (now_unix - ((last_visit_time / 1_000_000.0) - CHROME_EPOCH_OFFSET_SEC)) / 86400.0,
                    )
                    recency_weight = math.exp(-age_days / 30.0)
                    score = float(visit_count) * (0.35 + 0.65 * recency_weight)

                    entry = stats.setdefault(
                        host,
                        {"visit_count": 0, "score": 0.0, "titles": []},
                    )
                    entry["visit_count"] += int(visit_count)
                    entry["score"] += score
                    clean_title = (title or "").strip()
                    if clean_title and len(entry["titles"]) < 5 and clean_title not in entry["titles"]:
                        entry["titles"].append(clean_title)
            finally:
                conn.close()
        except (OSError, sqlite3.Error):
            continue
        finally:
            if os.path.exists(tmp_copy):
                try:
                    os.unlink(tmp_copy)
                except OSError:
                    pass

    return stats


def merge_domain_profiles(
    bookmarks: dict[str, dict],
    history: dict[str, dict],
    min_visits: int = 3,
) -> dict[str, dict]:
    merged: dict[str, dict] = {}
    all_hosts = set(bookmarks.keys()) | set(history.keys())

    for host in all_hosts:
        bm = bookmarks.get(host) or {}
        hi = history.get(host) or {}
        bm_count = int(bm.get("bookmark_count") or 0)
        visit_count = int(hi.get("visit_count") or 0)
        if bm_count == 0 and visit_count < min_visits:
            continue

        titles: list[str] = []
        for t in list(bm.get("titles") or []) + list(hi.get("titles") or []):
            if t not in titles and len(titles) < 5:
                titles.append(t)

        folders = bm.get("folders") or collections.Counter()
        top_folder = folders.most_common(1)[0][0] if folders else ""
        score = float(hi.get("score") or 0.0) + bm_count * 10.0

        merged[host] = {
            "host": host,
            "base_domain": extract_registrable_domain(host),
            "bookmark_count": bm_count,
            "visit_count": visit_count,
            "score": round(score, 2),
            "top_folder": sanitize_group_name(top_folder),
            "titles": titles,
        }

    return merged


# Mapping from common granular bookmark folder keywords into clean macro-categories
# so coarse mode converges into 6-8 stable groups instead of dozens of tiny folders.
COARSE_FOLDER_MAP = (
    ("Dev", "blue", ("dev", "code", "git", "css", "ui", "node", "js", "ts", "frontend", "backend", "db", "sql", "tool", "api", "cloud", "linux", "ops", "codepen")),
    ("AI", "purple", ("ai", "llm", "gpt", "prompt", "ml")),
    ("Docs", "green", ("doc", "wiki", "blog", "read", "book", "learn", "tutorial", "guide", "note", "study")),
    ("Design", "yellow", ("design", "figma", "icon", "font", "color", "ux")),
    ("Video", "red", ("video", "media", "music", "tv", "movie", "stream", "game", "fun")),
    ("Social", "pink", ("social", "forum", "news", "community", "chat")),
    ("Mail", "cyan", ("mail", "inbox")),
    ("Shopping", "orange", ("shop", "store", "buy", "deal")),
)


def map_folder_to_coarse_category(folder_name: str) -> tuple[str, str] | None:
    lower = (folder_name or "").strip().lower()
    if not lower:
        return None
    for cat_name, color, keywords in COARSE_FOLDER_MAP:
        if any(kw in lower for kw in keywords):
            return cat_name, color
    return None


def classify_offline_host(profile: dict, coarse: bool = True) -> tuple[str, str] | None:
    """Return (category_name, color) for a single host using offline heuristics."""
    host = profile["host"]
    titles_blob = " ".join(profile.get("titles") or []).lower()
    host_labels = set(host.replace("-", ".").split("."))

    # 1. Exact/wildcard domain match against built-in semantic categories
    for cat in OFFLINE_CATEGORIES:
        for pat in cat["domains"]:
            if matches_pattern(host, pat):
                return cat["name"], cat["color"]

    # 2. User's own bookmark folder name (converged to macro-categories when coarse=True)
    folder = profile.get("top_folder") or ""
    if folder:
        if coarse:
            mapped = map_folder_to_coarse_category(folder)
            if mapped is not None:
                return mapped
        else:
            return folder, deterministic_color(folder.lower())

    # 3. Subdomain label + page title keyword heuristics
    best_cat = None
    best_score = 0
    for cat in OFFLINE_CATEGORIES:
        score = 0
        for kw in cat["host_keywords"]:
            if kw in host_labels:
                score += 2
        for kw in cat["title_keywords"]:
            if kw in titles_blob:
                score += 1
        if score > best_score:
            best_score = score
            best_cat = cat

    if best_cat is not None and best_score >= 2:
        return best_cat["name"], best_cat["color"]

    return None


def build_offline_rules(
    domain_profiles: dict[str, dict],
    coarse: bool = True,
    manual_votes: dict[str, dict] | None = None,
) -> tuple[list[dict], list[dict]]:
    """Return (auto_rules, unclassified_profiles) from the offline classifier."""
    buckets: dict[str, dict] = {}
    unclassified: list[dict] = []
    votes = manual_votes or {}

    # Seed rules from user manual grouping history first (highest signal!)
    for domain, info in sorted(votes.items(), key=lambda kv: -kv[1]["count"]):
        cat_name = info["group"]
        color = info["color"]
        key = cat_name.lower()
        entry = buckets.setdefault(
            key,
            {"name": cat_name, "color": color, "patterns": [], "source": "auto"},
        )
        if domain not in entry["patterns"]:
            entry["patterns"].append(domain)

    for profile in sorted(domain_profiles.values(), key=lambda p: p["score"], reverse=True):
        if profile["host"] in votes:
            continue
        result = classify_offline_host(profile, coarse=coarse)
        if result is not None:
            cat_name, color = result
            key = cat_name.lower()
            entry = buckets.setdefault(
                key,
                {"name": cat_name, "color": color, "patterns": [], "source": "auto"},
            )
            if profile["host"] not in entry["patterns"]:
                entry["patterns"].append(profile["host"])
        else:
            unclassified.append(profile)

    # Aggregate private/corporate multi-subdomain base domains (2+ distinct subdomains)
    by_base: dict[str, list[dict]] = collections.defaultdict(list)
    for prof in unclassified:
        base = prof["base_domain"]
        if base and base != "localhost" and not is_ip_address(base):
            by_base[base].append(prof)

    remaining_unclassified: list[dict] = []
    aggregated_bases: set[str] = set()
    for base, members in by_base.items():
        if len(members) >= 2:
            aggregated_bases.add(base)
            label = sanitize_group_name(base.split(".")[0].capitalize() or base)
            key = label.lower()
            entry = buckets.setdefault(
                key,
                {
                    "name": label,
                    "color": deterministic_color(base),
                    "patterns": [],
                    "source": "auto",
                },
            )
            wildcard = f"*.{base}"
            if wildcard not in entry["patterns"]:
                entry["patterns"].append(wildcard)

    for prof in unclassified:
        if prof["base_domain"] not in aggregated_bases:
            remaining_unclassified.append(prof)

    rules = [r for r in buckets.values() if r["patterns"]]
    rules.sort(key=lambda r: (-len(r["patterns"]), r["name"].lower()))
    return rules, remaining_unclassified


def build_ai_prompt(
    unclassified: list[dict],
    existing_names: list[str],
    manual_examples: list[dict] | None = None,
) -> str:
    compact_items = [
        {"domain": p["host"], "titles": p["titles"][:3]}
        for p in unclassified
    ]
    examples_block = ""
    if manual_examples:
        examples_block = (
            "Recent manual grouping examples from this user (follow their naming style):\n"
            f"{json.dumps(manual_examples[-15:], ensure_ascii=False)}\n\n"
        )
    return (
        "You are a browser tab classifier for Omarchrome. "
        "Group the following domains into concise semantic tab group categories "
        "(1-2 words, e.g. Work, Finance, Cloud, Learning, News, Dev, AI, Docs, Video, Social). "
        f"You may reuse existing category names where appropriate: {existing_names}. "
        f"Valid colors: {list(VALID_COLORS)}. "
        "Return ONLY valid JSON with schema: "
        '{"rules":[{"name":"Category","color":"blue","patterns":["example.com"]}]}. '
        "Include only domains from the input list.\n\n"
        f"{examples_block}"
        f"Input domains:\n{json.dumps(compact_items, ensure_ascii=False)}"
    )


def parse_ai_rules_response(raw_text: str) -> list[dict]:
    text = (raw_text or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    parsed = json.loads(text)
    entries = parsed.get("rules", []) if isinstance(parsed, dict) else parsed
    validated: list[dict] = []
    if not isinstance(entries, list):
        return validated
    for item in entries:
        if not isinstance(item, dict):
            continue
        name = sanitize_group_name(str(item.get("name") or ""))
        raw_color = str(item.get("color") or "grey").strip().lower()
        color = raw_color if raw_color in VALID_COLORS else deterministic_color(name.lower())
        raw_patterns = item.get("patterns")
        if not name or not isinstance(raw_patterns, list):
            continue
        patterns = [
            str(p).strip().lower()
            for p in raw_patterns
            if isinstance(p, str) and p.strip()
        ]
        if patterns:
            validated.append(
                {"name": name, "color": color, "patterns": patterns, "source": "auto-ai"}
            )
    return validated


def classify_with_ai(
    provider: str,
    unclassified: list[dict],
    existing_names: list[str],
    model: str | None = None,
    timeout_sec: float = 20.0,
    manual_examples: list[dict] | None = None,
) -> list[dict]:
    """Optional privacy-preserving AI clustering (domains + sample titles only)."""
    if not unclassified or provider == "none":
        return []

    prompt = build_ai_prompt(unclassified, existing_names, manual_examples=manual_examples)

    if provider == "ollama":
        base = (os.environ.get("OLLAMA_HOST") or "http://127.0.0.1:11434").rstrip("/")
        url = f"{base}/api/generate"
        payload = {
            "model": model or os.environ.get("OMARCHROME_AI_MODEL") or "llama3.2",
            "prompt": prompt,
            "format": "json",
            "stream": False,
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        return parse_ai_rules_response(body.get("response") or "")

    if provider == "gemini":
        api_key = os.environ.get("GEMINI_API_KEY") or ""
        if not api_key:
            raise RuntimeError("GEMINI_API_KEY environment variable is not set")
        chosen_model = model or os.environ.get("OMARCHROME_AI_MODEL") or "gemini-2.5-flash"
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{urllib.parse.quote(chosen_model)}:generateContent?key={urllib.parse.quote(api_key)}"
        )
        payload = {
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"responseMimeType": "application/json"},
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        text = (
            body.get("candidates", [{}])[0]
            .get("content", {})
            .get("parts", [{}])[0]
            .get("text", "")
        )
        return parse_ai_rules_response(text)

    if provider == "openai":
        api_key = os.environ.get("OPENAI_API_KEY") or ""
        if not api_key:
            raise RuntimeError("OPENAI_API_KEY environment variable is not set")
        base = (os.environ.get("OPENAI_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
        url = f"{base}/chat/completions"
        payload = {
            "model": model or os.environ.get("OMARCHROME_AI_MODEL") or "gpt-4o-mini",
            "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": prompt}],
        }
        req = urllib.request.Request(
            url,
            data=json.dumps(payload).encode("utf-8"),
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {api_key}",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        text = body.get("choices", [{}])[0].get("message", {}).get("content", "")
        return parse_ai_rules_response(text)

    raise ValueError(f"Unsupported AI provider: {provider}")


def load_existing_manual_rules(output_path: str) -> list[dict]:
    """Preserve user-written or locked rules so auto-sync never overwrites them."""
    if not os.path.isfile(output_path):
        return []
    try:
        with open(output_path, "r", encoding="utf-8") as fh:
            raw = json.load(fh)
        entries = raw.get("rules", []) if isinstance(raw, dict) else raw
        if not isinstance(entries, list):
            return []
        preserved = []
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            source = str(entry.get("source") or "").strip().lower()
            is_locked = bool(entry.get("locked"))
            if is_locked or source not in ("auto", "auto-ai"):
                preserved.append(entry)
        return preserved
    except (OSError, ValueError, TypeError):
        return []


def merge_rules(manual_rules: list[dict], generated_rules: list[dict]) -> list[dict]:
    """Merge manual/locked rules (highest priority) with generated auto rules."""
    merged: list[dict] = []
    by_name: dict[str, dict] = {}
    claimed_patterns: set[str] = set()

    for rule in manual_rules:
        copy_rule = dict(rule)
        patterns = [str(p).strip().lower() for p in (copy_rule.get("patterns") or []) if str(p).strip()]
        copy_rule["patterns"] = patterns
        claimed_patterns.update(patterns)
        merged.append(copy_rule)
        name_key = str(copy_rule.get("name") or "").strip().lower()
        if name_key and not copy_rule.get("locked"):
            by_name[name_key] = copy_rule

    for rule in generated_rules:
        name = sanitize_group_name(str(rule.get("name") or ""))
        if not name:
            continue
        new_patterns = [
            p for p in rule.get("patterns") or []
            if p and p not in claimed_patterns
        ]
        if not new_patterns:
            continue

        name_key = name.lower()
        if name_key in by_name:
            target = by_name[name_key]
            for pat in new_patterns:
                if pat not in target["patterns"]:
                    target["patterns"].append(pat)
                    claimed_patterns.add(pat)
        else:
            entry = {
                "name": name,
                "color": rule.get("color") if rule.get("color") in VALID_COLORS else deterministic_color(name_key),
                "patterns": new_patterns,
                "source": rule.get("source") or "auto",
            }
            merged.append(entry)
            by_name[name_key] = entry
            claimed_patterns.update(new_patterns)

    return merged


def write_rules_atomic(output_path: str, rules: list[dict]) -> None:
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    payload = {
        "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "rules": rules,
    }
    tmp_fd, tmp_path = tempfile.mkstemp(
        prefix=".tab-groups.",
        suffix=".tmp",
        dir=os.path.dirname(output_path),
    )
    try:
        with os.fdopen(tmp_fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, indent=2, ensure_ascii=False)
            fh.write("\n")
        os.replace(tmp_path, output_path)
    except Exception:
        if os.path.exists(tmp_path):
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        raise


def run_classifier(args: argparse.Namespace) -> int:
    profile_dirs = discover_browser_profiles(args.profile_dir)
    if not profile_dirs:
        print("No Chrome/Chromium/Brave/Edge profile directories found.", file=sys.stderr)
        return 1

    bookmarks = collect_bookmarks(profile_dirs)
    history = collect_history(profile_dirs, days_lookback=args.days)
    manual_votes, manual_examples = collect_manual_group_events()
    domain_profiles = merge_domain_profiles(bookmarks, history, min_visits=args.min_visits)

    offline_rules, unclassified = build_offline_rules(
        domain_profiles,
        coarse=not getattr(args, "preserve_folders", False),
        manual_votes=manual_votes,
    )
    ai_rules: list[dict] = []
    ai_note = "disabled"

    if args.ai != "none" and unclassified:
        candidates = unclassified[: args.max_ai_domains]
        existing_names = [r["name"] for r in offline_rules]
        try:
            ai_rules = classify_with_ai(
                provider=args.ai,
                unclassified=candidates,
                existing_names=existing_names,
                model=args.model,
                manual_examples=manual_examples,
            )
            ai_note = f"{args.ai} (+{len(ai_rules)} rule(s))"
        except Exception as exc:
            print(
                f"Warning: AI enhancement ({args.ai}) failed ({exc}); falling back to offline rules.",
                file=sys.stderr,
            )
            ai_note = f"{args.ai} (fallback to offline)"

    manual_rules = load_existing_manual_rules(args.output)
    final_rules = merge_rules(manual_rules, offline_rules + ai_rules)

    if args.json:
        print(
            json.dumps(
                {
                    "profiles": profile_dirs,
                    "domainsAnalyzed": len(domain_profiles),
                    "unclassifiedRemaining": len(unclassified),
                    "ai": ai_note,
                    "output": args.output,
                    "dryRun": args.dry_run,
                    "rules": final_rules,
                },
                indent=2,
                ensure_ascii=False,
            )
        )
    else:
        print(
            f"Analyzed {len(domain_profiles)} domain(s) from {len(profile_dirs)} profile(s) "
            f"(AI: {ai_note}; unclassified: {len(unclassified)})."
        )
        for rule in final_rules:
            tag = "locked" if rule.get("locked") else (rule.get("source") or "manual")
            preview = ", ".join(rule["patterns"][:6])
            more = f" (+{len(rule['patterns']) - 6} more)" if len(rule["patterns"]) > 6 else ""
            print(f"  - [{rule.get('color', 'grey'):6s}] {rule['name']} ({tag}, {len(rule['patterns'])}): {preview}{more}")

    if args.dry_run:
        if not args.json:
            print(f"Dry run complete; no changes written to {args.output}.")
        return 0

    write_rules_atomic(args.output, final_rules)
    if not args.json:
        print(f"Updated {args.output} ({len(final_rules)} rule(s)). Hot-reloads automatically in Chrome.")
    return 0


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Analyze Chrome bookmarks & history to dynamically update Omarchrome tab-groups.json"
    )
    parser.add_argument(
        "--profile-dir",
        default=None,
        help="Explicit browser profile directory (default: auto-detect Chrome/Chromium/Brave/Edge)",
    )
    parser.add_argument(
        "--output",
        default=get_default_output_path(),
        help="Destination tab-groups.json path (default: ~/.config/hypr/omarchrome/tab-groups.json)",
    )
    parser.add_argument(
        "--days",
        type=int,
        default=90,
        help="Number of days of browsing history to analyze (default: 90)",
    )
    parser.add_argument(
        "--min-visits",
        type=int,
        default=3,
        help="Minimum visits for history-only domains (default: 3)",
    )
    parser.add_argument(
        "--ai",
        choices=("none", "ollama", "gemini", "openai"),
        default="none",
        help="Optional AI provider to cluster unclassified domains (default: none / offline)",
    )
    parser.add_argument(
        "--model",
        default=None,
        help="Optional AI model override (e.g. llama3.2, gemini-2.5-flash, gpt-4o-mini)",
    )
    parser.add_argument(
        "--max-ai-domains",
        type=int,
        default=50,
        help="Maximum unclassified domains to send to AI (default: 50)",
    )
    parser.add_argument(
        "--preserve-folders",
        action="store_true",
        help="Keep granular bookmark folder names instead of converging into core macro-categories",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Preview generated rules without writing tab-groups.json",
    )
    parser.add_argument(
        "--json",
        action="store_true",
        help="Print machine-readable JSON output",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    return run_classifier(parse_args(argv))


if __name__ == "__main__":
    sys.exit(main())
