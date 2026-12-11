"""
Real PDF page text, cropped figure PNGs, structured tables, and equation extractor
using PyMuPDF (`pymupdf` / `fitz`).

Zero fabrication: only returns figures, tables, equations, and text actually present in
the PDF file. If a PDF is encrypted or scanned without OCR text, reports explicit flags.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple


FIGURE_CAPTION_RE = re.compile(
    r"^(?:figure|fig\.?)\s+([A-Za-z0-9.\-]+)\s*[:.\-\u2014]?\s*(.*)$",
    re.IGNORECASE,
)
TABLE_CAPTION_RE = re.compile(
    r"^(?:table|tab\.?)\s+([A-Za-z0-9.\-]+)\s*[:.\-\u2014]?\s*(.*)$",
    re.IGNORECASE,
)
EQUATION_TAG_RE = re.compile(
    r"(?:\((\d+(?:\.\d+)?)\)\s*$|^(?:eq\.?|equation)\s*\(?(\d+(?:\.\d+)?)\)?)",
    re.IGNORECASE,
)


def _import_fitz():
    try:
        import pymupdf  # type: ignore

        return pymupdf
    except ImportError:
        import fitz  # type: ignore

        return fitz


def _union_rects(rects: List[Any], fitz_mod: Any) -> Optional[Any]:
    if not rects:
        return None
    u = fitz_mod.Rect(rects[0])
    for r in rects[1:]:
        u |= fitz_mod.Rect(r)
    return u


def _clean_text(s: str) -> str:
    cleaned = re.sub(r"(\w)-\s+(\w)", r"\1\2", s or "")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    cleaned = re.sub(r"\s+([.,;:)\]])", r"\1", cleaned)
    cleaned = re.sub(r"([(\[])\s+", r"\1", cleaned)
    return cleaned


def _clean_caption(s: str, max_len: int = 360) -> str:
    cleaned = _clean_text(s)
    if len(cleaned) <= max_len:
        return cleaned
    # Cut cleanly at the last sentence boundary before max_len
    window = cleaned[:max_len]
    last_dot = max(window.rfind(". "), window.rfind("! "), window.rfind("? "))
    if last_dot >= 60:
        return window[: last_dot + 1].strip()
    return f"{window.rstrip()}..."


def _column_x_bounds(rect: Any, page_rect: Any) -> Tuple[float, float]:
    width = float(page_rect.width)
    margin = 16.0
    if rect is None or width <= 0:
        return (page_rect.x0 + margin, page_rect.x1 - margin)
    spans_center = rect.x0 < page_rect.x0 + width * 0.44 and rect.x1 > page_rect.x0 + width * 0.56
    if spans_center or rect.width > width * 0.52:
        return (page_rect.x0 + margin, page_rect.x1 - margin)
    center_x = (rect.x0 + rect.x1) * 0.5
    mid = page_rect.x0 + width * 0.5
    if center_x <= mid:
        return (page_rect.x0 + margin, mid + 6.0)
    return (mid - 6.0, page_rect.x1 - margin)


def _extract_surrounding_context(page_text: str, needle: str, window: int = 500) -> str:
    if not page_text:
        return ""
    if not needle:
        return page_text[:window].strip()
    idx = page_text.lower().find(needle.lower()[:32])
    if idx == -1:
        return page_text[:window].strip()
    start = max(0, idx - 220)
    end = min(len(page_text), idx + window)
    return page_text[start:end].strip()


def extract_pdf_assets(
    pdf_path: str,
    output_dir: str,
    max_pages: int = 30,
    max_assets: int = 24,
) -> Dict[str, Any]:
    """
    Extract text pages, cropped figure images, tables, and equations from `pdf_path`.
    """
    pdf_p = Path(pdf_path)
    out_dir = Path(output_dir)
    if not pdf_p.is_file():
        return {
            "status": "missing",
            "page_count": 0,
            "is_encrypted": False,
            "is_scanned": False,
            "pages": [],
            "assets": [],
            "warnings": [f"PDF file not found: {pdf_path}"],
        }

    try:
        fitz = _import_fitz()
    except Exception as exc:
        return {
            "status": "dependency_missing",
            "page_count": 0,
            "is_encrypted": False,
            "is_scanned": False,
            "pages": [],
            "assets": [],
            "warnings": [f"PyMuPDF (pymupdf/fitz) unavailable: {exc}"],
        }

    warnings: List[str] = []
    pages_out: List[Dict[str, Any]] = []
    assets_out: List[Dict[str, Any]] = []

    try:
        doc = fitz.open(str(pdf_p))
    except Exception as exc:
        return {
            "status": "corrupt",
            "page_count": 0,
            "is_encrypted": False,
            "is_scanned": False,
            "pages": [],
            "assets": [],
            "warnings": [f"Failed to open PDF: {exc}"],
        }

    try:
        if getattr(doc, "needs_pass", False) or getattr(doc, "is_encrypted", False):
            return {
                "status": "encrypted",
                "page_count": len(doc),
                "is_encrypted": True,
                "is_scanned": False,
                "pages": [],
                "assets": [],
                "warnings": ["PDF is encrypted or password-protected."],
            }

        total_pages = len(doc)
        pages_to_scan = min(total_pages, max(1, max_pages))
        if total_pages > pages_to_scan:
            warnings.append(
                f"Scanned first {pages_to_scan} of {total_pages} pages to stay within extraction bounds."
            )

        out_dir.mkdir(parents=True, exist_ok=True)
        total_chars = 0
        seen_fig_rects_by_page: Dict[int, List[Any]] = {}

        for p_idx in range(pages_to_scan):
            page = doc[p_idx]
            page_num = p_idx + 1
            page_rect = page.rect
            page_text = (page.get_text("text") or "").strip()
            total_chars += len(re.sub(r"\s+", "", page_text))
            pages_out.append({"page_number": page_num, "text": page_text})

            # Collect text blocks with bounding boxes
            raw_blocks = page.get_text("blocks") or []
            text_blocks: List[Tuple[Any, str]] = []
            for blk in raw_blocks:
                if len(blk) >= 7 and blk[6] == 0:
                    b_rect = fitz.Rect(blk[:4])
                    b_text = _clean_text(str(blk[4]))
                    if b_text:
                        text_blocks.append((b_rect, b_text))

            # Collect image & drawing bounding rects for figure region pairing
            graphic_rects: List[Any] = []
            try:
                for img_info in page.get_images(full=True):
                    xref = img_info[0]
                    for r in page.get_image_rects(xref):
                        if r.width >= 35 and r.height >= 35:
                            graphic_rects.append(fitz.Rect(r))
            except Exception:
                pass

            try:
                for drw in page.get_drawings():
                    r = drw.get("rect")
                    if r is not None:
                        fr = fitz.Rect(r)
                        # Ignore page borders and hairline underlines
                        if (
                            fr.width >= 18
                            and fr.height >= 12
                            and fr.width < page_rect.width * 0.96
                            and fr.height < page_rect.height * 0.92
                        ):
                            graphic_rects.append(fr)
            except Exception:
                pass

            # 1) Caption-anchored Figures
            for b_rect, b_text in text_blocks:
                if len(assets_out) >= max_assets:
                    break
                m_fig = FIGURE_CAPTION_RE.match(b_text)
                if not m_fig:
                    continue

                fig_num = m_fig.group(1)
                fig_label = f"Figure {fig_num}"
                caption = _clean_caption(b_text, 380)

                # Locate graphic rects immediately above or near this caption
                col_x0, col_x1 = _column_x_bounds(b_rect, page_rect)
                column_same_side = [
                    gr
                    for gr in graphic_rects
                    if gr.y1 <= b_rect.y0 + 18
                    and gr.y0 >= max(0, b_rect.y0 - page_rect.height * 0.62)
                    and gr.x1 >= col_x0 - 20
                    and gr.x0 <= col_x1 + 20
                ]
                region = _union_rects(column_same_side, fitz)
                if region is not None and region.width >= 50 and region.height >= 40:
                    crop = fitz.Rect(
                        max(col_x0, min(region.x0, b_rect.x0) - 8),
                        max(page_rect.y0, region.y0 - 8),
                        min(col_x1, max(region.x1, b_rect.x1) + 8),
                        min(page_rect.y1, b_rect.y0 - 2 if b_rect.y0 > region.y0 + 25 else region.y1 + 8),
                    )
                else:
                    # Generous visual slice directly above the caption within the active column
                    top_y = max(page_rect.y0 + 20, b_rect.y0 - page_rect.height * 0.34)
                    crop = fitz.Rect(
                        col_x0,
                        top_y,
                        col_x1,
                        max(top_y + 60, b_rect.y0 - 2),
                    )

                seen_fig_rects_by_page.setdefault(page_num, []).append(crop)
                file_name = f"fig_p{page_num}_{len(assets_out) + 1}.png"
                img_out_path = out_dir / file_name
                try:
                    pix = page.get_pixmap(dpi=220, clip=crop, alpha=False)
                    pix.save(str(img_out_path))
                except Exception:
                    continue

                assets_out.append(
                    {
                        "asset_type": "figure",
                        "label": fig_label,
                        "title": fig_label if not m_fig.group(2) else f"{fig_label}: {_clean_caption(m_fig.group(2), 72)}",
                        "caption": caption,
                        "page_number": page_num,
                        "image_path": str(img_out_path),
                        "table_data": None,
                        "snippet_text": caption,
                        "surrounding_context": _extract_surrounding_context(page_text, fig_label),
                        "extraction_method": "pymupdf_caption_crop",
                    }
                )

            # 2) Large standalone embedded images not covered by caption crops
            if len(assets_out) < max_assets:
                try:
                    for img_idx, img_info in enumerate(page.get_images(full=True)):
                        if len(assets_out) >= max_assets:
                            break
                        xref = img_info[0]
                        rects = page.get_image_rects(xref)
                        if not rects:
                            continue
                        ir = fitz.Rect(rects[0])
                        if ir.width < 120 or ir.height < 95:
                            continue
                        already = any(
                            (sr & ir).get_area() > 0.35 * ir.get_area()
                            for sr in seen_fig_rects_by_page.get(page_num, [])
                        )
                        if already:
                            continue
                        file_name = f"img_p{page_num}_{img_idx + 1}.png"
                        img_out_path = out_dir / file_name
                        pix = page.get_pixmap(dpi=180, clip=ir, alpha=False)
                        pix.save(str(img_out_path))
                        seen_fig_rects_by_page.setdefault(page_num, []).append(ir)
                        label = f"Page {page_num} Visual {img_idx + 1}"
                        assets_out.append(
                            {
                                "asset_type": "figure",
                                "label": label,
                                "title": f"Extracted Figure ({label})",
                                "caption": f"Embedded figure detected on page {page_num}.",
                                "page_number": page_num,
                                "image_path": str(img_out_path),
                                "table_data": None,
                                "snippet_text": None,
                                "surrounding_context": _extract_surrounding_context(page_text, "Figure"),
                                "extraction_method": "pymupdf_embedded_image",
                            }
                        )
                except Exception:
                    pass

            # 3) Structured Tables via PyMuPDF find_tables + caption pairing
            table_captions = [
                (b_rect, b_text, TABLE_CAPTION_RE.match(b_text))
                for b_rect, b_text in text_blocks
                if TABLE_CAPTION_RE.match(b_text)
            ]
            extracted_tables_count = 0
            if len(assets_out) < max_assets and hasattr(page, "find_tables"):
                try:
                    finder = page.find_tables()
                    for t_idx, tbl in enumerate(getattr(finder, "tables", []) or []):
                        if len(assets_out) >= max_assets:
                            break
                        rows_raw = tbl.extract() or []
                        clean_rows: List[List[str]] = []
                        for r in rows_raw[:20]:
                            clean_row = [_clean_text(c or "") for c in r[:12]]
                            if any(clean_row):
                                clean_rows.append(clean_row)
                        if len(clean_rows) < 2:
                            continue
                        extracted_tables_count += 1
                        t_bbox = fitz.Rect(tbl.bbox)
                        cap_match = None
                        best_dist = 9999.0
                        for c_rect, c_text, m_t in table_captions:
                            dist = abs(c_rect.y1 - t_bbox.y0)
                            if dist < best_dist and dist < 140:
                                best_dist = dist
                                cap_match = (c_rect, c_text, m_t)
                        if cap_match and cap_match[2]:
                            t_label = f"Table {cap_match[2].group(1)}"
                            t_cap = _clean_caption(cap_match[1], 360)
                            t_crop = fitz.Rect(
                                max(page_rect.x0 + 8, min(t_bbox.x0, cap_match[0].x0) - 8),
                                max(page_rect.y0 + 8, min(t_bbox.y0, cap_match[0].y0) - 6),
                                min(page_rect.x1 - 8, max(t_bbox.x1, cap_match[0].x1) + 8),
                                min(page_rect.y1 - 8, t_bbox.y1 + 10),
                            )
                        else:
                            t_label = f"Table (p. {page_num}.{t_idx + 1})"
                            t_cap = f"Structured table extracted from page {page_num}."
                            t_crop = fitz.Rect(
                                max(page_rect.x0 + 8, t_bbox.x0 - 8),
                                max(page_rect.y0 + 8, t_bbox.y0 - 6),
                                min(page_rect.x1 - 8, t_bbox.x1 + 8),
                                min(page_rect.y1 - 8, t_bbox.y1 + 10),
                            )

                        tbl_img_path = None
                        try:
                            tbl_file = out_dir / f"tbl_p{page_num}_{len(assets_out) + 1}.png"
                            pix = page.get_pixmap(dpi=220, clip=t_crop, alpha=False)
                            pix.save(str(tbl_file))
                            tbl_img_path = str(tbl_file)
                        except Exception:
                            tbl_img_path = None

                        assets_out.append(
                            {
                                "asset_type": "table",
                                "label": t_label,
                                "title": t_label,
                                "caption": t_cap,
                                "page_number": page_num,
                                "image_path": tbl_img_path,
                                "table_data": clean_rows,
                                "snippet_text": "\n".join([" | ".join(r) for r in clean_rows[:6]]),
                                "surrounding_context": _extract_surrounding_context(page_text, t_label),
                                "extraction_method": "pymupdf_find_tables",
                            }
                        )
                except Exception:
                    pass

            # Caption-only table visual crop fallback if find_tables found none for a Table X caption
            if extracted_tables_count == 0 and len(assets_out) < max_assets:
                for c_rect, c_text, m_t in table_captions:
                    if len(assets_out) >= max_assets or not m_t:
                        break
                    t_label = f"Table {m_t.group(1)}"
                    col_x0, col_x1 = _column_x_bounds(c_rect, page_rect)
                    tbl_crop = fitz.Rect(
                        col_x0,
                        max(page_rect.y0 + 8, c_rect.y0 - 6),
                        col_x1,
                        min(page_rect.y1 - 18, c_rect.y1 + page_rect.height * 0.28),
                    )
                    tbl_img_path = None
                    try:
                        tbl_file = out_dir / f"tbl_cap_p{page_num}_{len(assets_out) + 1}.png"
                        pix = page.get_pixmap(dpi=220, clip=tbl_crop, alpha=False)
                        pix.save(str(tbl_file))
                        tbl_img_path = str(tbl_file)
                    except Exception:
                        tbl_img_path = None
                    assets_out.append(
                        {
                            "asset_type": "table",
                            "label": t_label,
                            "title": f"{t_label}: {_clean_caption(m_t.group(2), 72)}" if m_t.group(2) else t_label,
                            "caption": _clean_caption(c_text, 360),
                            "page_number": page_num,
                            "image_path": tbl_img_path,
                            "table_data": None,
                            "snippet_text": _clean_caption(c_text, 360),
                            "surrounding_context": _extract_surrounding_context(page_text, t_label),
                            "extraction_method": "pymupdf_table_caption",
                        }
                    )

            # 4) Numbered Equations (cropped directly from PDF math line region)
            if len(assets_out) < max_assets:
                for line in page_text.splitlines():
                    if len(assets_out) >= max_assets:
                        break
                    l_clean = line.strip()
                    if len(l_clean) < 8 or len(l_clean) > 180:
                        continue
                    if ("=" in l_clean or "∑" in l_clean or "∈" in l_clean) and EQUATION_TAG_RE.search(l_clean):
                        m_eq = EQUATION_TAG_RE.search(l_clean)
                        eq_num = (m_eq.group(1) or m_eq.group(2)) if m_eq else "?"
                        eq_label = f"Eq. ({eq_num})"
                        if not any(a["label"] == eq_label and a["page_number"] == page_num for a in assets_out):
                            eq_img_path = None
                            try:
                                tag_needle = f"({eq_num})"
                                hits = page.search_for(tag_needle)
                                if not hits:
                                    hits = page.search_for(l_clean[:24])
                                if hits:
                                    hr = fitz.Rect(hits[-1])
                                    col_x0, col_x1 = _column_x_bounds(hr, page_rect)
                                    eq_crop = fitz.Rect(
                                        col_x0,
                                        max(page_rect.y0 + 8, hr.y0 - 22),
                                        col_x1,
                                        min(page_rect.y1 - 8, hr.y1 + 22),
                                    )
                                    eq_file = out_dir / f"eq_p{page_num}_{len(assets_out) + 1}.png"
                                    pix = page.get_pixmap(dpi=240, clip=eq_crop, alpha=False)
                                    pix.save(str(eq_file))
                                    eq_img_path = str(eq_file)
                            except Exception:
                                eq_img_path = None

                            assets_out.append(
                                {
                                    "asset_type": "equation",
                                    "label": eq_label,
                                    "title": f"Equation ({eq_num})",
                                    "caption": f"Mathematical formulation on page {page_num}.",
                                    "page_number": page_num,
                                    "image_path": eq_img_path,
                                    "table_data": None,
                                    "snippet_text": l_clean,
                                    "surrounding_context": _extract_surrounding_context(page_text, l_clean[:24]),
                                    "extraction_method": "pymupdf_equation_crop" if eq_img_path else "pymupdf_equation_text",
                                }
                            )

        is_scanned = total_pages > 0 and total_chars < 60
        status = "ocr_required" if is_scanned else "ok"
        if is_scanned:
            warnings.append(
                "PDF contains very little extractable text; pages may be scanned images requiring OCR."
            )

        return {
            "status": status,
            "page_count": total_pages,
            "is_encrypted": False,
            "is_scanned": is_scanned,
            "pages": pages_out,
            "assets": assets_out,
            "warnings": warnings,
        }
    finally:
        doc.close()


def main() -> int:
    parser = argparse.ArgumentParser(description="Extract PDF text, figures, tables, and equations")
    parser.add_argument("pdf_path", help="Path to PDF file")
    parser.add_argument("output_dir", help="Directory to store cropped figure PNGs")
    parser.add_argument("--max-pages", type=int, default=30)
    parser.add_argument("--max-assets", type=int, default=24)
    args = parser.parse_args()

    result = extract_pdf_assets(
        args.pdf_path,
        args.output_dir,
        max_pages=args.max_pages,
        max_assets=args.max_assets,
    )
    sys.stdout.write(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
