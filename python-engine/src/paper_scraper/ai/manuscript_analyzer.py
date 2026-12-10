"""
Deterministic, zero-fabrication structural manuscript extractor for
.pdf, .docx, and plain-text/Markdown (.txt, .md) scholarly manuscripts.

Extracts title, abstract, keywords, section hierarchy & word counts,
page/figure/table counts, reference metrics & citation style, ethics/funding/COI/AI
declarations with verbatim snippets, DOCX layout geometry, and explicit warnings.
Absent values are kept as None/empty without fabrication.
"""

from __future__ import annotations

import hashlib
import os
import re
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple


SUPPORTED_TEXT_EXTENSIONS = {".txt", ".md", ".markdown"}
SUPPORTED_EXTENSIONS = {".pdf", ".docx"} | SUPPORTED_TEXT_EXTENSIONS
PDF_MAGIC = b"%PDF-"
MAX_RAW_TEXT_CHARS = 500_000
MAX_SNIPPET_CHARS = 240

GENERIC_TITLES = {
    "untitled",
    "document",
    "document1",
    "microsoft word",
    "abstract",
    "introduction",
    "manuscript",
    "paper",
    "draft",
    "summary",
    "references",
    "bibliography",
    "acknowledgments",
    "acknowledgements",
    "title",
    "contents",
    "table of contents",
    "appendix",
    "supplementary material",
}

STANDARD_SECTION_HEADINGS = {
    "abstract",
    "introduction",
    "background",
    "related work",
    "literature review",
    "background and related work",
    "preliminaries",
    "problem formulation",
    "methodology",
    "methods",
    "materials and methods",
    "proposed method",
    "system architecture",
    "architecture",
    "approach",
    "implementation",
    "experimental setup",
    "experiments",
    "experimental results",
    "results",
    "evaluation",
    "results and discussion",
    "discussion",
    "limitations",
    "future work",
    "conclusion",
    "conclusions",
    "conclusion and future work",
    "acknowledgments",
    "acknowledgements",
    "funding",
    "funding statement",
    "ethics statement",
    "ethical approval",
    "conflict of interest",
    "conflicts of interest",
    "competing interests",
    "declaration of competing interest",
    "ai disclosure",
    "use of ai tools",
    "data availability",
    "code availability",
    "author contributions",
    "references",
    "bibliography",
    "works cited",
    "literature cited",
    "appendix",
    "supplementary material",
}

NON_TITLE_PREFIXES = (
    "abstract",
    "keywords",
    "key words",
    "index terms",
    "http://",
    "https://",
    "doi:",
    "arxiv:",
    "contact:",
    "email:",
    "e-mail:",
    "correspondence:",
    "received:",
    "accepted:",
    "published:",
    "preprint",
    "under review",
    "submitted to",
    "proceedings of",
    "table ",
    "figure ",
    "fig. ",
)

NUMBERED_HEADING_RE = re.compile(
    r"^(?:(\d+(?:\.\d+){0,3})|([IVX]{1,5})|([A-Z]))(?:\.|\))?\s+([A-Za-z][A-Za-z0-9\s,&:/()'\-]{1,100})$"
)
APPENDIX_HEADING_RE = re.compile(
    r"^(?:Appendix|Supplementary(?:\s+Material)?)\b(?:\s+[A-Z0-9]+)?(?:\s*[:.\-]\s*.*)?$",
    re.IGNORECASE,
)
MD_HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*$")
ABSTRACT_INLINE_RE = re.compile(r"^(?:0\.\s*)?abstract\s*[:.\-\u2014]\s*(.+)$", re.IGNORECASE)
KEYWORDS_INLINE_RE = re.compile(
    r"^(?:keywords?|key\s+words|index\s+terms)\s*[:.\-\u2014]\s*(.+)$", re.IGNORECASE
)
KEYWORDS_HEADING_RE = re.compile(
    r"^(?:keywords?|key\s+words|index\s+terms)\s*[:.]?$", re.IGNORECASE
)
REFERENCES_HEADING_RE = re.compile(
    r"^(?:\d+(?:\.\d+)*\.?\s+|[IVX]+\.?\s+)?(?:references|bibliography|works\s+cited|literature\s+cited)\s*[:.]?$",
    re.IGNORECASE,
)
FIGURE_CAPTION_RE = re.compile(
    r"^(?:figure|fig\.?)\s+(\d+|[IVX]+|[A-Z]\.\d+)(?:\s*[:.\-\u2014]|\s+[A-Z])",
    re.IGNORECASE,
)
TABLE_CAPTION_RE = re.compile(
    r"^(?:table|tab\.?)\s+(\d+|[IVX]+|[A-Z]\.\d+)(?:\s*[:.\-\u2014]|\s+[A-Z])",
    re.IGNORECASE,
)

# In-text citation matchers
NUMERIC_BRACKET_CITE_RE = re.compile(r"\[(\d{1,3}(?:\s*[-–,]\s*\d{1,3})*)\]")
AUTHOR_YEAR_PAREN_RE = re.compile(
    r"\([A-Z][A-Za-z\u00C0-\u024F'’\-]+(?:\s+(?:et\s+al\.?|&|and)\s*[A-Za-z\u00C0-\u024F'’.\-]*)?,?\s*(?:19|20)\d{2}[a-z]?"
    r"(?:\s*;\s*[A-Z][A-Za-z\u00C0-\u024F'’\-]+[^)]{0,60}(?:19|20)\d{2}[a-z]?)*\)"
)
AUTHOR_YEAR_NARRATIVE_RE = re.compile(
    r"\b[A-Z][A-Za-z\u00C0-\u024F'’\-]+(?:\s+(?:et\s+al\.?|&|and)\s+[A-Z][A-Za-z\u00C0-\u024F'’\-]+)?\s*\((?:19|20)\d{2}[a-z]?\)"
)

DECLARATION_PATTERNS: Dict[str, Dict[str, Any]] = {
    "ethics": {
        "heading_re": re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:ethics(?:\s+statement|\s+approval)?|ethical\s+(?:approval|considerations|compliance|statement)|institutional\s+review\s+board)\s*[:.]?$",
            re.IGNORECASE,
        ),
        "text_re": re.compile(
            r"(?:ethics\s+(?:statement|approval|committee)|ethical\s+(?:approval|compliance)|institutional\s+review\s+board|\bIRB\b(?:\s+protocol|\s+approval)?|declaration\s+of\s+helsinki|informed\s+consent|\bIACUC\b|animal\s+welfare)",
            re.IGNORECASE,
        ),
    },
    "funding": {
        "heading_re": re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:funding(?:\s+statement|\s+acknowledg?ments?)?|financial\s+support|sources?\s+of\s+funding)\s*[:.]?$",
            re.IGNORECASE,
        ),
        "text_re": re.compile(
            r"(?:this\s+(?:work|research|study)\s+was\s+(?:supported|funded)|supported\s+in\s+part\s+by|funded\s+by|\bgrant\s+(?:no\.?|number|id)\b|no\s+(?:external\s+)?funding\s+was\s+received|received\s+no\s+(?:specific\s+)?funding|financial\s+support\s+from|horizon\s+(?:2020|europe)\s+grant|\b(?:NSF|NIH|ERC|DFG|NSFC)\b[^.]{0,60}\b(?:grant|award|funding)\b)",
            re.IGNORECASE,
        ),
    },
    "conflict_of_interest": {
        "heading_re": re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:conflicts?[-\s]+of[-\s]+interest|competing[-\s]+interests?|declaration\s+of\s+(?:competing\s+)?interests?|disclosure\s+statement)\s*[:.]?$",
            re.IGNORECASE,
        ),
        "text_re": re.compile(
            r"(?:conflicts?[-\s]+of[-\s]+interest|competing[-\s]+(?:financial[-\s]+)?interests?|declare(?:s)?\s+no\s+(?:competing|conflict)|nothing\s+to\s+disclose|potential\s+conflicts?[-\s]+of[-\s]+interest)",
            re.IGNORECASE,
        ),
    },
    "ai_disclosure": {
        "heading_re": re.compile(
            r"^(?:\d+(?:\.\d+)*\.?\s+)?(?:ai\s+disclosure|generative\s+ai\s+disclosure|use\s+of\s+(?:generative\s+)?ai(?:\s+tools)?|declaration\s+of\s+generative\s+ai)\s*[:.]?$",
            re.IGNORECASE,
        ),
        "text_re": re.compile(
            r"(?:declaration\s+of\s+generative\s+ai|ai\s+disclosure|use\s+of\s+(?:generative\s+)?ai\s+(?:tools?\s+)?(?:in|for|during)\s+(?:the\s+)?(?:writing|preparation|editing|manuscript)|(?:chatgpt|copilot|claude|gemini|gpt-4|large\s+language\s+models?|llms?|generative\s+ai|ai\s+tools?)\s+(?:was|were)\s+(?:used|utilized|employed|not\s+used)\s+(?:to|for|in)\s+(?:assist|draft|edit|proofread|polish|write|prepare|improve)|authors?\s+(?:confirm\s+that\s+no|did\s+not\s+use|used)\s+(?:generative\s+)?ai|ai-assisted\s+(?:writing|editing|copyediting|technologies))",
            re.IGNORECASE,
        ),
    },
}


@dataclass
class _Block:
    text: str
    heading_level: Optional[int] = None
    is_title_style: bool = False
    font_size: Optional[float] = None
    is_bold: bool = False
    is_table_cell: bool = False
    page_number: Optional[int] = None
    in_top_region: bool = False


def _import_python_docx():
    """Import python-docx lazily so environments without it fall back cleanly."""
    import docx  # type: ignore

    return docx


def _import_pymupdf():
    """Import PyMuPDF lazily, supporting both modern `pymupdf` and legacy `fitz`."""
    try:
        import pymupdf  # type: ignore

        return pymupdf, "pymupdf"
    except ImportError:
        import fitz  # type: ignore

        return fitz, "pymupdf"


def _import_pypdf():
    from pypdf import PdfReader  # type: ignore

    return PdfReader


def _compute_file_sha256(file_path: str) -> str:
    h = hashlib.sha256()
    with open(file_path, "rb") as f:
        while chunk := f.read(65536):
            h.update(chunk)
    return h.hexdigest()


def _verify_pdf_header(file_path: str) -> None:
    with open(file_path, "rb") as f:
        header = f.read(1024)
    if len(header) < 5:
        raise ValueError("File is too small to be a valid PDF")
    lower = header[:512].lower()
    if lower.startswith(b"<!doc") or lower.startswith(b"<html") or b"<head" in lower:
        raise ValueError("File appears to be an HTML document rather than a PDF")
    pos = header.find(PDF_MAGIC)
    if pos == -1:
        raise ValueError("File does not contain a valid PDF signature (%PDF-)")


def _is_generic_or_invalid_title(candidate: Optional[str]) -> bool:
    if not candidate:
        return True
    cleaned = re.sub(r"\s+", " ", candidate).strip()
    if len(cleaned) < 4 or len(cleaned) > 300:
        return True
    lower = cleaned.lower().strip(":.-_ ")
    if lower in GENERIC_TITLES:
        return True
    if re.match(r"^(?:document|untitled|slide|page|sheet)\s*\d*$", lower):
        return True
    if lower.startswith("microsoft word -") or lower.startswith("microsoft word "):
        return True
    if re.search(r"\.(?:pdf|docx?|txt|md|markdown|tex)$", lower):
        return True
    if not any(ch.isalpha() for ch in cleaned):
        return True
    for prefix in NON_TITLE_PREFIXES:
        if lower.startswith(prefix):
            return True
    if "@" in cleaned and len(cleaned.split()) <= 8:
        return True
    return False


def _clean_text_line(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def _truncate_snippet(text: str, max_len: int = MAX_SNIPPET_CHARS) -> str:
    cleaned = _clean_text_line(text)
    if len(cleaned) <= max_len:
        return cleaned
    return cleaned[: max_len - 3].rstrip() + "..."


def _is_author_or_affiliation_line(text: str) -> bool:
    lower = text.lower()
    if "@" in text:
        return True
    if any(
        tok in lower
        for tok in (
            "department of ",
            "institute for ",
            "university of ",
            "school of ",
            "faculty of ",
            "correspondence:",
            "published:",
            "orcid",
        )
    ):
        return True
    # Common author list line: "Dr. Elena Rostova, Dr. Marcus Vance, Dr. Sarah Lin"
    if re.match(r"^(?:(?:Dr|Prof|Mr|Ms|Mrs)\.\s+)?[A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]+(?:\s*,\s*(?:(?:Dr|Prof|Mr|Ms|Mrs)\.\s+)?[A-Z][a-z]+(?:\s+[A-Z]\.?)?\s+[A-Z][a-z]+)+$", text.strip()):
        return True
    return False


def _detect_heading(block: _Block, body_font_size: Optional[float] = None) -> Optional[Tuple[str, int]]:
    """
    Deterministically detect whether a block is a section heading.
    Returns (cleaned_heading, level) or None.
    """
    if block.is_table_cell:
        return None
    raw = block.text.strip()
    if not raw or "\n" in raw and len(raw.splitlines()) > 2:
        # Multi-line paragraphs are almost never headings
        first_line = raw.splitlines()[0].strip() if raw else ""
        if not block.heading_level and not MD_HEADING_RE.match(first_line):
            return None

    single = _clean_text_line(raw)
    if not single or len(single) > 130:
        return None
    if single.startswith("[") and re.match(r"^\[\d+\]", single):
        return None
    if FIGURE_CAPTION_RE.match(single) or TABLE_CAPTION_RE.match(single):
        return None
    if KEYWORDS_INLINE_RE.match(single):
        return None
    if ABSTRACT_INLINE_RE.match(single):
        return ("Abstract", 1)

    # 1. Explicit Markdown heading (#, ##, ###)
    md_match = MD_HEADING_RE.match(raw)
    if md_match:
        level = min(len(md_match.group(1)), 6)
        title = _clean_text_line(md_match.group(2))
        if title and not FIGURE_CAPTION_RE.match(title) and not TABLE_CAPTION_RE.match(title):
            return (title, level)

    # 2. Explicit DOCX heading style or Setext level hint
    if block.heading_level is not None and block.heading_level >= 1:
        if not _is_author_or_affiliation_line(single):
            return (single.rstrip(":"), block.heading_level)

    lower_no_colon = single.rstrip(":.").lower()
    # 3. Standard academic heading names (exact match)
    if lower_no_colon in STANDARD_SECTION_HEADINGS:
        return (single.rstrip(":"), 1)

    # 4. Appendix headings
    if APPENDIX_HEADING_RE.match(single) and not single.endswith("."):
        return (single.rstrip(":"), 1)

    # 5. Numbered headings (e.g., "1. Introduction", "2.1 Related Work", "II. METHODS")
    num_match = NUMBERED_HEADING_RE.match(single)
    if num_match and not single.endswith("."):
        sec_num, roman, letter_sec, title_part = num_match.groups()
        if sec_num:
            # Avoid matching years like "2024 Summary" or long prose starting with number
            first_int = int(sec_num.split(".")[0])
            if 1 <= first_int <= 30 and len(title_part.split()) <= 12:
                level = min(sec_num.count(".") + 1, 4)
                return (single.rstrip(":"), level)
        elif roman and len(title_part.split()) <= 10:
            return (single.rstrip(":"), 1)
        elif letter_sec and "." in single[:4] and len(title_part.split()) <= 10:
            # e.g., "A. Dataset Statistics" — require dot after letter so prose "A study..." doesn't match
            return (single.rstrip(":"), 2)

    # 6. Bold or noticeably larger short standalone line (not ending with sentence period)
    words = single.split()
    if 1 <= len(words) <= 9 and not single.endswith((".", "?", "!", ";", ",")):
        if not _is_author_or_affiliation_line(single):
            is_larger = (
                body_font_size is not None
                and block.font_size is not None
                and block.font_size >= body_font_size + 1.0
            )
            if (block.is_bold or is_larger) and single[0].isalpha():
                return (single.rstrip(":"), 1)

    return None


def _read_docx_app_and_core_props(zf: zipfile.ZipFile) -> Tuple[Optional[int], Optional[str], List[str], List[str]]:
    """Read real page count from docProps/app.xml and metadata from docProps/core.xml."""
    warnings: List[str] = []
    page_count: Optional[int] = None
    meta_title: Optional[str] = None
    meta_keywords: List[str] = []

    names = set(zf.namelist())
    if "docProps/app.xml" in names:
        try:
            app_root = ET.fromstring(zf.read("docProps/app.xml"))
            for elem in app_root.iter():
                tag_local = elem.tag.rsplit("}", 1)[-1]
                if tag_local == "Pages" and elem.text and elem.text.strip().isdigit():
                    parsed_pages = int(elem.text.strip())
                    if parsed_pages > 0:
                        page_count = parsed_pages
                    break
        except Exception:
            page_count = None

    if page_count is None:
        warnings.append(
            "DOCX page count is absent in docProps/app.xml; page_count left as null rather than estimated."
        )

    if "docProps/core.xml" in names:
        try:
            core_root = ET.fromstring(zf.read("docProps/core.xml"))
            for elem in core_root.iter():
                tag_local = elem.tag.rsplit("}", 1)[-1]
                if tag_local == "title" and elem.text and not _is_generic_or_invalid_title(elem.text):
                    meta_title = _clean_text_line(elem.text)
                elif tag_local == "keywords" and elem.text:
                    meta_keywords = _split_keywords(elem.text)
        except Exception:
            pass

    return page_count, meta_title, meta_keywords, warnings


def _parse_docx_styles_xml(zf: zipfile.ZipFile) -> Tuple[Dict[str, Dict[str, Any]], Optional[str], Optional[float]]:
    """Parse word/styles.xml for docDefaults and named styles (font, size, bold, outlineLvl)."""
    styles: Dict[str, Dict[str, Any]] = {}
    default_font: Optional[str] = None
    default_size_pt: Optional[float] = None

    if "word/styles.xml" not in zf.namelist():
        return styles, default_font, default_size_pt

    try:
        root = ET.fromstring(zf.read("word/styles.xml"))
    except Exception:
        return styles, default_font, default_size_pt

    def _extract_rpr_font_size_bold(rpr_elem: Optional[ET.Element]) -> Tuple[Optional[str], Optional[float], Optional[bool]]:
        if rpr_elem is None:
            return None, None, None
        font_name: Optional[str] = None
        font_pt: Optional[float] = None
        is_bold: Optional[bool] = None
        for child in rpr_elem:
            local = child.tag.rsplit("}", 1)[-1]
            if local == "rFonts":
                for attr in ("ascii", "hAnsi", "cs", "eastAsia"):
                    for k, v in child.attrib.items():
                        if k.rsplit("}", 1)[-1] == attr and v.strip():
                            font_name = v.strip()
                            break
                    if font_name:
                        break
            elif local == "sz":
                for k, v in child.attrib.items():
                    if k.rsplit("}", 1)[-1] == "val" and v.strip().isdigit():
                        font_pt = round(int(v.strip()) / 2.0, 1)
                        break
            elif local == "b":
                val = None
                for k, v in child.attrib.items():
                    if k.rsplit("}", 1)[-1] == "val":
                        val = v.strip().lower()
                is_bold = val not in ("0", "false", "off")
        return font_name, font_pt, is_bold

    for elem in root:
        local = elem.tag.rsplit("}", 1)[-1]
        if local == "docDefaults":
            for sub in elem.iter():
                if sub.tag.rsplit("}", 1)[-1] == "rPr":
                    fn, fp, _ = _extract_rpr_font_size_bold(sub)
                    if fn:
                        default_font = fn
                    if fp:
                        default_size_pt = fp
        elif local == "style":
            style_id = None
            for k, v in elem.attrib.items():
                if k.rsplit("}", 1)[-1] == "styleId":
                    style_id = v
                    break
            if not style_id:
                continue
            style_name = style_id
            based_on = None
            outline_lvl = None
            rpr_elem = None
            for child in elem:
                c_local = child.tag.rsplit("}", 1)[-1]
                if c_local == "name":
                    for k, v in child.attrib.items():
                        if k.rsplit("}", 1)[-1] == "val":
                            style_name = v
                elif c_local == "basedOn":
                    for k, v in child.attrib.items():
                        if k.rsplit("}", 1)[-1] == "val":
                            based_on = v
                elif c_local == "pPr":
                    for pchild in child:
                        if pchild.tag.rsplit("}", 1)[-1] == "outlineLvl":
                            for k, v in pchild.attrib.items():
                                if k.rsplit("}", 1)[-1] == "val" and v.strip().isdigit():
                                    outline_lvl = int(v.strip()) + 1
                elif c_local == "rPr":
                    rpr_elem = child
            fn, fp, bold = _extract_rpr_font_size_bold(rpr_elem)
            styles[style_id] = {
                "name": style_name,
                "based_on": based_on,
                "outline_lvl": outline_lvl,
                "font_name": fn,
                "font_size_pt": fp,
                "is_bold": bold,
            }

    # Resolve Normal style fallback if docDefaults didn't specify
    normal = styles.get("Normal")
    if normal:
        if default_font is None and normal.get("font_name"):
            default_font = normal["font_name"]
        if default_size_pt is None and normal.get("font_size_pt"):
            default_size_pt = normal["font_size_pt"]

    return styles, default_font, default_size_pt


def _resolve_style_attr(styles: Dict[str, Dict[str, Any]], style_id: Optional[str], key: str) -> Any:
    visited = set()
    cur = style_id
    while cur and cur not in visited and cur in styles:
        visited.add(cur)
        val = styles[cur].get(key)
        if val is not None:
            return val
        cur = styles[cur].get("based_on")
    return None


def _heading_level_from_style_name(style_name: Optional[str]) -> Optional[int]:
    if not style_name:
        return None
    low = style_name.strip().lower()
    if low == "title":
        return None  # Handled separately as is_title_style
    m = re.match(r"^heading\s*(\d+)$", low)
    if m:
        return int(m.group(1))
    return None


def _extract_docx_xml_fallback(
    doc_xml_bytes: bytes,
    styles_map: Dict[str, Dict[str, Any]],
    default_font: Optional[str],
    default_size_pt: Optional[float],
) -> Tuple[List[_Block], Dict[str, Any], Counter[str], Counter[float], int, int]:
    """Parse word/document.xml using Python's stdlib ElementTree when python-docx is unavailable."""
    root = ET.fromstring(doc_xml_bytes)
    blocks: List[_Block] = []
    font_votes: Counter[str] = Counter()
    size_votes: Counter[float] = Counter()
    structural_table_count = 0
    embedded_image_count = 0

    layout: Dict[str, Any] = {
        "page_width_in": None,
        "page_height_in": None,
        "margin_top_in": None,
        "margin_bottom_in": None,
        "margin_left_in": None,
        "margin_right_in": None,
        "primary_font": None,
        "font_size_pt": None,
    }

    def _attr_val(elem: ET.Element, attr_local: str) -> Optional[str]:
        for k, v in elem.attrib.items():
            if k.rsplit("}", 1)[-1] == attr_local:
                return v
        return None

    # Extract sectPr geometry (page size + margins in twips: 1440 twips = 1 inch)
    for elem in root.iter():
        local = elem.tag.rsplit("}", 1)[-1]
        if local == "pgSz":
            w_str = _attr_val(elem, "w")
            h_str = _attr_val(elem, "h")
            if w_str and w_str.isdigit():
                layout["page_width_in"] = round(int(w_str) / 1440.0, 2)
            if h_str and h_str.isdigit():
                layout["page_height_in"] = round(int(h_str) / 1440.0, 2)
        elif local == "pgMar":
            for xml_attr, out_key in (
                ("top", "margin_top_in"),
                ("bottom", "margin_bottom_in"),
                ("left", "margin_left_in"),
                ("right", "margin_right_in"),
            ):
                v_str = _attr_val(elem, xml_attr)
                if v_str and v_str.lstrip("-").isdigit():
                    layout[out_key] = round(int(v_str) / 1440.0, 2)

    def _parse_xml_paragraph(p_elem: ET.Element) -> Tuple[str, Optional[str], Optional[int], bool, Optional[float]]:
        nonlocal embedded_image_count
        style_id = None
        outline_lvl = None
        parts: List[str] = []
        bold_chars = 0
        total_chars = 0
        para_size: Optional[float] = None

        for child in p_elem:
            c_local = child.tag.rsplit("}", 1)[-1]
            if c_local == "pPr":
                for pchild in child:
                    pc_local = pchild.tag.rsplit("}", 1)[-1]
                    if pc_local == "pStyle":
                        style_id = _attr_val(pchild, "val")
                    elif pc_local == "outlineLvl":
                        val = _attr_val(pchild, "val")
                        if val and val.isdigit():
                            outline_lvl = int(val) + 1
            elif c_local == "r":
                r_font = None
                r_size = None
                r_bold: Optional[bool] = None
                r_text_parts: List[str] = []
                for rchild in child:
                    rc_local = rchild.tag.rsplit("}", 1)[-1]
                    if rc_local == "rPr":
                        for rpr in rchild:
                            rp_local = rpr.tag.rsplit("}", 1)[-1]
                            if rp_local == "rFonts":
                                for a in ("ascii", "hAnsi", "cs", "eastAsia"):
                                    fv = _attr_val(rpr, a)
                                    if fv:
                                        r_font = fv
                                        break
                            elif rp_local == "sz":
                                sv = _attr_val(rpr, "val")
                                if sv and sv.isdigit():
                                    r_size = round(int(sv) / 2.0, 1)
                            elif rp_local == "b":
                                bv = _attr_val(rpr, "val")
                                r_bold = (bv or "").lower() not in ("0", "false", "off")
                    elif rc_local == "t" and rchild.text:
                        r_text_parts.append(rchild.text)
                    elif rc_local == "tab":
                        r_text_parts.append(" ")
                    elif rc_local == "br":
                        r_text_parts.append("\n")
                    elif rc_local in ("drawing", "pict"):
                        embedded_image_count += 1
                r_text = "".join(r_text_parts)
                parts.append(r_text)
                stripped = r_text.strip()
                if stripped:
                    w = len(stripped)
                    total_chars += w
                    eff_font = r_font or _resolve_style_attr(styles_map, style_id, "font_name") or default_font
                    eff_size = r_size or _resolve_style_attr(styles_map, style_id, "font_size_pt") or default_size_pt
                    if eff_font:
                        font_votes[eff_font] += w
                    if eff_size:
                        size_votes[eff_size] += w
                        if para_size is None:
                            para_size = eff_size
                    eff_bold = r_bold if r_bold is not None else bool(_resolve_style_attr(styles_map, style_id, "is_bold"))
                    if eff_bold:
                        bold_chars += w
            else:
                for sub in child.iter():
                    sl = sub.tag.rsplit("}", 1)[-1]
                    if sl == "t" and sub.text:
                        parts.append(sub.text)
                    elif sl in ("drawing", "pict"):
                        embedded_image_count += 1

        text = "".join(parts)
        is_bold = total_chars > 0 and bold_chars >= total_chars * 0.7
        return text, style_id, outline_lvl, is_bold, para_size

    body = next((elem for elem in root if elem.tag.rsplit("}", 1)[-1] == "body"), root)

    for child in body:
        local = child.tag.rsplit("}", 1)[-1]
        if local == "p":
            text, style_id, outline_lvl, is_bold, para_size = _parse_xml_paragraph(child)
            if text.strip():
                style_name = _resolve_style_attr(styles_map, style_id, "name") or style_id
                is_title_style = bool(style_name and style_name.strip().lower() == "title")
                h_level = _heading_level_from_style_name(style_name)
                if h_level is None and not is_title_style:
                    h_level = outline_lvl or _resolve_style_attr(styles_map, style_id, "outline_lvl")
                blocks.append(
                    _Block(
                        text=text,
                        heading_level=h_level,
                        is_title_style=is_title_style,
                        font_size=para_size,
                        is_bold=is_bold,
                        is_table_cell=False,
                    )
                )
        elif local == "tbl":
            structural_table_count += 1
            row_texts = []
            for tr in child:
                if tr.tag.rsplit("}", 1)[-1] == "tr":
                    cell_texts = []
                    for tc in tr:
                        if tc.tag.rsplit("}", 1)[-1] == "tc":
                            cp_texts = []
                            for p_el in tc:
                                if p_el.tag.rsplit("}", 1)[-1] == "p":
                                    pt, _, _, _, _ = _parse_xml_paragraph(p_el)
                                    if pt.strip():
                                        cp_texts.append(_clean_text_line(pt))
                            if cp_texts:
                                cell_texts.append(" ".join(cp_texts))
                    if cell_texts:
                        row_texts.append(" | ".join(cell_texts))
            if row_texts:
                blocks.append(_Block(text="\n".join(row_texts), is_table_cell=True))

    return blocks, layout, font_votes, size_votes, structural_table_count, embedded_image_count


def _extract_docx(file_path: str) -> Dict[str, Any]:
    """
    Extract structured blocks, tables, images, page count, and layout info from .docx.
    Uses python-docx when installed, falling back gracefully to stdlib zipfile XML parsing.
    """
    if not zipfile.is_zipfile(file_path):
        raise ValueError(f"File is not a valid zip archive / docx: {file_path}")

    try:
        with zipfile.ZipFile(file_path, "r") as zf:
            if "word/document.xml" not in zf.namelist():
                raise ValueError("Invalid DOCX format: word/document.xml missing")
            page_count, meta_title, meta_keywords, warnings = _read_docx_app_and_core_props(zf)
            styles_map, default_font, default_size_pt = _parse_docx_styles_xml(zf)
            doc_xml_bytes = zf.read("word/document.xml")
    except zipfile.BadZipFile as exc:
        raise ValueError(f"File is not a valid zip archive / docx: {file_path}") from exc

    font_votes: Counter[str] = Counter()
    size_votes: Counter[float] = Counter()
    blocks: List[_Block] = []
    structural_table_count = 0
    embedded_image_count = 0

    try:
        docx_mod = _import_python_docx()
        document = docx_mod.Document(file_path)
        extraction_method = "python-docx"

        # Page dimensions & margins from first section
        layout: Dict[str, Any] = {
            "page_width_in": None,
            "page_height_in": None,
            "margin_top_in": None,
            "margin_bottom_in": None,
            "margin_left_in": None,
            "margin_right_in": None,
            "primary_font": None,
            "font_size_pt": None,
        }
        if document.sections:
            sec = document.sections[0]
            if sec.page_width is not None:
                layout["page_width_in"] = round(float(sec.page_width.inches), 2)
            if sec.page_height is not None:
                layout["page_height_in"] = round(float(sec.page_height.inches), 2)
            if sec.top_margin is not None:
                layout["margin_top_in"] = round(float(sec.top_margin.inches), 2)
            if sec.bottom_margin is not None:
                layout["margin_bottom_in"] = round(float(sec.bottom_margin.inches), 2)
            if sec.left_margin is not None:
                layout["margin_left_in"] = round(float(sec.left_margin.inches), 2)
            if sec.right_margin is not None:
                layout["margin_right_in"] = round(float(sec.right_margin.inches), 2)

        # Build lookup from underlying XML elements to python-docx wrappers
        para_by_elem = {p._element: p for p in document.paragraphs}
        table_by_elem = {t._element: t for t in document.tables}

        for child in document.element.body:
            local_tag = child.tag.rsplit("}", 1)[-1]
            if local_tag == "p" and child in para_by_elem:
                p = para_by_elem[child]
                # Count embedded drawings/picts inside paragraph
                for sub in child.iter():
                    sub_tag = sub.tag.rsplit("}", 1)[-1]
                    if sub_tag in ("drawing", "pict"):
                        embedded_image_count += 1

                text = p.text or ""
                style_name = p.style.name if p.style is not None else None
                style_id = p.style.style_id if p.style is not None else None
                is_title_style = bool(style_name and style_name.strip().lower() == "title")
                h_level = _heading_level_from_style_name(style_name)
                if h_level is None and not is_title_style:
                    h_level = _resolve_style_attr(styles_map, style_id, "outline_lvl")
                if h_level is None and not is_title_style:
                    for sub in child.iter():
                        if sub.tag.rsplit("}", 1)[-1] == "outlineLvl":
                            for k, v in sub.attrib.items():
                                if k.rsplit("}", 1)[-1] == "val" and v.strip().isdigit():
                                    h_level = int(v.strip()) + 1
                                    break

                # Tally font / size / bold across runs
                bold_chars = 0
                total_chars = 0
                para_font_size: Optional[float] = None
                style_font = (
                    p.style.font.name if p.style is not None and p.style.font is not None else None
                ) or _resolve_style_attr(styles_map, style_id, "font_name") or default_font
                style_size = (
                    round(float(p.style.font.size.pt), 1)
                    if p.style is not None and p.style.font is not None and p.style.font.size is not None
                    else None
                ) or _resolve_style_attr(styles_map, style_id, "font_size_pt") or default_size_pt
                style_bold = (
                    bool(p.style.font.bold)
                    if p.style is not None and p.style.font is not None and p.style.font.bold is not None
                    else bool(_resolve_style_attr(styles_map, style_id, "is_bold"))
                )

                for run in p.runs:
                    r_text = (run.text or "").strip()
                    if not r_text:
                        continue
                    weight = len(r_text)
                    total_chars += weight
                    r_font = (run.font.name if run.font is not None else None) or style_font
                    r_size = (
                        round(float(run.font.size.pt), 1)
                        if run.font is not None and run.font.size is not None
                        else style_size
                    )
                    if r_font:
                        font_votes[r_font] += weight
                    if r_size:
                        size_votes[r_size] += weight
                        if para_font_size is None:
                            para_font_size = r_size
                    r_bold = run.bold if run.bold is not None else style_bold
                    if r_bold:
                        bold_chars += weight

                is_bold = (total_chars > 0 and bold_chars >= total_chars * 0.7) or (
                    total_chars == 0 and style_bold
                )
                if text.strip():
                    blocks.append(
                        _Block(
                            text=text,
                            heading_level=h_level,
                            is_title_style=is_title_style,
                            font_size=para_font_size or style_size,
                            is_bold=is_bold,
                            is_table_cell=False,
                        )
                    )
            elif local_tag == "tbl" and child in table_by_elem:
                structural_table_count += 1
                tbl = table_by_elem[child]
                row_texts: List[str] = []
                for row in tbl.rows:
                    cells = [_clean_text_line(cell.text) for cell in row.cells]
                    row_str = " | ".join(c for c in cells if c)
                    if row_str:
                        row_texts.append(row_str)
                if row_texts:
                    blocks.append(
                        _Block(
                            text="\n".join(row_texts),
                            is_table_cell=True,
                        )
                    )

    except ImportError:
        extraction_method = "docx_zip_xml_fallback"
        warnings.append("python-docx is unavailable; extracted DOCX using stdlib XML fallback.")
    except KeyError as exc:
        extraction_method = "docx_zip_xml_fallback"
        warnings.append(f"python-docx failed on optional package part ({exc}); extracted DOCX using stdlib XML fallback.")

    if extraction_method == "docx_zip_xml_fallback":
        (
            blocks,
            layout,
            font_votes,
            size_votes,
            structural_table_count,
            embedded_image_count,
        ) = _extract_docx_xml_fallback(doc_xml_bytes, styles_map, default_font, default_size_pt)

    if font_votes:
        layout["primary_font"] = font_votes.most_common(1)[0][0]
    elif default_font:
        layout["primary_font"] = default_font

    if size_votes:
        layout["font_size_pt"] = size_votes.most_common(1)[0][0]
    elif default_size_pt:
        layout["font_size_pt"] = default_size_pt

    return {
        "blocks": blocks,
        "page_count": page_count,
        "meta_title": meta_title,
        "meta_keywords": meta_keywords,
        "docx_layout": layout,
        "structural_table_count": structural_table_count,
        "embedded_image_count": embedded_image_count,
        "extraction_method": extraction_method,
        "requires_ocr": False,
        "warnings": warnings,
    }


def _extract_pdf(file_path: str) -> Dict[str, Any]:
    """
    Extract text blocks, real page count, title/font cues, and image counts from .pdf.
    Prefers PyMuPDF, falling back cleanly to pypdf or minimal binary stream extraction.
    """
    _verify_pdf_header(file_path)
    warnings: List[str] = []
    blocks: List[_Block] = []
    page_count: Optional[int] = None
    meta_title: Optional[str] = None
    meta_keywords: List[str] = []
    embedded_image_count = 0

    try:
        pymupdf_mod, extraction_method = _import_pymupdf()
        doc = pymupdf_mod.open(file_path)
        try:
            if getattr(doc, "needs_pass", False):
                raise ValueError("PDF is encrypted / password-protected and cannot be extracted without a password.")
            page_count = len(doc)
            raw_meta = getattr(doc, "metadata", None) or {}
            if isinstance(raw_meta, dict):
                t_cand = raw_meta.get("title")
                if t_cand and not _is_generic_or_invalid_title(t_cand):
                    meta_title = _clean_text_line(t_cand)
                kw_cand = raw_meta.get("keywords")
                if kw_cand:
                    meta_keywords = _split_keywords(kw_cand)

            # Track unique large image xrefs to avoid double counting repeated header logos
            xref_pages: Dict[int, int] = {}
            meaningful_xrefs: set[int] = set()

            for page_idx, page in enumerate(doc, start=1):
                try:
                    img_infos = page.get_image_info(xrefs=True)
                except Exception:
                    img_infos = []

                if img_infos:
                    for info in img_infos:
                        xref = info.get("xref", 0)
                        w = info.get("width", 0) or 0
                        h = info.get("height", 0) or 0
                        if (w == 0 and h == 0) or (w >= 40 and h >= 40):
                            if xref:
                                xref_pages[xref] = xref_pages.get(xref, 0) + 1
                                meaningful_xrefs.add(xref)
                            else:
                                embedded_image_count += 1
                else:
                    for img in page.get_images(full=False):
                        xref = img[0] if img else 0
                        if xref:
                            xref_pages[xref] = xref_pages.get(xref, 0) + 1
                            meaningful_xrefs.add(xref)

                # Extract structured text spans so font size & bold cues aid heading/title detection
                page_rect_height = float(getattr(page.rect, "height", 792.0) or 792.0)
                page_dict = page.get_text("dict")
                if isinstance(page_dict, dict) and page_dict.get("blocks"):
                    for b in page_dict["blocks"]:
                        if b.get("type") != 0:
                            continue
                        for line in b.get("lines", []):
                            spans = line.get("spans", [])
                            if not spans:
                                continue
                            line_text = "".join(s.get("text", "") for s in spans)
                            if not line_text.strip():
                                continue
                            max_sz = max(float(s.get("size", 0.0) or 0.0) for s in spans)
                            bold_chars = sum(
                                len(s.get("text", "").strip())
                                for s in spans
                                if (int(s.get("flags", 0)) & 16) or "bold" in str(s.get("font", "")).lower()
                            )
                            total_chars = sum(len(s.get("text", "").strip()) for s in spans)
                            is_bold = total_chars > 0 and bold_chars >= total_chars * 0.7
                            bbox = line.get("bbox") or b.get("bbox") or (0, 0, 0, 0)
                            in_top = page_idx == 1 and float(bbox[1]) <= page_rect_height * 0.65
                            blocks.append(
                                _Block(
                                    text=line_text,
                                    font_size=round(max_sz, 1) if max_sz > 0 else None,
                                    is_bold=is_bold,
                                    page_number=page_idx,
                                    in_top_region=in_top,
                                )
                            )
                else:
                    txt = page.get_text("text") or ""
                    for ln in txt.splitlines():
                        if ln.strip():
                            blocks.append(_Block(text=ln, page_number=page_idx))

            # Filter out repeated header/footer logo xrefs appearing on >50% of pages when >=3 pages
            for xref in meaningful_xrefs:
                if page_count >= 3 and xref_pages.get(xref, 0) > page_count * 0.5:
                    continue
                embedded_image_count += 1
        finally:
            doc.close()

    except ImportError:
        try:
            PdfReader = _import_pypdf()
            extraction_method = "pypdf_fallback"
            warnings.append("PyMuPDF is unavailable; extracted PDF using pypdf fallback.")
            reader = PdfReader(file_path)
            if getattr(reader, "is_encrypted", False):
                try:
                    reader.decrypt("")
                except Exception as exc:
                    raise ValueError("PDF is encrypted / password-protected.") from exc
            page_count = len(reader.pages)
            meta = getattr(reader, "metadata", None)
            if meta:
                t_cand = meta.get("/Title") if hasattr(meta, "get") else getattr(meta, "title", None)
                if t_cand and not _is_generic_or_invalid_title(str(t_cand)):
                    meta_title = _clean_text_line(str(t_cand))
                kw_cand = meta.get("/Keywords") if hasattr(meta, "get") else None
                if kw_cand:
                    meta_keywords = _split_keywords(str(kw_cand))
            for page_idx, page in enumerate(reader.pages, start=1):
                txt = page.extract_text() or ""
                for ln in txt.splitlines():
                    if ln.strip():
                        blocks.append(_Block(text=ln, page_number=page_idx))
        except ImportError:
            extraction_method = "pdf_stream_fallback"
            warnings.append(
                "PyMuPDF and pypdf are unavailable; using basic PDF stream fallback and page_count is unknown."
            )
            with open(file_path, "rb") as f:
                content = f.read()
            matches = re.findall(rb"\((.*?)\)\s*Tj", content)
            if matches:
                decoded = " ".join(m.decode("latin1", errors="ignore") for m in matches)
            else:
                decoded = ""
            for ln in decoded.splitlines():
                if ln.strip():
                    blocks.append(_Block(text=ln))

    # Determine requires_ocr ONLY when PDF has real pages with almost zero extractable text
    joined_text = "\n".join(b.text for b in blocks)
    alnum_chars = sum(1 for ch in joined_text if ch.isalnum())
    word_count = len(joined_text.split())
    requires_ocr = bool(
        page_count is not None
        and page_count > 0
        and (
            alnum_chars < 20
            or word_count < 8
            or (page_count >= 2 and (alnum_chars / page_count) < 20 and word_count < 25)
        )
    )
    if requires_ocr:
        warnings.append(
            f"PDF has {page_count} page(s) with almost zero extractable text; OCR is required before full manuscript review."
        )

    return {
        "blocks": blocks,
        "page_count": page_count,
        "meta_title": meta_title,
        "meta_keywords": meta_keywords,
        "docx_layout": None,
        "structural_table_count": 0,
        "embedded_image_count": embedded_image_count,
        "extraction_method": extraction_method,
        "requires_ocr": requires_ocr,
        "warnings": warnings,
    }


def _extract_plain_text(file_path: str) -> Dict[str, Any]:
    """Extract line/paragraph blocks from .txt or .md manuscripts."""
    raw_text = ""
    warnings: List[str] = []
    used_fallback_encoding = False
    for enc in ("utf-8", "utf-8-sig", "latin1", "cp1252"):
        try:
            with open(file_path, "r", encoding=enc) as f:
                raw_text = f.read()
            used_fallback_encoding = enc not in ("utf-8", "utf-8-sig")
            break
        except (UnicodeDecodeError, LookupError):
            continue

    if used_fallback_encoding:
        warnings.append("Decoded text using legacy fallback encoding; non-ASCII characters may be imprecise.")

    lines = raw_text.splitlines()
    blocks: List[_Block] = []
    md_table_count = 0
    in_md_table = False

    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            in_md_table = False
            i += 1
            continue

        # Detect Setext underline (==== for H1, ---- for H2)
        if i + 1 < len(lines):
            nxt = lines[i + 1].strip()
            if len(nxt) >= 3 and set(nxt) == {"="}:
                blocks.append(_Block(text=stripped, heading_level=1, is_title_style=(len(blocks) == 0)))
                i += 2
                continue
            if len(nxt) >= 3 and set(nxt) == {"-"}:
                blocks.append(_Block(text=stripped, heading_level=2))
                i += 2
                continue

        # Detect Markdown pipe tables
        if stripped.startswith("|") and "|" in stripped[1:]:
            if not in_md_table and i + 1 < len(lines) and re.match(r"^\|?[\s:\-|]+\|[\s:\-|]*$", lines[i + 1].strip()):
                md_table_count += 1
                in_md_table = True
            blocks.append(_Block(text=stripped, is_table_cell=True))
            i += 1
            continue

        in_md_table = False
        # Skip pure ASCII table border rows like +----+----+
        if re.match(r"^\+[-+=+]+\+$", stripped):
            i += 1
            continue

        md_match = MD_HEADING_RE.match(stripped)
        if md_match:
            lvl = min(len(md_match.group(1)), 6)
            blocks.append(_Block(text=stripped, heading_level=lvl, is_title_style=(lvl == 1 and len(blocks) == 0)))
            i += 1
            continue

        blocks.append(_Block(text=stripped))
        i += 1

    return {
        "blocks": blocks,
        "page_count": None,
        "meta_title": None,
        "meta_keywords": [],
        "docx_layout": None,
        "structural_table_count": md_table_count,
        "embedded_image_count": 0,
        "extraction_method": "plain_text",
        "requires_ocr": False,
        "warnings": warnings,
    }


def _split_keywords(raw: str) -> List[str]:
    cleaned = _clean_text_line(raw).rstrip(".")
    if not cleaned:
        return []
    sep = ";" if ";" in cleaned else ("," if "," in cleaned else ("·" if "·" in cleaned else "•"))
    items = [p.strip(" .;\t\n") for p in cleaned.split(sep)]
    out: List[str] = []
    seen = set()
    for item in items:
        if not item or len(item) > 80:
            continue
        key = item.lower()
        if key not in seen:
            seen.add(key)
            out.append(item)
    return out


def _estimate_body_font_size(blocks: List[_Block]) -> Optional[float]:
    votes: Counter[float] = Counter()
    for b in blocks:
        if b.font_size and not b.is_table_cell and len(b.text.strip()) >= 20:
            votes[b.font_size] += len(b.text.strip())
    if not votes:
        return None
    return votes.most_common(1)[0][0]


def _extract_title(
    blocks: List[_Block],
    body_font_size: Optional[float],
    meta_title: Optional[str],
) -> Tuple[Optional[str], set[int]]:
    # 1. Explicit Title style (DOCX Title style or Markdown top H1/Setext H1 before body)
    for idx, b in enumerate(blocks[:6]):
        if b.is_title_style and not b.is_table_cell:
            cand = _clean_text_line(re.sub(r"^#+\s+", "", b.text))
            if not _is_generic_or_invalid_title(cand) and not _is_author_or_affiliation_line(cand):
                return cand, {idx}

    # 2. Largest font block in top region of PDF page 1
    if body_font_size is not None:
        top_blocks = [
            (idx, b)
            for idx, b in enumerate(blocks[:25])
            if b.in_top_region and b.font_size is not None and b.font_size >= body_font_size + 1.5
        ]
        if top_blocks:
            max_sz = max(b.font_size for _, b in top_blocks if b.font_size is not None)
            title_parts: List[str] = []
            consumed: set[int] = set()
            for idx, b in top_blocks:
                if b.font_size is not None and abs(b.font_size - max_sz) <= 0.6:
                    cand_part = _clean_text_line(b.text)
                    if not _is_generic_or_invalid_title(cand_part) and not _is_author_or_affiliation_line(cand_part):
                        title_parts.append(cand_part)
                        consumed.add(idx)
                elif title_parts:
                    break
            joined = _clean_text_line(" ".join(title_parts))
            if not _is_generic_or_invalid_title(joined):
                return joined, consumed

    # 3. First non-generic opening line before Abstract / numbered section heading
    for idx, b in enumerate(blocks[:8]):
        if b.is_table_cell:
            continue
        raw = _clean_text_line(re.sub(r"^#+\s+", "", b.text))
        if not raw:
            continue
        low = raw.lower().rstrip(":.")
        if low in STANDARD_SECTION_HEADINGS or ABSTRACT_INLINE_RE.match(raw) or NUMBERED_HEADING_RE.match(raw):
            # Reached a body/abstract section before seeing any title -> no title in body
            break
        if _is_author_or_affiliation_line(raw):
            continue
        if FIGURE_CAPTION_RE.match(raw) or TABLE_CAPTION_RE.match(raw):
            continue
        # Avoid mistaking full prose paragraph (e.g., 4+ sentences) for a title
        if len(raw.split()) > 35 or raw.count(". ") >= 2:
            continue
        if not _is_generic_or_invalid_title(raw):
            return raw, {idx}

    # 4. Document metadata title fallback (if non-generic)
    if meta_title and not _is_generic_or_invalid_title(meta_title):
        return meta_title, set()

    return None, set()


def _parse_references(ref_blocks: List[_Block]) -> Tuple[int, List[str], str]:
    """
    Parse individual reference entries from the References section and infer style.
    Returns (reference_count, sample_references, ref_list_style).
    """
    lines: List[str] = []
    for b in ref_blocks:
        if b.is_table_cell:
            continue
        for ln in b.text.splitlines():
            clean = _clean_text_line(ln)
            if not clean:
                continue
            # Ignore standalone PDF page footers like "Page 3 of 3"
            if re.match(r"^page\s+\d+(?:\s+of\s+\d+)?$", clean, re.IGNORECASE):
                continue
            lines.append(clean)

    if not lines:
        return 0, [], "unknown"

    joined_lines = "\n".join(lines)
    has_bracket_entries = bool(re.search(r"(?m)^\[\d{1,3}\]\s+", joined_lines))
    has_numbered_dot_entries = bool(re.search(r"(?m)^1\.\s+[A-Z]", joined_lines))

    entries: List[str] = []
    ref_style = "unknown"

    if has_bracket_entries:
        ref_style = "numeric_bracket"
        current = ""
        for ln in lines:
            if re.match(r"^\[\d{1,3}\]\s+", ln):
                if current:
                    entries.append(current)
                current = ln
            elif current:
                current = f"{current} {ln}"
        if current:
            entries.append(current)
    elif has_numbered_dot_entries:
        ref_style = "numeric_bracket"
        current = ""
        for ln in lines:
            m = re.match(r"^(\d{1,3})\.\s+(.+)$", ln)
            if m and not re.match(r"^(?:19|20)\d{2}\.", ln):
                if current:
                    entries.append(current)
                current = ln
            elif current:
                current = f"{current} {ln}"
        if current:
            entries.append(current)
    else:
        # Unnumbered author-year reference entries (paragraph-based or line-wrapped)
        ref_style = "author_year"
        author_start_re = re.compile(r"^[A-Z][A-Za-z\u00C0-\u024F'’\-]+,\s+[A-Z]")
        for b in ref_blocks:
            clean = _clean_text_line(b.text)
            if not clean:
                continue
            if len(b.text.splitlines()) == 1 and entries:
                if author_start_re.match(clean):
                    entries.append(clean)
                    continue
                if not re.search(r"\((?:19|20)\d{2}[a-z]?\)", entries[-1]) or clean[0].islower() or clean.startswith(("pp.", "vol.", "doi", "http")):
                    entries[-1] = f"{entries[-1]} {clean}"
                    continue
            if re.search(r"(?:19|20)\d{2}", clean) or "doi" in clean.lower() or "http" in clean.lower():
                entries.append(clean)
            elif entries:
                entries[-1] = f"{entries[-1]} {clean}"

    return len(entries), entries[:5], ref_style


def _detect_citation_style(body_text: str, ref_list_style: str) -> str:
    numeric_hits = len(NUMERIC_BRACKET_CITE_RE.findall(body_text))
    author_year_hits = len(AUTHOR_YEAR_PAREN_RE.findall(body_text)) + len(
        AUTHOR_YEAR_NARRATIVE_RE.findall(body_text)
    )

    if numeric_hits >= 1 and numeric_hits > author_year_hits:
        return "numeric_bracket"
    if author_year_hits >= 1 and author_year_hits > numeric_hits:
        return "author_year"
    if numeric_hits >= 1 and numeric_hits == author_year_hits:
        return ref_list_style if ref_list_style != "unknown" else "numeric_bracket"
    if ref_list_style in ("numeric_bracket", "author_year"):
        return ref_list_style
    return "unknown"


def _detect_declarations(
    sections_content: List[Tuple[str, str]],
    full_text: str,
) -> Dict[str, Dict[str, Any]]:
    results: Dict[str, Dict[str, Any]] = {}
    # Join soft line wraps (common in PDF line extraction) before sentence segmentation
    unwrapped = re.sub(r"(?<![.!?:])\n+(?=[a-z0-9(\",])", " ", full_text)
    unwrapped = re.sub(r"\n{2,}", "\n", unwrapped)
    sentences = re.split(r"(?<=[.!?])\s+|\n+", unwrapped)

    for key, spec in DECLARATION_PATTERNS.items():
        heading_re = spec["heading_re"]
        text_re = spec["text_re"]
        matched_snippet: Optional[str] = None

        # 1. Check dedicated section headings first
        for heading, body in sections_content:
            if heading_re.match(heading.strip()):
                snippet_src = body.strip() or heading.strip()
                matched_snippet = _truncate_snippet(snippet_src)
                break

        # 2. Otherwise search sentence-by-sentence for verbatim evidence
        if matched_snippet is None:
            for sent in sentences:
                clean_s = _clean_text_line(sent)
                if not clean_s or len(clean_s) < 8:
                    continue
                if text_re.search(clean_s):
                    matched_snippet = _truncate_snippet(clean_s)
                    break

        results[key] = {
            "detected": matched_snippet is not None,
            "snippet": matched_snippet,
        }

    return results


def _analyze_blocks(extracted: Dict[str, Any]) -> Dict[str, Any]:
    blocks: List[_Block] = extracted["blocks"]
    body_font_size = _estimate_body_font_size(blocks)
    title, title_block_indices = _extract_title(blocks, body_font_size, extracted.get("meta_title"))

    # Build raw_text (preserving paragraph separation; capped safely)
    raw_text_full = "\n\n".join(b.text.strip() for b in blocks if b.text.strip())
    warnings: List[str] = list(extracted.get("warnings") or [])
    if len(raw_text_full) > MAX_RAW_TEXT_CHARS:
        raw_text = raw_text_full[:MAX_RAW_TEXT_CHARS]
        warnings.append(f"Extracted raw_text truncated to {MAX_RAW_TEXT_CHARS} characters.")
    else:
        raw_text = raw_text_full

    total_word_count = len(raw_text_full.split())
    char_count = len(raw_text_full)
    if raw_text_full.count("\ufffd") >= 5:
        warnings.append("Document contains repeated replacement characters; text encoding may be corrupted.")

    # Walk blocks to partition sections, extract abstract, keywords, references, figures, tables
    sections_raw: List[Dict[str, Any]] = []
    current_heading: Optional[str] = None
    current_level: int = 1
    current_blocks: List[_Block] = []

    abstract_parts: List[str] = []
    in_abstract = False
    keywords: List[str] = []
    in_keywords_section = False

    figure_ids: set[str] = set()
    table_ids: set[str] = set()

    for idx, b in enumerate(blocks):
        clean_line = _clean_text_line(b.text)
        if not clean_line:
            continue

        # Count figure/table captions regardless of section
        fig_m = FIGURE_CAPTION_RE.match(clean_line)
        if fig_m and not b.is_table_cell:
            figure_ids.add(fig_m.group(1).upper())
        tbl_m = TABLE_CAPTION_RE.match(clean_line)
        if tbl_m and not b.is_table_cell:
            table_ids.add(tbl_m.group(1).upper())

        # Skip blocks consumed as the manuscript title so they aren't recorded as sections
        if idx in title_block_indices:
            continue

        # Inline Keywords line ("Keywords: ...")
        kw_inline = KEYWORDS_INLINE_RE.match(clean_line)
        if kw_inline and not b.is_table_cell:
            if in_abstract:
                in_abstract = False
            if not keywords:
                keywords = _split_keywords(kw_inline.group(1))
            if current_heading is not None:
                current_blocks.append(b)
            continue

        if KEYWORDS_HEADING_RE.match(clean_line) and not b.is_table_cell:
            in_abstract = False
            in_keywords_section = True
            continue

        if in_keywords_section and not b.is_table_cell:
            heading_check = _detect_heading(b, body_font_size)
            if heading_check is None:
                if not keywords:
                    keywords = _split_keywords(clean_line)
                in_keywords_section = False
                continue
            in_keywords_section = False

        # Inline Abstract ("Abstract: ...")
        abs_inline = ABSTRACT_INLINE_RE.match(clean_line)
        if abs_inline and not b.is_table_cell:
            if current_heading is not None:
                sections_raw.append(
                    {
                        "heading": current_heading,
                        "level": current_level,
                        "blocks": current_blocks,
                    }
                )
            current_heading = "Abstract"
            current_level = 1
            inline_body = abs_inline.group(1).strip()
            current_blocks = [_Block(text=inline_body)] if inline_body else []
            if inline_body:
                abstract_parts.append(inline_body)
            in_abstract = True
            continue

        detected = _detect_heading(b, body_font_size)
        if detected is not None:
            heading_text, heading_level = detected
            if current_heading is not None:
                sections_raw.append(
                    {
                        "heading": current_heading,
                        "level": current_level,
                        "blocks": current_blocks,
                    }
                )
            current_heading = heading_text
            current_level = heading_level
            current_blocks = []
            in_abstract = heading_text.strip().lower() == "abstract"
            continue

        if in_abstract and not b.is_table_cell:
            abstract_parts.append(b.text.strip())

        if current_heading is not None:
            current_blocks.append(b)

    if current_heading is not None:
        sections_raw.append(
            {
                "heading": current_heading,
                "level": current_level,
                "blocks": current_blocks,
            }
        )

    if not keywords and extracted.get("meta_keywords"):
        keywords = list(extracted["meta_keywords"])

    if abstract_parts:
        if extracted.get("extraction_method", "").startswith(("pymupdf", "pypdf", "pdf_")):
            # PDF lines inside abstract are wrapped lines; join cleanly into prose
            merged_abs: List[str] = []
            for part in abstract_parts:
                clean_p = _clean_text_line(part)
                if not clean_p or re.match(r"^page\s+\d+(?:\s+of\s+\d+)?$", clean_p, re.IGNORECASE):
                    continue
                if merged_abs and not merged_abs[-1].endswith((".", "!", "?", ":")):
                    merged_abs[-1] = f"{merged_abs[-1]} {clean_p}"
                else:
                    merged_abs.append(clean_p)
            abstract_text = " ".join(merged_abs).strip() or None
        else:
            abstract_text = "\n\n".join(p for p in abstract_parts if p).strip() or None
    else:
        abstract_text = None
    abstract_word_count = len(abstract_text.split()) if abstract_text else 0

    sections: List[Dict[str, Any]] = []
    sections_content: List[Tuple[str, str]] = []
    ref_blocks: List[_Block] = []
    body_non_ref_parts: List[str] = []

    for sec in sections_raw:
        sec_text = "\n\n".join(blk.text.strip() for blk in sec["blocks"] if blk.text.strip())
        sec_wc = len(sec_text.split())
        sections.append(
            {
                "heading": sec["heading"],
                "level": sec["level"],
                "word_count": sec_wc,
            }
        )
        sections_content.append((sec["heading"], sec_text))
        if REFERENCES_HEADING_RE.match(sec["heading"]) and not ref_blocks:
            ref_blocks = sec["blocks"]
        else:
            body_non_ref_parts.append(sec_text)

    if not sections_raw:
        body_non_ref_text = raw_text_full
    else:
        body_non_ref_text = "\n\n".join(body_non_ref_parts)

    reference_count, sample_references, ref_list_style = _parse_references(ref_blocks)
    detected_citation_style = _detect_citation_style(body_non_ref_text, ref_list_style)
    declarations_detected = _detect_declarations(sections_content, raw_text_full)

    figure_count = max(len(figure_ids), int(extracted.get("embedded_image_count") or 0))
    table_count = max(len(table_ids), int(extracted.get("structural_table_count") or 0))

    return {
        "title": title,
        "abstract_text": abstract_text,
        "abstract_word_count": abstract_word_count,
        "keywords": keywords,
        "sections": sections,
        "section_count": len(sections),
        "word_count": total_word_count,
        "char_count": char_count,
        "page_count": extracted.get("page_count"),
        "figure_count": figure_count,
        "table_count": table_count,
        "reference_count": reference_count,
        "sample_references": sample_references,
        "detected_citation_style": detected_citation_style,
        "declarations_detected": declarations_detected,
        "docx_layout": extracted.get("docx_layout"),
        "extraction_method": extracted["extraction_method"],
        "requires_ocr": bool(extracted.get("requires_ocr", False)),
        "warnings": warnings,
        "raw_text": raw_text,
    }


def analyze_manuscript_document(file_path: str) -> Dict[str, Any]:
    """
    Deterministically analyze a local manuscript (.pdf, .docx, .txt, .md) without
    fabricating missing metadata.
    """
    if not isinstance(file_path, str) or not file_path.strip():
        raise ValueError("file_path must be a non-empty string")

    if not os.path.exists(file_path):
        raise FileNotFoundError(f"Manuscript file does not exist: {file_path}")
    if not os.path.isfile(file_path):
        raise ValueError(f"Manuscript path is not a regular file: {file_path}")

    ext = os.path.splitext(file_path)[1].lower()
    if ext not in SUPPORTED_EXTENSIONS:
        raise ValueError(
            f"Unsupported manuscript format '{ext or '(none)'}'. Supported formats: .pdf, .docx, .txt, .md"
        )

    file_hash = _compute_file_sha256(file_path)
    file_size_bytes = os.path.getsize(file_path)

    if ext == ".pdf":
        extracted = _extract_pdf(file_path)
    elif ext == ".docx":
        extracted = _extract_docx(file_path)
    else:
        extracted = _extract_plain_text(file_path)

    analyzed = _analyze_blocks(extracted)

    return {
        "file_path": file_path,
        "file_name": os.path.basename(file_path),
        "file_type": ext.lstrip("."),
        "file_hash": file_hash,
        "file_size_bytes": file_size_bytes,
        **analyzed,
    }
