# Alternative Full-Text Discovery & Lawful Open-Access Resolution

## 1. Principles of Lawful Retrieval

Infinity Researcher prioritizes legal and ethical scholarly retrieval. When an academic paper appears locked behind a publisher's paywall:
1. The system **never** attempts to circumvent publisher authentication, bypass CAPTCHAs, or exploit unauthorized session tokens.
2. The system **never** queries or retrieves content from shadow libraries or copyright-infringing repositories.
3. The system executes an **Alternative Full-Text Discovery Workflow** designed to locate legitimate author manuscripts, preprint copies, and institutional repository deposits permitted under open-access mandates and publisher self-archiving policies (Green Open Access).

---

## 2. Multi-Tier Resolution Sequence

When a user requests full-text PDF retrieval for a paper:

```mermaid
sequenceDiagram
    participant UI as Discover / Library
    participant Resolver as PdfResolverService
    participant Cache as retrieval_state / doi_cache
    participant Local as Local Storage
    participant P1 as Phase 1: Identifier APIs (Unpaywall/OA/EPMC/S2/CR)
    participant P2 as Phase 2: Author+Title Mirrors (arXiv/OA/CORE/HAL/S2/EPMC)
    participant Verifier as CandidateVerifier (Range + Hop SSRF)

    UI->>Resolver: resolve_paper_pdf(paper_id, force_refresh)
    Resolver->>Local: Phase 0A: Check existing local file
    alt Local PDF exists & valid
        Local-->>Resolver: Downloaded (SHA-256 match)
    else No local file
        Resolver->>Cache: Phase 0B: Check retrieval_state TTL (unless force_refresh)
        alt Cache hit & unexpired
            Cache-->>Resolver: Cached PdfResolutionResult (from_cache: true)
        else Cache miss / refresh requested
            Resolver->>P1: Phase 1: Parallel DOI / arXiv / PMCID fan-out
            P1-->>Verifier: Probe top candidates (Range 0-4KB + %PDF-)
            alt Early exit verified >= 75%
                Verifier-->>Resolver: Short-circuit Phase 2
            else No verified %PDF- stream yet
                Resolver->>P2: Phase 2: Concurrent Author+Title+Year recovery
                P2-->>Verifier: Bibliographic corroboration & Range probe
            end
            Resolver->>Cache: Phase 3/4: Replace candidates + save retrieval_state
        end
    end
    Resolver-->>UI: PdfResolutionResult (Status + Trace + Institutional Proxy URL)
```

---

## 3. Disciplinary Repository Integration

### 3.1 arXiv Preprints
- Matches DOIs with prefix `10.48550/arXiv.` or URLs containing `arxiv.org/abs/{id}`.
- Generates canonical direct link: `https://arxiv.org/pdf/{id}.pdf`.
- Tagged as `version_type: "preprint"`.

### 3.2 bioRxiv & medRxiv (Cold Spring Harbor Laboratory)
- Matches DOIs with prefix `10.1101/`.
- Generates canonical full-text link: `https://www.biorxiv.org/content/{doi}.full.pdf`.
- Tagged as `version_type: "preprint"`.

### 3.3 PubMed Central (PMC)
- Resolves PMCIDs (`PMC1234567`) via Europe PMC REST API.
- Generates repository PDF link: `https://europepmc.org/backend/ptpmcrender.fcgi?accid={pmcid}&blobtype=pdf`.
- Tagged as `version_type: "accepted_manuscript"`.

### 3.4 OpenAlex Green OA Locations
- Parses `open_access.oa_locations` for institutional repository URLs (`zenodo.org`, `eprints.*`, university digital repositories).
- Preserves the repository source display name and license in candidate evidence notes.
- Tagged as `version_type: "repository_version"` or `version_type: "accepted_manuscript"`.

---

## 4. Explaining & Recovering Paywalled Papers

See the full specification in [access-required-fetch-algorithm.md](file:///c:/Infinity-Researcher/docs/fetch-engine/access-required-fetch-algorithm.md).

When all checked open-access sources indicate that no legitimate free copy exists:
- Verification rejects returning broken paywall URLs as `best_url` and classifies honest status (`access_restricted` for HTTP 403/paywall, `authentication_required` for login/Shibboleth/CAPTCHA).
- The UI renders an expandable **Checked Sources Trace**, quick preprint search, one-click **Open via Institutional Proxy** (when an HTTPS EZproxy/OpenURL prefix is configured in Settings), and manual **Import or Link Downloaded PDF**.
- Prevents false-positive downloads and avoids cluttering user storage with error pages.

