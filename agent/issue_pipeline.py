"""
issue_pipeline.py — Unified GitHub issue triage & multi-file implementation pipeline.

Placed directly in `agent/` (not in a subdirectory) so `uv run adk web` only sees
`community_assistant` as a selectable ADK agent package.

Supports two modes through one zero-trust entry point (`handle_issue_action`):
  - `triage`: delegates to `loupe_triage_mcp.triage_loupe_issue` (3-bucket classifier:
    `bug` | `feature` | `wontfix`).
  - `implement`: fetches issue + comments + optional screenshots, plans and generates
    multi-file changes with `gemini-3.8-flash`, enforces forbidden-path & Tier-3 risk
    guardrails, commits atomically via GitHub Git Data API, and opens/updates a Draft PR.
"""
from __future__ import annotations

import base64
import logging
import os
import re
from fnmatch import fnmatch
from pathlib import Path
from typing import Any
from urllib.parse import quote

import httpx

import loupe_triage_mcp
import pr_certainty

logger = logging.getLogger("issue_pipeline")

MODEL = "gemini-3.8-flash"
DEFAULT_REPO = os.environ.get("GITHUB_REPO", "AhsanAyaz/code-with-ahsan")
IMPLEMENT_COMMENT_MARKER = "<!-- cwa-issue-implementer -->"
ALLOWED_ASSOCS = frozenset({"OWNER", "MEMBER", "COLLABORATOR"})

MAX_COMMENTS = 15
MAX_FILES_TO_READ = 10
MAX_IMPORT_FOLLOW_FILES = 4
MAX_FILE_CHARS = 25_000
MAX_FILES_TO_CHANGE = 6
MAX_TREE_PATHS_IN_PROMPT = 1200

_REPO_ROOT = Path(__file__).resolve().parent.parent

_ALLOWED_TREE_EXTENSIONS = frozenset({
    ".ts", ".tsx", ".js", ".jsx", ".mjs", ".css", ".json", ".md",
})

_CODE_SEARCH_EXTENSIONS = frozenset({
    ".ts", ".tsx", ".js", ".jsx", ".mjs",
})

_NEXTJS_AUTO_ENTRY_NAMES = frozenset({
    "page.tsx", "page.ts", "page.jsx", "page.js",
    "route.ts", "route.js",
    "layout.tsx", "layout.ts", "layout.jsx", "layout.js",
    "loading.tsx", "loading.ts",
    "error.tsx", "error.ts",
    "not-found.tsx", "not-found.ts",
    "global-error.tsx", "global-error.ts",
    "template.tsx", "template.ts",
    "default.tsx", "default.ts",
    "sitemap.ts", "robots.ts", "manifest.ts",
    "opengraph-image.tsx", "twitter-image.tsx", "icon.tsx",
})

_SEARCH_STOPWORDS = frozenset({
    "the", "and", "for", "that", "this", "with", "from", "have", "been",
    "should", "would", "could", "there", "their", "about", "into", "instead",
    "just", "under", "over", "then", "than", "when", "where", "what", "which",
    "make", "good", "also", "need", "needs", "want", "please", "update",
    "change", "fix", "add", "issue", "bug", "feature", "text", "call", "called",
    "option", "first", "well", "more", "some", "very", "only", "still", "like",
    "auto", "pushed", "loupe", "severity", "major", "minor", "comment", "screenshot",
    "image", "view", "https", "http", "www", "com", "app", "ink",
})

_CORE_NAV_AND_HOME_FILES = (
    "src/components/LayoutWrapper.tsx",
    "src/data/headerNavLinks.js",
    "src/components/SideNav.tsx",
    "src/components/Footer.tsx",
    "src/components/HomeFAQ.tsx",
    "src/data/socialReach.ts",
    "src/app/page.tsx",
)

FORBIDDEN_PATH_PATTERNS: tuple[str, ...] = (
    ".env",
    ".env.*",
    "**/.env",
    "**/.env.*",
    ".github/*",
    ".github/**",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "uv.lock",
    "agent/pyproject.toml",
    "firestore.rules",
    "storage.rules",
)


def _normalize_path(rel_path: str) -> str:
    return str(rel_path or "").strip().replace("\\", "/")


def is_forbidden_path(rel_path: str) -> bool:
    """Return True if path is empty, absolute, traverses parent dirs, or matches a forbidden pattern."""
    cleaned = _normalize_path(rel_path)
    if not cleaned or cleaned.startswith("/"):
        return True
    parts = [p for p in cleaned.split("/") if p]
    if not parts or any(p == ".." for p in parts):
        return True
    normalized = "/".join(parts)
    return any(fnmatch(normalized, pat) for pat in FORBIDDEN_PATH_PATTERNS)


def is_sensitive_path(rel_path: str) -> bool:
    """Return True if path matches pr_certainty Tier-3 critical patterns."""
    cleaned = _normalize_path(rel_path).lstrip("/")
    return any(fnmatch(cleaned, pat) for pat in pr_certainty._TIER_3_PATTERNS)


def verify_issue_action_trigger(
    client: httpx.Client,
    repo: str,
    issue_number: int,
    mode: str,
    trigger: str,
    comment_id: int | None = None,
    instructions: str = "",
    whitelist_users: set[str] | None = None,
) -> dict[str, Any]:
    """Pull-verify trigger authenticity directly from GitHub API."""
    headers = loupe_triage_mcp._github_headers()
    whitelist = {u.strip().lower().lstrip("@") for u in (whitelist_users or set()) if u and u.strip()}
    norm_trigger = (trigger or "manual").strip().lower()
    norm_mode = (mode or "triage").strip().lower()

    if norm_trigger == "manual":
        return {
            "status": "ok",
            "http_status": 200,
            "actor": "manual",
            "extra_instructions": (instructions or "").strip(),
        }

    if norm_trigger == "label":
        issue_resp = client.get(
            f"https://api.github.com/repos/{repo}/issues/{issue_number}",
            headers=headers,
        )
        issue_resp.raise_for_status()
        issue_data = issue_resp.json()
        if issue_data.get("pull_request"):
            return {
                "status": "error",
                "http_status": 400,
                "error": f"#{issue_number} is a pull request, not an issue.",
            }
        expected_label = "ai-implement" if norm_mode == "implement" else "ai-triage"
        labels = {
            str(lbl.get("name", "") if isinstance(lbl, dict) else lbl).strip().lower()
            for lbl in (issue_data.get("labels") or [])
        }
        if expected_label not in labels:
            return {
                "status": "forbidden",
                "http_status": 403,
                "error": f"Label '{expected_label}' is not present on issue #{issue_number}.",
            }
        return {
            "status": "ok",
            "http_status": 200,
            "actor": "label",
            "extra_instructions": (instructions or "").strip(),
        }

    if norm_trigger == "comment":
        if not comment_id:
            return {
                "status": "error",
                "http_status": 400,
                "error": "Missing 'comment_id' for comment trigger.",
            }
        cmt_resp = client.get(
            f"https://api.github.com/repos/{repo}/issues/comments/{comment_id}",
            headers=headers,
        )
        cmt_resp.raise_for_status()
        cmt = cmt_resp.json()

        issue_url = str(cmt.get("issue_url") or "")
        if not issue_url.rstrip("/").endswith(f"/issues/{issue_number}"):
            return {
                "status": "forbidden",
                "http_status": 403,
                "error": "Comment does not belong to target issue.",
            }

        assoc = str(cmt.get("author_association") or "NONE").upper()
        actor = str((cmt.get("user") or {}).get("login") or "unknown")
        if assoc not in ALLOWED_ASSOCS and actor.lower() not in whitelist:
            return {
                "status": "forbidden",
                "http_status": 403,
                "error": f"User @{actor} ({assoc}) is not authorized to run /{norm_mode}.",
            }

        body = str(cmt.get("body") or "").strip()
        parts = body.split(None, 1)
        first_token = parts[0].lower() if parts else ""
        expected_cmd = "/implement" if norm_mode == "implement" else "/triage"
        if first_token != expected_cmd:
            return {
                "status": "ignored",
                "http_status": 200,
                "reason": f"Comment does not start with {expected_cmd}.",
            }

        trailing = parts[1].strip() if len(parts) > 1 else ""
        extra = trailing or (instructions or "").strip()

        # Idempotency check via bot `rocket` reaction
        bot_login = loupe_triage_mcp._get_authenticated_login(client)
        try:
            rx_resp = client.get(
                f"https://api.github.com/repos/{repo}/issues/comments/{comment_id}/reactions?per_page=30",
                headers=headers,
            )
            if rx_resp.status_code == 200 and isinstance(rx_resp.json(), list):
                for rx in rx_resp.json():
                    rx_user = str((rx.get("user") or {}).get("login") or "")
                    if bot_login and rx_user.lower() == bot_login.lower() and rx.get("content") == "rocket":
                        return {
                            "status": "skipped",
                            "http_status": 200,
                            "reason": "Command comment already processed.",
                            "command": expected_cmd,
                        }
        except Exception:
            pass

        # Acknowledge comment with rocket reaction (best-effort)
        try:
            client.post(
                f"https://api.github.com/repos/{repo}/issues/comments/{comment_id}/reactions",
                headers=headers,
                json={"content": "rocket"},
            )
        except Exception:
            pass

        return {
            "status": "ok",
            "http_status": 200,
            "actor": actor,
            "extra_instructions": extra,
        }

    return {
        "status": "error",
        "http_status": 400,
        "error": f"Unsupported trigger '{trigger}'.",
    }


def fetch_issue_with_comments(
    client: httpx.Client,
    repo: str,
    issue_number: int,
) -> dict[str, Any]:
    """Fetch issue details + recent human comments, extract screenshots/route, and redact PII."""
    headers = loupe_triage_mcp._github_headers()
    issue_resp = client.get(
        f"https://api.github.com/repos/{repo}/issues/{issue_number}",
        headers=headers,
    )
    issue_resp.raise_for_status()
    data = issue_resp.json()

    if data.get("pull_request"):
        return {
            "status": "error",
            "http_status": 400,
            "error": f"#{issue_number} is a pull request, not an issue.",
        }

    raw_title = str(data.get("title") or "")
    raw_body = str(data.get("body") or "")
    screenshot_urls = loupe_triage_mcp._extract_screenshot_urls(raw_body)
    page_url, route_hint = loupe_triage_mcp._extract_page_url_and_route(raw_body)

    clean_title, title_pii = loupe_triage_mcp.redact_pii(raw_title)
    clean_body, body_pii = loupe_triage_mcp.redact_pii(raw_body)
    all_pii = list(dict.fromkeys(title_pii + body_pii))

    labels = [
        lbl.get("name", "") if isinstance(lbl, dict) else str(lbl)
        for lbl in (data.get("labels") or [])
    ]

    comments: list[dict[str, str]] = []
    try:
        cmt_resp = client.get(
            f"https://api.github.com/repos/{repo}/issues/{issue_number}/comments?per_page={MAX_COMMENTS}",
            headers=headers,
        )
        if cmt_resp.status_code == 200 and isinstance(cmt_resp.json(), list):
            for cmt in cmt_resp.json():
                if not isinstance(cmt, dict):
                    continue
                c_body = str(cmt.get("body") or "")
                if IMPLEMENT_COMMENT_MARKER in c_body or "Automated Loupe Bug Triage" in c_body:
                    continue
                clean_c_body, c_pii = loupe_triage_mcp.redact_pii(c_body)
                all_pii = list(dict.fromkeys(all_pii + c_pii))
                author = str((cmt.get("user") or {}).get("login") or "user")
                comments.append({"author": author, "body": clean_c_body[:2000]})
    except Exception as exc:
        logger.warning("Failed to fetch comments for issue #%s: %s", issue_number, exc)

    return {
        "status": "success",
        "http_status": 200,
        "issue_number": issue_number,
        "repo": repo,
        "title": clean_title,
        "body": clean_body,
        "html_url": data.get("html_url", f"https://github.com/{repo}/issues/{issue_number}"),
        "labels": labels,
        "screenshot_urls": screenshot_urls,
        "page_url": page_url,
        "route_hint": route_hint,
        "comments": comments,
        "pii_types": all_pii,
    }


def _list_repo_paths(client: httpx.Client, repo: str) -> list[str]:
    headers = loupe_triage_mcp._github_headers()
    tree_resp = client.get(
        f"https://api.github.com/repos/{repo}/git/trees/main?recursive=1",
        headers=headers,
    )
    tree_resp.raise_for_status()
    tree = tree_resp.json().get("tree", [])
    paths: list[str] = []
    for entry in tree:
        if entry.get("type") != "blob":
            continue
        p = str(entry.get("path") or "")
        if not p or is_forbidden_path(p):
            continue
        if p == "firestore.indexes.json" or p.startswith(("src/", "docs/")):
            if Path(p).suffix in _ALLOWED_TREE_EXTENSIONS:
                paths.append(p)
    return paths


def _prioritize_repo_paths(
    paths: list[str],
    limit: int = MAX_TREE_PATHS_IN_PROMPT,
) -> list[str]:
    """Order repo paths so shared UI/data/lib modules are never crowded out by deep subtrees or docs."""
    def _rank(p: str) -> tuple[int, str]:
        if p == "firestore.indexes.json":
            return (0, p)
        if p.startswith(("src/components/", "src/data/", "src/constants/")):
            return (1, p)
        if p.startswith(("src/lib/", "src/services/", "src/hooks/", "src/utils/", "src/types/", "src/contexts/")):
            return (2, p)
        if p.startswith("src/app/"):
            # Prioritize top-level app files and non-historical routes ahead of archived event years
            if re.search(r"/202\d/", p):
                return (5, p)
            if p.count("/") <= 3:
                return (3, p)
            return (4, p)
        if p.startswith("src/"):
            return (6, p)
        return (7, p)

    ordered = sorted(dict.fromkeys(paths), key=_rank)
    return ordered[:limit]


def _extract_search_queries(
    issue_ctx: dict[str, Any],
    vision: dict[str, Any] | None = None,
    extra_instructions: str = "",
) -> tuple[list[str], list[str]]:
    """Extract exact quoted UI strings/phrases and search keywords from issue + vision context."""
    vision = vision or {}
    # Strip URLs before pulling quoted/numeric strings so signed tokens aren't treated as UI copy
    raw_texts = [
        str(issue_ctx.get("title") or ""),
        str(issue_ctx.get("body") or ""),
        str(extra_instructions or ""),
        str(vision.get("visual_summary") or ""),
        *[str(c.get("body") or "") for c in (issue_ctx.get("comments") or [])],
    ]
    cleaned_texts = [re.sub(r"https?://\S+", " ", t) for t in raw_texts]
    combined = "\n".join(cleaned_texts)

    phrases: list[str] = []
    seen_phrases: set[str] = set()

    def _add_phrase(candidate: str) -> None:
        val = candidate.strip().strip(".,;:!?")
        low = val.lower()
        if len(val) < 3 or len(val) > 80:
            return
        if low in seen_phrases or low in _SEARCH_STOPWORDS:
            return
        seen_phrases.add(low)
        phrases.append(val)

    # 1. Exact quoted strings ("Start Learning", '4,300+', `HomeFAQ`)
    for pattern in (r'"([^"\n]{3,80})"', r"'([^'\n]{3,80})'", r"`([^`\n]{3,80})`"):
        for match in re.findall(pattern, combined):
            _add_phrase(match)

    # 2. Numeric callouts with + or comma (e.g. 4,300+, 5900+)
    for match in re.findall(r"\b\d[\d,]{2,}\+?", combined):
        _add_phrase(match)

    # 3. Vision-detected UI elements
    for elem in (vision.get("ui_elements") or []):
        _add_phrase(str(elem))

    keywords: list[str] = []
    seen_kw: set[str] = set()

    def _add_kw(token: str) -> None:
        tok = token.strip().lower()
        if len(tok) < 3 or tok in _SEARCH_STOPWORDS or tok in seen_kw:
            return
        seen_kw.add(tok)
        keywords.append(tok)

    for kw in (vision.get("search_keywords") or []):
        _add_kw(str(kw))

    route_hint = str(issue_ctx.get("route_hint") or vision.get("suspected_route") or "")
    for seg in re.split(r"[/\s_-]+", route_hint):
        _add_kw(seg)

    for tok in re.findall(r"[A-Za-z][A-Za-z0-9_-]{2,}", combined):
        _add_kw(tok)

    return phrases[:10], keywords[:15]


def _score_file_content(
    rel_path: str,
    content: str,
    phrases: list[str],
    keywords: list[str],
    route_segments: list[str],
) -> tuple[int, list[str]]:
    """Score a source file by exact UI phrase hits, keyword hits, and path relevance."""
    score = 0
    path_lower = rel_path.lower()
    content_lower = content.lower()
    matched_lines: list[str] = []

    for seg in route_segments:
        if seg and seg in path_lower:
            score += 6

    matched_phrases: list[str] = []
    for phrase in phrases:
        p_low = phrase.lower()
        if p_low in content_lower:
            score += 20
            matched_phrases.append(p_low)
        elif p_low in path_lower:
            score += 12
            matched_phrases.append(p_low)

    for kw in keywords:
        if kw in path_lower:
            score += 6
        occ = content_lower.count(kw)
        if occ > 0:
            score += min(occ * 2, 8)

    if score > 0 and (
        path_lower.startswith("src/components/")
        or path_lower.startswith("src/data/")
        or path_lower.startswith("src/app/")
    ):
        score += 2

    if matched_phrases:
        for idx, line in enumerate(content.splitlines(), start=1):
            line_low = line.lower()
            if any(p in line_low for p in matched_phrases):
                trimmed = line.strip()[:160]
                matched_lines.append(f"L{idx}: {trimmed}")
                if len(matched_lines) >= 3:
                    break

    return score, matched_lines


def _search_codebase_matches(
    client: httpx.Client,
    repo: str,
    repo_paths: list[str],
    phrases: list[str],
    keywords: list[str],
    route_hint: str = "",
    local_src_dir: Path | None = None,
    max_matches: int = 8,
) -> list[dict[str, Any]]:
    """Find source files containing the exact UI copy/identifiers mentioned in the issue.

    Uses local `src/` when available (intersected with `repo_paths`), and falls back to
    GitHub Code Search REST API + core UI/path-scored content fetches in Cloud Run.
    """
    valid_set = set(repo_paths)
    route_segments = [
        seg.lower()
        for seg in re.split(r"[/\s_-]+", route_hint or "")
        if len(seg) >= 2
    ]

    def _is_searchable(rel_path: str) -> bool:
        if rel_path not in valid_set:
            return False
        if not rel_path.startswith("src/"):
            return False
        if "__tests__" in rel_path or ".test." in rel_path or ".spec." in rel_path:
            return False
        return Path(rel_path).suffix in _CODE_SEARCH_EXTENSIONS

    src_dir = local_src_dir if local_src_dir is not None else (_REPO_ROOT / "src")
    if src_dir.exists() and src_dir.is_dir():
        repo_root = src_dir.parent
        scored: list[dict[str, Any]] = []
        for rel_path in repo_paths:
            if not _is_searchable(rel_path):
                continue
            full_path = repo_root / rel_path
            if not full_path.is_file():
                continue
            try:
                content = full_path.read_text(encoding="utf-8", errors="ignore")
            except Exception:
                continue
            score, lines = _score_file_content(rel_path, content, phrases, keywords, route_segments)
            if score > 0:
                scored.append({"path": rel_path, "score": score, "matched_lines": lines})
        scored.sort(key=lambda item: (-item["score"], item["path"]))
        return scored[:max_matches]

    # Cloud Run / GitHub REST API fallback
    headers = loupe_triage_mcp._github_headers()
    candidate_paths: list[str] = []

    def _add_candidate(p: str) -> None:
        if _is_searchable(p) and p not in candidate_paths:
            candidate_paths.append(p)

    # 1. GitHub Code Search API for top exact quoted UI phrases
    for phrase in phrases[:4]:
        if len(phrase) < 3:
            continue
        safe_phrase = phrase.replace('"', " ").strip()
        if not safe_phrase:
            continue
        q = quote(f'"{safe_phrase}" repo:{repo} path:src', safe="")
        try:
            search_resp = client.get(
                f"https://api.github.com/search/code?q={q}&per_page=5",
                headers=headers,
            )
            if search_resp.status_code == 200:
                for item in (search_resp.json().get("items") or []):
                    _add_candidate(str(item.get("path") or ""))
        except Exception as exc:
            logger.debug("GitHub code search skipped for %r: %s", phrase, exc)

    # 2. Core UI/navigation/home files + path-scored candidates
    for core_path in _CORE_NAV_AND_HOME_FILES:
        _add_candidate(core_path)

    path_scored: list[tuple[int, str]] = []
    for rel_path in repo_paths:
        if not _is_searchable(rel_path):
            continue
        p_score, _ = _score_file_content(rel_path, "", phrases, keywords, route_segments)
        if p_score > 0:
            path_scored.append((p_score, rel_path))
    path_scored.sort(key=lambda item: (-item[0], item[1]))
    for _, rel_path in path_scored[:10]:
        _add_candidate(rel_path)

    # 3. Fetch content for top candidates and rank by actual content match
    scored_remote: list[dict[str, Any]] = []
    for rel_path in candidate_paths[:14]:
        try:
            resp = client.get(
                f"https://api.github.com/repos/{repo}/contents/{rel_path}?ref=main",
                headers=headers,
            )
            if resp.status_code != 200:
                continue
            encoded = resp.json().get("content", "")
            decoded = base64.b64decode(encoded).decode("utf-8", errors="replace")
            score, lines = _score_file_content(rel_path, decoded, phrases, keywords, route_segments)
            if score > 0:
                scored_remote.append({"path": rel_path, "score": score, "matched_lines": lines})
        except Exception:
            continue

    scored_remote.sort(key=lambda item: (-item["score"], item["path"]))
    return scored_remote[:max_matches]


def _resolve_local_imports(
    source_path: str,
    content: str,
    valid_path_set: set[str],
) -> list[str]:
    """Extract 1-hop local `@/` and relative imports from TS/JS source that exist in the repo."""
    if not content or not valid_path_set:
        return []
    import_specs = re.findall(
        r"""(?:import|export)\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]""",
        content,
    )
    resolved: list[str] = []
    parent_dir = Path(source_path).parent

    for spec in import_specs:
        base_candidate: str | None = None
        if spec.startswith("@/"):
            base_candidate = f"src/{spec[2:]}"
        elif spec.startswith("./") or spec.startswith("../"):
            try:
                norm = os.path.normpath((parent_dir / spec).as_posix()).replace("\\", "/")
                base_candidate = norm
            except Exception:
                base_candidate = None
        if not base_candidate:
            continue

        candidates = [
            base_candidate,
            f"{base_candidate}.ts",
            f"{base_candidate}.tsx",
            f"{base_candidate}.js",
            f"{base_candidate}.jsx",
            f"{base_candidate}/index.ts",
            f"{base_candidate}/index.tsx",
            f"{base_candidate}/index.js",
        ]
        for cand in candidates:
            if cand in valid_path_set and cand != source_path and cand not in resolved:
                resolved.append(cand)
                break

    return resolved


def _is_test_path(path: str) -> bool:
    low = path.lower()
    return "__tests__" in low or ".test." in low or ".spec." in low


def _is_doc_path(path: str) -> bool:
    return Path(path).suffix.lower() in {".md", ".mdx"}


def _is_nextjs_auto_entry(path: str) -> bool:
    norm = _normalize_path(path).lstrip("/")
    if norm in {"src/middleware.ts", "src/middleware.js", "src/proxy.ts", "src/proxy.js"}:
        return True
    if norm.startswith("src/app/") and Path(norm).name in _NEXTJS_AUTO_ENTRY_NAMES:
        return True
    return False


def _is_module_imported_by_other_changes(
    created_path: str,
    all_changes: list[dict[str, str]],
) -> bool:
    """Return True if any other non-test file in `all_changes` imports/references `created_path`."""
    norm = _normalize_path(created_path).lstrip("/")
    no_ext = re.sub(r"\.(tsx?|jsx?|mjs|css)$", "", norm)
    alias_spec = f"@/{no_ext[4:]}" if no_ext.startswith("src/") else no_ext
    stem = Path(no_ext).name
    if stem == "index":
        stem = Path(no_ext).parent.name
    parent_and_stem = f"{Path(no_ext).parent.name}/{stem}" if Path(no_ext).parent.name else stem

    import_line_re = re.compile(
        r"""(?:import|export|require)\b[^\n;]*['"]([^'"]+)['"]"""
    )

    for other in all_changes:
        other_path = _normalize_path(other.get("path", "")).lstrip("/")
        if other_path == norm or _is_test_path(other_path):
            continue
        other_content = str(other.get("content") or "")
        for spec in import_line_re.findall(other_content):
            clean_spec = re.sub(r"\.(tsx?|jsx?|mjs|css)$", "", spec.strip())
            if (
                clean_spec == alias_spec
                or clean_spec == no_ext
                or clean_spec.endswith(f"/{parent_and_stem}")
                or clean_spec.endswith(f"/{stem}")
                or clean_spec == f"./{stem}"
            ):
                return True
    return False


def validate_generated_changes(
    changes: list[dict[str, str]],
    original_files: dict[str, str],
    existing_paths: set[str] | None = None,
) -> dict[str, Any]:
    """Deterministically reject hallucinated modifications and unwired/dead newly created files."""
    accepted: list[dict[str, str]] = []
    rejected: list[dict[str, str]] = []

    for ch in changes:
        path = _normalize_path(ch.get("path", ""))
        action = str(ch.get("action") or "modify").strip().lower()

        if existing_paths is not None:
            exists_in_repo = path in existing_paths
            if action == "modify" and not exists_in_repo:
                rejected.append({
                    "path": path,
                    "reason": f"Cannot modify non-existent file `{path}`; modify a real existing file in the repository instead.",
                })
                continue
            if action == "modify" and exists_in_repo and path not in original_files:
                rejected.append({
                    "path": path,
                    "reason": f"Cannot overwrite existing file `{path}` without having read its current content first.",
                })
                continue
            if action == "create" and exists_in_repo:
                if path in original_files:
                    ch = {**ch, "action": "modify"}
                else:
                    rejected.append({
                        "path": path,
                        "reason": f"File `{path}` already exists in the repository and was not read before overwriting.",
                    })
                    continue

        accepted.append(ch)

    # Second pass: detect newly created non-test/non-doc/non-route modules that nothing imports (dead code)
    final_changes: list[dict[str, str]] = []
    for ch in accepted:
        path = ch["path"]
        action = ch["action"]
        if (
            action == "create"
            and not _is_test_path(path)
            and not _is_doc_path(path)
            and not _is_nextjs_auto_entry(path)
            and not _is_module_imported_by_other_changes(path, accepted)
        ):
            rejected.append({
                "path": path,
                "reason": (
                    f"Newly created module `{path}` is not imported by any non-test file in this PR "
                    "(unwired dead code). Edit the real existing component/data file or wire the import."
                ),
            })
            continue
        final_changes.append(ch)

    # Third pass: fail closed if only test files remain after removing rejected/dead code
    has_non_test = any(not _is_test_path(ch["path"]) for ch in final_changes)
    if final_changes and not has_non_test and rejected:
        for ch in final_changes:
            rejected.append({
                "path": ch["path"],
                "reason": "Dropped test-only file because all production code changes were rejected.",
            })
        final_changes = []

    return {
        "changes": final_changes,
        "rejected": rejected,
    }


def plan_implementation(
    client: httpx.Client,
    repo: str,
    issue_ctx: dict[str, Any],
    extra_instructions: str = "",
) -> dict[str, Any]:
    """Inspect repo tree + content search matches + issue context and ask gemini-3.8-flash for a plan."""
    repo_paths = _list_repo_paths(client, repo)
    prioritized_paths = _prioritize_repo_paths(repo_paths, limit=MAX_TREE_PATHS_IN_PROMPT)
    valid_path_set = set(repo_paths)

    vision: dict[str, Any] = {}
    visual_note = ""
    screenshot_urls = issue_ctx.get("screenshot_urls") or []
    if screenshot_urls:
        try:
            vision = loupe_triage_mcp.analyze_loupe_screenshot(
                screenshot_url=screenshot_urls[0],
                issue_title=issue_ctx.get("title", ""),
                issue_body=issue_ctx.get("body", ""),
            )
            ui_elems = ", ".join(str(e) for e in (vision.get("ui_elements") or [])[:8])
            vis_kw = ", ".join(str(k) for k in (vision.get("search_keywords") or [])[:8])
            visual_note = (
                f"\nScreenshot Visual Summary: {vision.get('visual_summary', '')}\n"
                f"Screenshot UI Elements: {ui_elems or 'none'}\n"
                f"Screenshot Search Keywords: {vis_kw or 'none'}\n"
                f"Screenshot Suspected Route: {vision.get('suspected_route') or 'none'}\n"
            )
        except Exception as exc:
            logger.warning("Vision context failed during implement planning: %s", exc)

    phrases, keywords = _extract_search_queries(issue_ctx, vision, extra_instructions)
    search_matches = _search_codebase_matches(
        client=client,
        repo=repo,
        repo_paths=repo_paths,
        phrases=phrases,
        keywords=keywords,
        route_hint=str(issue_ctx.get("route_hint") or vision.get("suspected_route") or ""),
    )

    matches_block = "\n".join(
        f"- `{m['path']}` (score={m['score']})"
        + (f" — {'; '.join(m['matched_lines'])}" if m.get("matched_lines") else "")
        for m in search_matches
    ) or "_None_"

    clean_instructions, inst_pii = loupe_triage_mcp.redact_pii(extra_instructions or "")
    comments_block = "\n".join(
        f"- @{c['author']}: {c['body']}" for c in (issue_ctx.get("comments") or [])
    ) or "_None_"

    prompt = (
        "You are a senior Next.js App Router + TypeScript + Firebase engineer planning an implementation "
        f"for GitHub issue #{issue_ctx['issue_number']} in `{repo}`.\n\n"
        f"Title: {issue_ctx['title']}\n"
        f"Labels: {', '.join(issue_ctx.get('labels') or []) or 'none'}\n"
        f"Route Hint: {issue_ctx.get('route_hint') or vision.get('suspected_route') or 'none'}\n"
        f"Body:\n{issue_ctx['body']}\n"
        f"{visual_note}\n"
        f"Recent Comments:\n{comments_block}\n\n"
        f"Collaborator Extra Instructions:\n{clean_instructions or '_None_'}\n\n"
        f"Codebase Content Search Matches (files in `src/` matching UI copy/keywords from this issue):\n"
        f"{matches_block}\n\n"
        f"Repository Files ({len(prioritized_paths)} of {len(repo_paths)} files, prioritized for UI/data/lib first):\n"
        + "\n".join(prioritized_paths)
        + "\n\nPlanning Rules:\n"
        "- ALWAYS prioritize inspecting files in `Codebase Content Search Matches` when they match the UI text, component, or data mentioned in the issue.\n"
        "- For UI, navigation, copy, or component issues, identify the ACTUAL rendered React component and data file used by the UI — never plan to create an unused parallel file.\n"
        "- Return ONLY exact repo-relative paths from the Repository Files list in `files_to_read`.\n\n"
        "Return a JSON object with:\n"
        "- \"can_implement\" (bool): true if the issue has enough clarity to implement cleanly in code (<= 6 files); "
        "false if requirements are too ambiguous, require external secrets/infra setup, or are out of scope.\n"
        "- \"issue_type\" (string): strictly \"bug\" or \"feature\".\n"
        "- \"reason\" (string): concise explanation (especially if can_implement is false).\n"
        "- \"summary\" (string): 1-2 sentence summary of what will be built or fixed.\n"
        "- \"implementation_plan\" (list[str]): 2 to 6 concrete implementation steps.\n"
        f"- \"files_to_read\" (list[str]): up to {MAX_FILES_TO_READ} exact repo-relative paths from the list above to read before editing.\n"
    )

    parsed = loupe_triage_mcp._call_gemini_json(contents=prompt, model=MODEL)
    raw_type = str(parsed.get("issue_type") or "feature").strip().lower()
    issue_type = raw_type if raw_type in {"bug", "feature"} else "feature"

    raw_files = [str(p).strip() for p in (parsed.get("files_to_read") or []) if str(p).strip()]
    files_to_read: list[str] = []
    for fp in raw_files:
        if fp in valid_path_set and fp not in files_to_read:
            files_to_read.append(fp)
        if len(files_to_read) >= MAX_FILES_TO_READ:
            break

    # Auto-seed top content-matched files (with exact phrase hits) if Gemini omitted them
    for match in search_matches[:4]:
        if len(files_to_read) >= MAX_FILES_TO_READ:
            break
        mp = match["path"]
        if match.get("matched_lines") and mp in valid_path_set and mp not in files_to_read:
            files_to_read.append(mp)

    return {
        "can_implement": bool(parsed.get("can_implement", True)),
        "issue_type": issue_type,
        "reason": str(parsed.get("reason") or ""),
        "summary": str(parsed.get("summary") or issue_ctx.get("title", "")),
        "implementation_plan": [str(s) for s in (parsed.get("implementation_plan") or []) if str(s).strip()],
        "files_to_read": files_to_read,
        "repo_paths": repo_paths,
        "search_matches": search_matches,
        "pii_types": inst_pii,
    }


def _parse_and_filter_raw_changes(
    raw_changes: list[Any],
    original_files: dict[str, str],
) -> tuple[list[dict[str, str]], list[str]]:
    valid_changes: list[dict[str, str]] = []
    blocked_paths: list[str] = []
    seen_paths: set[str] = set()

    for item in raw_changes:
        if not isinstance(item, dict):
            continue
        path = _normalize_path(item.get("path", ""))
        action = str(item.get("action") or "modify").strip().lower()
        content = str(item.get("content") or "")
        summary = str(item.get("summary") or "")

        if is_forbidden_path(path):
            blocked_paths.append(path or "<empty>")
            continue
        if path in seen_paths or not content.strip():
            continue
        if action == "modify" and path in original_files and content.strip() == original_files[path].strip():
            continue

        seen_paths.add(path)
        valid_changes.append({
            "path": path,
            "action": "create" if action == "create" else "modify",
            "content": content,
            "summary": summary or f"Updated `{path}`.",
        })
        if len(valid_changes) >= MAX_FILES_TO_CHANGE:
            break

    return valid_changes, blocked_paths


def generate_multi_file_changes(
    client: httpx.Client,
    repo: str,
    issue_ctx: dict[str, Any],
    plan: dict[str, Any],
    extra_instructions: str = "",
) -> dict[str, Any]:
    """Read planned files (+ 1-hop local imports) from main and generate validated multi-file changes."""
    headers = loupe_triage_mcp._github_headers()
    original_files: dict[str, str] = {}
    repo_paths_list = plan.get("repo_paths")
    existing_paths: set[str] | None = set(repo_paths_list) if isinstance(repo_paths_list, list) else None

    def _fetch_file(rel_path: str) -> str | None:
        if is_forbidden_path(rel_path) or rel_path in original_files:
            return original_files.get(rel_path)
        resp = client.get(
            f"https://api.github.com/repos/{repo}/contents/{rel_path}?ref=main",
            headers=headers,
        )
        if resp.status_code != 200:
            return None
        data = resp.json()
        encoded = data.get("content", "")
        try:
            decoded = base64.b64decode(encoded).decode("utf-8", errors="replace")
        except Exception:
            decoded = ""
        original_files[rel_path] = decoded
        return decoded

    for rel_path in plan.get("files_to_read") or []:
        _fetch_file(rel_path)

    # Automatically follow 1-hop local imports (e.g. LayoutWrapper.tsx -> src/data/headerNavLinks.js)
    if existing_paths:
        extra_imports: list[str] = []
        for src_path, content in list(original_files.items()):
            for imp in _resolve_local_imports(src_path, content, existing_paths):
                if imp not in original_files and imp not in extra_imports:
                    extra_imports.append(imp)
        # Prioritize data/constants/components modules first
        extra_imports.sort(
            key=lambda p: (
                0 if p.startswith(("src/data/", "src/constants/")) else (1 if p.startswith("src/components/") else 2),
                p,
            )
        )
        for imp_path in extra_imports[:MAX_IMPORT_FOLLOW_FILES]:
            _fetch_file(imp_path)

    files_context = "\n\n".join(
        f"--- FILE: {path} ---\n{content[:MAX_FILE_CHARS]}"
        for path, content in original_files.items()
    ) or "_No existing files read._"

    clean_instructions, _ = loupe_triage_mcp.redact_pii(extra_instructions or "")
    plan_steps = "\n".join(f"- {s}" for s in (plan.get("implementation_plan") or [])) or "- Implement the requested change."
    readable_files_list = ", ".join(f"`{p}`" for p in original_files.keys()) or "_None_"

    base_prompt = (
        "You are a senior Next.js App Router, TypeScript, Tailwind CSS, and Firebase engineer implementing "
        f"GitHub issue #{issue_ctx['issue_number']} in `{repo}`.\n\n"
        f"Issue Type: {plan.get('issue_type', 'feature')}\n"
        f"Title: {issue_ctx['title']}\n"
        f"Body:\n{issue_ctx['body']}\n\n"
        f"Collaborator Instructions:\n{clean_instructions or '_None_'}\n\n"
        f"Implementation Plan:\n{plan_steps}\n\n"
        f"Files Loaded Into Context ({len(original_files)}): {readable_files_list}\n\n"
        f"Current File Contents:\n{files_context}\n\n"
        "Repository Guardrails (MUST follow):\n"
        "- Produce a minimal, focused, compiling TypeScript/React change.\n"
        "- Preserve existing imports, exports, and strict TypeScript types.\n"
        "- ONLY use `\"action\": \"modify\"` for existing files whose contents appear in `Current File Contents` above. "
        "NEVER invent a new file path and mark it `modify`.\n"
        "- NEVER create a standalone/unreferenced source file (e.g. a new constants/helper/component file) unless you ALSO "
        "modify an existing application file in this PR to import and use it (except Next.js App Router route entries like `src/app/.../page.tsx` or `route.ts`).\n"
        "- For UI, navigation, copy, or visual issues, you MUST modify the actual rendered React component and/or data module "
        "that supplies the displayed UI (not just an API route or an unreferenced file).\n"
        "- When adding pure logic, include a focused Vitest unit test under `src/__tests__/` that imports the REAL modified module.\n"
        "- If you add or edit a Firestore query (`.where()`, `.orderBy()`, `.findNearest()`), "
        "update `firestore.indexes.json` with the required composite index in the same change.\n"
        f"- Return at most {MAX_FILES_TO_CHANGE} changed/created files.\n"
        "- NEVER modify `.env*`, `.github/**`, lockfiles, `agent/pyproject.toml`, `firestore.rules`, or `storage.rules`.\n\n"
        "Return a JSON object with:\n"
        "- \"pr_title\" (str): Conventional Commit style title (e.g. \"feat: ...\" or \"fix: ...\").\n"
        "- \"pr_summary\" (str): 2-4 sentence summary of what was implemented.\n"
        "- \"test_notes\" (str): brief note on unit tests added or manual verification steps.\n"
        "- \"changes\" (list[object]): each object has:\n"
        "    - \"path\" (str): repo-relative path\n"
        "    - \"action\" (str): \"modify\" or \"create\"\n"
        "    - \"content\" (str): COMPLETE file content\n"
        "    - \"summary\" (str): 1-sentence summary of the change in this file\n"
    )

    parsed = loupe_triage_mcp._call_gemini_json(contents=base_prompt, model=MODEL)
    raw_valid, blocked_paths = _parse_and_filter_raw_changes(list(parsed.get("changes") or []), original_files)
    validation = validate_generated_changes(raw_valid, original_files, existing_paths=existing_paths)
    valid_changes = validation["changes"]
    rejected_changes = validation["rejected"]

    # One automatic self-correction retry if validation rejected hallucinated/dead changes and left nothing usable
    if not valid_changes and rejected_changes and original_files:
        rejection_notes = "\n".join(
            f"- `{r['path']}`: {r['reason']}" for r in rejected_changes
        )
        retry_prompt = (
            base_prompt
            + "\n\nCRITICAL CORRECTION REQUIRED (your previous draft was rejected by automated guardrails):\n"
            + rejection_notes
            + f"\nYou MUST edit the actual existing files provided in Current File Contents ({readable_files_list}) "
            + "and ensure any newly created non-test file is imported by a modified app file. Try again and return valid JSON."
        )
        parsed = loupe_triage_mcp._call_gemini_json(contents=retry_prompt, model=MODEL)
        raw_valid, retry_blocked = _parse_and_filter_raw_changes(list(parsed.get("changes") or []), original_files)
        blocked_paths = list(dict.fromkeys(blocked_paths + retry_blocked))
        validation = validate_generated_changes(raw_valid, original_files, existing_paths=existing_paths)
        valid_changes = validation["changes"]
        rejected_changes = validation["rejected"]

    sensitive_paths = [c["path"] for c in valid_changes if is_sensitive_path(c["path"])]
    prefix = "fix" if plan.get("issue_type") == "bug" else "feat"
    default_title = f"{prefix}: implement #{issue_ctx['issue_number']} — {issue_ctx['title'][:60]}"

    return {
        "pr_title": str(parsed.get("pr_title") or default_title).strip(),
        "pr_summary": str(parsed.get("pr_summary") or plan.get("summary") or "").strip(),
        "test_notes": str(parsed.get("test_notes") or "").strip(),
        "changes": valid_changes,
        "blocked_paths": blocked_paths,
        "rejected_changes": rejected_changes,
        "files_read": list(original_files.keys()),
        "sensitive_paths": sensitive_paths,
    }


def commit_files_and_open_draft_pr(
    client: httpx.Client,
    repo: str,
    issue_number: int,
    branch: str,
    pr_title: str,
    pr_body: str,
    commit_message: str,
    changes: list[dict[str, str]],
) -> dict[str, Any]:
    """Atomically commit multiple files via GitHub Git Data API and open/update an idempotent Draft PR."""
    headers = loupe_triage_mcp._github_headers()

    # 1. Resolve main branch head commit & base tree
    ref_resp = client.get(
        f"https://api.github.com/repos/{repo}/git/ref/heads/main",
        headers=headers,
    )
    ref_resp.raise_for_status()
    base_sha = ref_resp.json()["object"]["sha"]

    base_commit_resp = client.get(
        f"https://api.github.com/repos/{repo}/git/commits/{base_sha}",
        headers=headers,
    )
    base_commit_resp.raise_for_status()
    base_tree_sha = base_commit_resp.json()["tree"]["sha"]

    # 2. Create blobs for all changed/created files
    tree_entries: list[dict[str, str]] = []
    for ch in changes:
        blob_resp = client.post(
            f"https://api.github.com/repos/{repo}/git/blobs",
            headers=headers,
            json={
                "content": base64.b64encode(ch["content"].encode("utf-8")).decode("ascii"),
                "encoding": "base64",
            },
        )
        blob_resp.raise_for_status()
        blob_sha = blob_resp.json()["sha"]
        tree_entries.append({
            "path": ch["path"],
            "mode": "100644",
            "type": "blob",
            "sha": blob_sha,
        })

    # 3. Create new tree & commit
    tree_resp = client.post(
        f"https://api.github.com/repos/{repo}/git/trees",
        headers=headers,
        json={"base_tree": base_tree_sha, "tree": tree_entries},
    )
    tree_resp.raise_for_status()
    new_tree_sha = tree_resp.json()["sha"]

    commit_resp = client.post(
        f"https://api.github.com/repos/{repo}/git/commits",
        headers=headers,
        json={
            "message": commit_message,
            "tree": new_tree_sha,
            "parents": [base_sha],
        },
    )
    commit_resp.raise_for_status()
    new_commit_sha = commit_resp.json()["sha"]

    # 4. Create or force-update branch ref idempotently
    create_ref_resp = client.post(
        f"https://api.github.com/repos/{repo}/git/refs",
        headers=headers,
        json={"ref": f"refs/heads/{branch}", "sha": new_commit_sha},
    )
    if create_ref_resp.status_code == 422:
        patch_ref_resp = client.patch(
            f"https://api.github.com/repos/{repo}/git/refs/heads/{branch}",
            headers=headers,
            json={"sha": new_commit_sha, "force": True},
        )
        patch_ref_resp.raise_for_status()
    else:
        create_ref_resp.raise_for_status()

    # 5. Reuse existing open Draft PR or create a new Draft PR
    owner = repo.split("/")[0]
    pulls_resp = client.get(
        f"https://api.github.com/repos/{repo}/pulls?head={owner}:{branch}&state=open",
        headers=headers,
    )
    pulls_resp.raise_for_status()
    existing_pulls = pulls_resp.json()

    if existing_pulls:
        pr_data = existing_pulls[0]
        pr_number = pr_data["number"]
        pr_url = pr_data["html_url"]
        if hasattr(client, "patch"):
            try:
                client.patch(
                    f"https://api.github.com/repos/{repo}/pulls/{pr_number}",
                    headers=headers,
                    json={"title": pr_title, "body": pr_body},
                )
            except Exception:
                pass
    else:
        create_pr_resp = client.post(
            f"https://api.github.com/repos/{repo}/pulls",
            headers=headers,
            json={
                "title": pr_title,
                "head": branch,
                "base": "main",
                "body": pr_body,
                "draft": True,
            },
        )
        create_pr_resp.raise_for_status()
        pr_data = create_pr_resp.json()
        pr_number = pr_data["number"]
        pr_url = pr_data["html_url"]

    return {
        "status": "success",
        "branch": branch,
        "commit_sha": new_commit_sha,
        "pr_number": pr_number,
        "pr_url": pr_url,
        "files_changed": [ch["path"] for ch in changes],
    }


def _format_draft_pr_body(
    issue_number: int,
    plan: dict[str, Any],
    generated: dict[str, Any],
) -> str:
    lines = [
        f"## 🤖 Automated Draft PR for #{issue_number}",
        "",
        f"Closes #{issue_number}",
        "",
        "### Summary",
        generated.get("pr_summary") or plan.get("summary") or "",
        "",
        "### Files Changed",
        "| File | Action | Summary |",
        "| :--- | :--- | :--- |",
    ]
    for ch in generated.get("changes") or []:
        summary = str(ch.get("summary") or "").replace("|", "\\|").replace("\n", " ")
        lines.append(f"| `{ch['path']}` | `{ch['action']}` | {summary} |")

    if generated.get("test_notes"):
        lines.extend(["", "### Testing & Verification", generated["test_notes"]])

    sensitive = generated.get("sensitive_paths") or []
    if sensitive:
        lines.extend([
            "",
            "> [!WARNING]",
            f"> **Sensitive / Tier-3 paths touched:** {', '.join(f'`{p}`' for p in sensitive)}. "
            "Human review is mandatory; auto-merge is blocked by PR Certainty.",
        ])

    files_read = generated.get("files_read") or []
    if files_read:
        lines.extend([
            "",
            f"_Inspected existing files before editing: {', '.join(f'`{p}`' for p in files_read)}._",
        ])

    rejected = generated.get("rejected_changes") or []
    if rejected:
        rejected_paths = ", ".join(f"`{r['path']}`" for r in rejected)
        lines.extend([
            "",
            f"_Note: Integrity guardrail dropped invalid/unwired changes: {rejected_paths}._",
        ])

    blocked = generated.get("blocked_paths") or []
    if blocked:
        lines.extend([
            "",
            f"_Note: Guardrail skipped forbidden paths: {', '.join(f'`{p}`' for p in blocked)}._",
        ])

    return "\n".join(lines)


def _format_implement_issue_comment(
    issue_number: int,
    plan: dict[str, Any],
    generated: dict[str, Any] | None,
    draft_pr: dict[str, Any] | None,
    failure_reason: str = "",
) -> str:
    lines = [IMPLEMENT_COMMENT_MARKER, "## 🛠️ Automated Issue Implementation"]
    if draft_pr and draft_pr.get("pr_url"):
        lines.extend([
            "",
            f"**Draft PR:** [{draft_pr['pr_url']}]({draft_pr['pr_url']}) (`{draft_pr['branch']}`)",
            f"**Summary:** {(generated or {}).get('pr_summary') or plan.get('summary') or ''}",
            "",
            "### Files Changed",
        ])
        for ch in (generated or {}).get("changes") or []:
            lines.append(f"- `{ch['path']}` (`{ch['action']}`): {ch['summary']}")

        sensitive = (generated or {}).get("sensitive_paths") or []
        if sensitive:
            lines.extend([
                "",
                f"⚠️ **Sensitive paths touched:** {', '.join(f'`{p}`' for p in sensitive)} — requires human review.",
            ])

        lines.extend([
            "",
            "### Next Steps",
            "1. **PR Verify** will run lint, typecheck, Firestore index checks, unit tests, and build automatically.",
            "2. To iterate, comment `/implement <specific guidance>` on this issue.",
            "3. When ready, mark the Draft PR **Ready for review** → **PR Auto-Triage** scores it → maintainers run `/merge` or `/hold`.",
        ])
    else:
        lines.extend([
            "",
            "**Status:** Could not generate a Draft PR automatically.",
            f"**Reason:** {failure_reason or plan.get('reason') or 'No valid code changes were generated.'}",
            "",
            "_Tip: Add more implementation detail and comment `/implement <guidance>` to retry._",
        ])
    return "\n".join(lines)


def handle_issue_action(
    issue_number: int,
    mode: str = "triage",
    repo: str = DEFAULT_REPO,
    trigger: str = "manual",
    comment_id: int | None = None,
    instructions: str = "",
    whitelist_users: list[str] | None = None,
    post_to_github: bool = True,
) -> dict[str, Any]:
    """Unified zero-trust entry point for both `triage` and `implement` issue actions."""
    norm_mode = (mode or "triage").strip().lower()
    if norm_mode not in {"triage", "implement"}:
        return {
            "status": "error",
            "http_status": 400,
            "error": f"Invalid mode '{mode}'. Expected 'triage' or 'implement'.",
        }

    try:
        with httpx.Client(timeout=30.0, follow_redirects=True) as client:
            auth = verify_issue_action_trigger(
                client=client,
                repo=repo,
                issue_number=issue_number,
                mode=norm_mode,
                trigger=trigger,
                comment_id=comment_id,
                instructions=instructions,
                whitelist_users=set(whitelist_users or []),
            )
            if auth.get("status") != "ok":
                return auth

            if norm_mode == "triage":
                triage_res = loupe_triage_mcp.triage_loupe_issue(
                    issue_number=issue_number,
                    repo=repo,
                    post_to_github=post_to_github,
                    create_pr=True,
                )
                return {**triage_res, "mode": "triage", "http_status": 200}

            # mode == "implement"
            issue_ctx = fetch_issue_with_comments(client, repo, issue_number)
            if issue_ctx.get("status") != "success":
                return issue_ctx

            extra_instructions = auth.get("extra_instructions", "")
            plan = plan_implementation(client, repo, issue_ctx, extra_instructions)

            if not plan.get("can_implement", False):
                raw_comment = _format_implement_issue_comment(
                    issue_number=issue_number,
                    plan=plan,
                    generated=None,
                    draft_pr=None,
                    failure_reason=plan.get("reason") or "Issue needs more detail before implementing.",
                )
                clean_comment, _ = loupe_triage_mcp.redact_pii(raw_comment)
                comment_url = ""
                if post_to_github:
                    comment_url = loupe_triage_mcp._upsert_issue_comment_and_labels(
                        issue_number=issue_number,
                        clean_markdown=clean_comment,
                        labels_to_apply=["ai-implement-failed"],
                        repo=repo,
                        comment_marker=IMPLEMENT_COMMENT_MARKER,
                    )
                return {
                    "status": "cannot_implement",
                    "http_status": 200,
                    "mode": "implement",
                    "issue_number": issue_number,
                    "plan": plan,
                    "comment_url": comment_url,
                }

            generated = generate_multi_file_changes(client, repo, issue_ctx, plan, extra_instructions)
            changes = generated.get("changes") or []
            if not changes:
                reason = "No valid code diff produced."
                rejected = generated.get("rejected_changes") or []
                if rejected:
                    details = "; ".join(f"`{r['path']}`: {r['reason']}" for r in rejected[:4])
                    reason = f"Proposed changes failed integrity guardrails: {details}"
                elif generated.get("blocked_paths"):
                    reason = f"All proposed paths were blocked by guardrails: {', '.join(generated['blocked_paths'])}."
                raw_comment = _format_implement_issue_comment(
                    issue_number=issue_number,
                    plan=plan,
                    generated=generated,
                    draft_pr=None,
                    failure_reason=reason,
                )
                clean_comment, _ = loupe_triage_mcp.redact_pii(raw_comment)
                comment_url = ""
                if post_to_github:
                    comment_url = loupe_triage_mcp._upsert_issue_comment_and_labels(
                        issue_number=issue_number,
                        clean_markdown=clean_comment,
                        labels_to_apply=["ai-implement-failed"],
                        repo=repo,
                        comment_marker=IMPLEMENT_COMMENT_MARKER,
                    )
                return {
                    "status": "skipped",
                    "http_status": 200,
                    "mode": "implement",
                    "issue_number": issue_number,
                    "reason": reason,
                    "blocked_paths": generated.get("blocked_paths") or [],
                    "rejected_changes": rejected,
                    "comment_url": comment_url,
                }

            branch_prefix = "fix" if plan.get("issue_type") == "bug" else "feat"
            branch = f"{branch_prefix}/issue-{issue_number}"
            pr_body, _ = loupe_triage_mcp.redact_pii(
                _format_draft_pr_body(issue_number, plan, generated)
            )
            commit_msg = f"{branch_prefix}: implement issue #{issue_number}"

            draft_pr = commit_files_and_open_draft_pr(
                client=client,
                repo=repo,
                issue_number=issue_number,
                branch=branch,
                pr_title=generated["pr_title"],
                pr_body=pr_body,
                commit_message=commit_msg,
                changes=changes,
            )

            raw_comment = _format_implement_issue_comment(
                issue_number=issue_number,
                plan=plan,
                generated=generated,
                draft_pr=draft_pr,
            )
            clean_comment, _ = loupe_triage_mcp.redact_pii(raw_comment)
            comment_url = ""
            if post_to_github:
                comment_url = loupe_triage_mcp._upsert_issue_comment_and_labels(
                    issue_number=issue_number,
                    clean_markdown=clean_comment,
                    labels_to_apply=["ai-implemented"],
                    repo=repo,
                    comment_marker=IMPLEMENT_COMMENT_MARKER,
                    stale_labels_to_remove=["ai-implement-failed"],
                )

            return {
                "status": "success",
                "http_status": 200,
                "mode": "implement",
                "issue_number": issue_number,
                "issue_type": plan.get("issue_type"),
                "plan": plan,
                "draft_pr": draft_pr,
                "sensitive_paths": generated.get("sensitive_paths") or [],
                "blocked_paths": generated.get("blocked_paths") or [],
                "comment_url": comment_url,
            }
    except Exception as exc:
        logger.warning("handle_issue_action failed for issue #%s (%s): %s", issue_number, norm_mode, exc)
        return {
            "status": "error",
            "http_status": 500,
            "mode": norm_mode,
            "error": str(exc),
        }
