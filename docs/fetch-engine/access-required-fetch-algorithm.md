# 5-Phase Fetch & Access-Required Paper Recovery Algorithm

> [!IMPORTANT]
> **Lawful Retrieval Boundary**: Infinity Researcher strictly obeys publisher terms of service, `robots.txt`, and copyright protections. When an article is marked **`Publisher Access Required`** (`access_restricted` or `authentication_required`), the engine **never** bypasses paywalls, defeats CAPTCHAs, spoofs session cookies, or queries shadow libraries. Instead, it combines deep lawful Green Open Access / preprint recovery with authorized institutional access and full per-source transparency.

---

## 1. Problem Addressed

Scholarly papers discovered through commercial indexes (such as IEEE Xplore, ACM Digital Library, Springer, or Wiley) frequently lack unauthenticated publisher PDF streams. Prior single-tier resolvers suffered from four limitations:
1. Commercial canonical PDF URLs could remain labeled `open_access_available` even after returning HTTP `401`/`403` or login HTML gates.
2. Early-exit verification ran only *after* unconditional HTML scraping and sequential title lookups.
3. Title-based mirror discovery checked only Semantic Scholar (`limit=3`) and Europe PMC without author surname or publication year corroboration, missing arXiv preprints, standalone OpenAlex OA works, CORE repositories, and HAL deposits.
4. Persistent `retrieval_state` and `doi_cache` tables were unused, `CandidateVerifier` did not intercept per-hop redirects with `Policy::none()`, and no institutional EZproxy/OpenURL integration existed.

---

## 2. 5-Phase Resolution Sequence

```mermaid
flowchart TD
    Req["Resolve Request (paper_id, doi, title, authors, year)"] --> P0["Phase 0: Local PDF & Cache Check"]
    P0 -- "Local File Exists + SHA-256 Valid" --> DoneLocal["Return Downloaded"]
    P0 -- "Fresh retrieval_state Cache Hit" --> Cached["Return Cached Result (from_cache: true)"]
    P0 -- "Cache Miss / force_refresh=true" --> P1["Phase 1: Parallel Identifier Fan-Out"]

    subgraph P1Group["Phase 1: Identifier Resolution"]
        P1 --> U["Unpaywall v2 (best_oa + all oa_locations)"]
        P1 --> OA["OpenAlex Work + locations"]
        P1 --> EPMC["Europe PMC + PMCID PDF"]
        P1 --> S2["Semantic Scholar DOI Graph"]
        P1 --> CR["Crossref Full-Text Links"]
        P1 --> CAN["Canonical OA + IEEE API Resolver"]
    end

    P1Group --> Early{"Verified %PDF- >= 75%?"}
    Early -- "Yes (Short-Circuit)" --> Persist["Phase 3/4: Rank, Persist Candidates & retrieval_state"]
    Early -- "No Verified OA Stream" --> P2["Phase 2: Deep Author+Title Mirror Recovery"]

    subgraph P2Group["Phase 2: Concurrency Fan-Out (arXiv + IRs)"]
        P2 --> ARX["arXiv Atom API (ti phrase + parse_arxiv_atom_feed)"]
        P2 --> OAT["OpenAlex Works title.search (is_oa:true)"]
        P2 --> CORE["CORE API v3 Institutional Repositories"]
        P2 --> HAL["HAL Open Archive"]
        P2 --> S2T["Semantic Scholar & Europe PMC Title Graph"]
        P2 --> LP["Non-IEEE Landing Meta Extraction"]
    end

    P2Group --> Rank["Author + Year + Title Bibliographic Corroboration"]
    Rank --> Probe["CandidateVerifier Range Bytes 0-4095 + Hop SSRF"]
    Probe --> Persist
    Persist --> Out["PdfResolutionResult (Status + Diagnostics + Institutional URL)"]
```

---

## 3. Core Algorithmic Mechanisms

### 3.1 Strict Redirect Hop & `Range` Verification (`CandidateVerifier`)
- Uses a dedicated connection-pooled `reqwest::Client` configured with `redirect::Policy::none()` (`strict_probe_client`).
- Manually inspects every HTTP `3xx` `Location` header through `UrlGuard::validate_url` up to `MAX_REDIRECT_HOPS = 5`, rejecting redirects to private, loopback, or non-HTTPS/non-standard endpoints before a socket opens.
- Sends `Range: bytes=0-4095` on verification probes to inspect `%PDF-` magic bytes (supporting BOMs and leading PDF comments) without downloading multi-megabyte streams or stalling on HTML paywalls.
- Explicitly maps HTTP `401`/`407` and login/Shibboleth/OpenAthens/CAPTCHA HTML responses to `ProbeRestrictionClass::AuthenticationRequired`, and HTTP `402`/`403`/`451` or paywall templates to `ProbeRestrictionClass::AccessRestricted`.

### 3.2 Bibliographic Identity Corroboration (Homonym Guard)
Before accepting title-recovered mirrors from Phase 2 (arXiv, OpenAlex Title, CORE, HAL, Semantic Scholar, Europe PMC), `CandidateVerifier::compute_bibliographic_similarity` blends three independent signals:

$$\text{Sim}_{\text{bib}} = \frac{0.70 \cdot \text{Sim}_{\text{title}} + w_a \cdot \text{Overlap}_{\text{author}} + w_y \cdot \text{Prox}_{\text{year}}}{0.70 + w_a + w_y}$$

- **Title Similarity (`70%` base weight)**: `0.4 * Jaccard + 0.6 * TargetCoverage` on normalized alphanumeric tokens (`>= 2` chars, stop words stripped).
- **Author Surname Overlap (`20%` weight when present)**: Extracted via `extract_author_surnames` from both SQLite `paper_authors` and upstream candidate records. If both author lists are non-empty and **zero surnames match** (`title_sim < 0.96`), similarity is penalized by `0.35x` to eliminate false-positive homonym preprints.
- **Publication Year Proximity (`10%` weight when present)**: Full credit within `±1` year and `0.75` within `±2` years (accommodating preprint-to-conference lag).

### 3.3 Final Ranking & Version Priority Tie-Breaker
1. Verified `%PDF-` candidates (`VerifiedOpenAccess`) always sort strictly above unverified or rejected candidates.
2. Within `±5.0` confidence points, scholarly versions break ties in strict preference order:
   `published_version` > `accepted_manuscript` > `repository_version` > `preprint` > `unknown_version`.
3. Rejected URLs (`AccessRestricted`, `AuthenticationRequired`, HTML `text/html`) receive `score = 0.0` and are never returned as `best_url`.

### 3.4 Honest Terminal Status Classification
When all open-access sources are exhausted (`best_url: None`):
- If any endpoint or landing probe indicated login/Shibboleth/CAPTCHA -> **`authentication_required`**
- If any probe returned HTTP `403` / paywall markers (or a non-OA publisher DOI) -> **`access_restricted`**
- If a public landing page exists without detectable access controls -> **`landing_page_only`**
- If metadata/DOI exists with no resolvable URL -> **`public_metadata_only`**

---

## 4. Download Fallback & Caching Integration

- **Persistent Caching (`retrieval_state` & `doi_cache`)**:
  - Positive candidate resolutions cache for **48 hours**; exhausted/restricted results cache for **12 hours** (`NEGATIVE_CACHE_HOURS`); canonical DOI records cache for **14 days** (`DOI_CACHE_DAYS`).
  - Clicking **Resolve OA Mirrors** in Discover invokes `resolve_paper_pdf(paperId, true)` with `force_refresh: true` to bypass negative cache immediately.
- **Multi-Candidate Fallback (`DownloadManager`)**:
  - Queries `PdfWorkspaceRepository::get_ranked_download_candidates` (ordered verified-first, excluding restricted/failed URLs) for up to 4 fallback mirrors.
  - Both network/stream errors (`HTTP 403`, HTML paywalls) **and** post-download `corrupt_pdf` / `wrong_document` rejections trigger automatic retry on the next ranked mirror and call `invalidate_retrieval_state` if all mirrors exhaust.

---

## 5. User-Authorized Institutional Proxy & UI Trace

1. **Settings Configuration**: Under **Settings -> Academic APIs & Access**, researchers can optionally store HTTPS **Institutional Proxy / OpenURL Prefix** (validated by `UrlGuard`), **Unpaywall Contact Email**, and **CORE API Key**.
2. **Access-Required Escape Hatches**: In [DiscoverView.tsx](file:///c:/Infinity-Researcher/src/features/discover/DiscoverView.tsx) and [EmbeddedPdfViewer.tsx](file:///c:/Infinity-Researcher/src/components/pdf-viewer/EmbeddedPdfViewer.tsx), restricted papers surface:
   - **Open via Institutional Proxy** (opens `https://...` proxied publisher/DOI link in the user's authenticated system browser),
   - **Checked Sources Trace** (`<details>` disclosure listing every repository queried, outcome pill, latency `ms`, and rejection/hit detail),
   - **Search Preprint** quick link and **Import or Link Downloaded PDF**.
