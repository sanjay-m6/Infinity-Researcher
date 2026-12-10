"""
Tests for deterministic manuscript structural extraction (PDF, DOCX, TXT/MD),
stdlib zipfile fallback, zero-fabrication guarantees, error handling, and
lightweight runner.py RPC dispatch.
"""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
import zipfile
from pathlib import Path
import pytest

from paper_scraper.ai.manuscript_analyzer import analyze_manuscript_document
from paper_scraper.integration.runner import stdin_reader_loop


def _build_minimal_pdf_bytes(pages_streams: list[str], title: str | None = None) -> bytes:
    """Construct a valid minimal multi-page PDF byte stream without external dependencies."""
    objects: list[bytes] = []

    # 1: Catalog, 2: Pages (placeholder), 3: Font
    objects.append(b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n")

    page_obj_ids: list[int] = []
    next_id = 4
    page_and_content_objs: list[bytes] = []

    for stream_text in pages_streams:
        page_id = next_id
        content_id = next_id + 1
        next_id += 2
        page_obj_ids.append(page_id)

        stream_bytes = stream_text.encode("latin-1", errors="replace")
        page_obj = (
            f"{page_id} 0 obj\n"
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {content_id} 0 R >>\n"
            f"endobj\n"
        ).encode("ascii")
        content_obj = (
            f"{content_id} 0 obj\n<< /Length {len(stream_bytes)} >>\nstream\n".encode("ascii")
            + stream_bytes
            + b"\nendstream\nendobj\n"
        )
        page_and_content_objs.extend([page_obj, content_obj])

    kids_str = " ".join(f"{pid} 0 R" for pid in page_obj_ids)
    pages_obj = (
        f"2 0 obj\n<< /Type /Pages /Kids [ {kids_str} ] /Count {len(page_obj_ids)} >>\nendobj\n"
    ).encode("ascii")
    font_obj = (
        b"3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
    )

    info_id = None
    info_obj = b""
    if title is not None:
        info_id = next_id
        safe_title = title.replace("(", "\\(").replace(")", "\\)")
        info_obj = f"{info_id} 0 obj\n<< /Title ({safe_title}) >>\nendobj\n".encode("latin-1")

    ordered_objs = [objects[0], pages_obj, font_obj] + page_and_content_objs
    if info_obj:
        ordered_objs.append(info_obj)

    buf = io.BytesIO()
    buf.write(b"%PDF-1.4\n")
    offsets = [0]
    for obj in ordered_objs:
        offsets.append(buf.tell())
        buf.write(obj)

    xref_pos = buf.tell()
    total_objs = len(ordered_objs) + 1
    buf.write(f"xref\n0 {total_objs}\n".encode("ascii"))
    buf.write(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        buf.write(f"{off:010d} 00000 n \n".encode("ascii"))

    info_ref = f" /Info {info_id} 0 R" if info_id is not None else ""
    buf.write(
        f"trailer\n<< /Size {total_objs} /Root 1 0 R{info_ref} >>\nstartxref\n{xref_pos}\n%%EOF\n".encode(
            "ascii"
        )
    )
    return buf.getvalue()


def _pdf_text_ops(lines: list[tuple[str, int, int, int]]) -> str:
    """Build PDF BT/ET operators from (text, x, y, font_size) tuples."""
    ops = []
    for text, x, y, size in lines:
        esc = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        ops.append(f"BT /F1 {size} Tf 1 0 0 1 {x} {y} Tm ({esc}) Tj ET")
    return "\n".join(ops)


def _inject_docx_app_pages(docx_path: Path, pages: int) -> None:
    """Insert or replace docProps/app.xml <Pages> count inside a .docx archive."""
    app_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        f"<Pages>{pages}</Pages>"
        "</Properties>"
    ).encode("utf-8")

    tmp_zip = docx_path.with_suffix(".tmp.docx")
    with zipfile.ZipFile(docx_path, "r") as zin, zipfile.ZipFile(tmp_zip, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            if item.filename == "docProps/app.xml":
                continue
            zout.writestr(item, zin.read(item.filename))
        zout.writestr("docProps/app.xml", app_xml)
    tmp_zip.replace(docx_path)


def _build_stdlib_zip_docx(
    docx_path: Path,
    *,
    pages: int | None = 4,
    core_title: str | None = None,
) -> None:
    """Build a valid .docx archive purely via stdlib zipfile + OpenXML."""
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
        '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
        '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>'
        "</Types>"
    )
    rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>'
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>'
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>'
        "</Relationships>"
    )
    doc_rels = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
        "</Relationships>"
    )
    styles_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:docDefaults><w:rPrDefault><w:rPr>"
        '<w:rFonts w:ascii="Georgia" w:hAnsi="Georgia"/>'
        '<w:sz w:val="21"/>'
        "</w:rPr></w:rPrDefault></w:docDefaults>"
        '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="Heading 1"/></w:style>'
        '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="Heading 2"/></w:style>'
        "</w:styles>"
    )
    # A4: 11906 x 16838 twips (8.27 x 11.69 in), margins: top=1080 (0.75 in), bottom=1440 (1.0 in), left/right=1152 (0.8 in)
    document_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        "<w:body>"
        '<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr><w:r><w:t>Zero-Trust Provenance Pipelines for Scholarly Verification</w:t></w:r></w:p>'
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Abstract</w:t></w:r></w:p>'
        "<w:p><w:r><w:t>We present a deterministic verification framework for reproducible scientific auditing across heterogeneous archives [1, 2].</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Keywords: provenance, deterministic parsing, citation auditing</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>1. Introduction</w:t></w:r></w:p>'
        "<w:p><w:r><w:t>Prior verification engines [1] suffer from ungrounded extraction drift.</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Figure 1: System pipeline.</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>Table 1: Benchmark throughput comparison.</w:t></w:r></w:p>"
        "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Model</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Score</w:t></w:r></w:p></w:tc></w:tr>"
        "<w:tr><w:tc><w:p><w:r><w:t>Baseline</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>0.91</w:t></w:r></w:p></w:tc></w:tr></w:tbl>"
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Funding</w:t></w:r></w:p>'
        "<w:p><w:r><w:t>This work was supported by ERC Grant No. 994412.</w:t></w:r></w:p>"
        '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>References</w:t></w:r></w:p>'
        "<w:p><w:r><w:t>[1] Vaswani, A. et al. (2017). Attention Is All You Need. NeurIPS.</w:t></w:r></w:p>"
        "<w:p><w:r><w:t>[2] Devlin, J. et al. (2019). BERT. NAACL-HLT.</w:t></w:r></w:p>"
        '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
        '<w:pgMar w:top="1080" w:right="1152" w:bottom="1440" w:left="1152"/></w:sectPr>'
        "</w:body></w:document>"
    )

    pages_tag = f"<Pages>{pages}</Pages>" if pages is not None else ""
    app_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">'
        f"{pages_tag}</Properties>"
    )
    title_tag = f"<dc:title>{core_title}</dc:title>" if core_title else ""
    core_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" '
        'xmlns:dc="http://purl.org/dc/elements/1.1/">'
        f"{title_tag}</cp:coreProperties>"
    )

    with zipfile.ZipFile(docx_path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels)
        zf.writestr("word/_rels/document.xml.rels", doc_rels)
        zf.writestr("word/document.xml", document_xml)
        zf.writestr("word/styles.xml", styles_xml)
        zf.writestr("docProps/app.xml", app_xml)
        zf.writestr("docProps/core.xml", core_xml)


def test_analyze_docx_via_python_docx_rich_structure(tmp_path: Path):
    import docx
    from docx.shared import Inches, Pt

    doc_path = tmp_path / "rich_manuscript.docx"
    document = docx.Document()
    sec = document.sections[0]
    sec.page_width = Inches(8.5)
    sec.page_height = Inches(11.0)
    sec.top_margin = Inches(0.75)
    sec.bottom_margin = Inches(1.0)
    sec.left_margin = Inches(0.68)
    sec.right_margin = Inches(0.68)

    normal_style = document.styles["Normal"]
    normal_style.font.name = "Times New Roman"
    normal_style.font.size = Pt(10)

    document.add_paragraph("Federated Sparse Attention for Clinical Multimodal Triage", style="Title")
    document.add_heading("Abstract", level=1)
    document.add_paragraph(
        "Clinical decision support models require calibrated uncertainty estimates and strict privacy guarantees. "
        "We evaluate sparse federated attention across multi-center triage cohorts."
    )
    document.add_paragraph("Keywords: federated learning; clinical triage; sparse attention")

    document.add_heading("1. Introduction", level=1)
    document.add_paragraph(
        "Recent multimodal models (Vaswani et al., 2017; Smith & Lee, 2022) excel on centralized benchmarks. "
        "However, hospital deployment demands strict privacy preservation."
    )
    document.add_heading("1.1 Problem Statement", level=2)
    document.add_paragraph("Figure 1: Overview of the federated sparse attention pipeline.")

    document.add_heading("2. Experiments", level=1)
    document.add_paragraph("Table 1: Comparison across hospital validation splits.")
    tbl = document.add_table(rows=2, cols=2)
    tbl.cell(0, 0).text = "Cohort"
    tbl.cell(0, 1).text = "AUROC"
    tbl.cell(1, 0).text = "Hospital A"
    tbl.cell(1, 1).text = "0.942"

    document.add_heading("Ethics Statement", level=1)
    document.add_paragraph("Approved by the University Institutional Review Board (IRB-2026-09).")
    document.add_heading("Funding", level=1)
    document.add_paragraph("This work was supported by National Science Foundation Grant No. 2410991.")
    document.add_heading("Conflict of Interest", level=1)
    document.add_paragraph("The authors declare no competing financial interests.")
    document.add_heading("AI Disclosure", level=1)
    document.add_paragraph("Generative AI tools were not used to draft or edit scientific claims.")

    document.add_heading("References", level=1)
    document.add_paragraph(
        "Vaswani, A., Shazeer, N., & Parmar, N. (2017). Attention is all you need. NeurIPS, 30."
    )
    document.add_paragraph(
        "Smith, J., & Lee, K. (2022). Privacy-preserving clinical triage. Nature Medicine, 28, 100-110."
    )
    document.save(str(doc_path))
    _inject_docx_app_pages(doc_path, pages=7)

    res = analyze_manuscript_document(str(doc_path))

    assert res["file_type"] == "docx"
    assert res["extraction_method"] == "python-docx"
    assert res["requires_ocr"] is False
    assert res["title"] == "Federated Sparse Attention for Clinical Multimodal Triage"
    assert res["abstract_text"] is not None
    assert "calibrated uncertainty estimates" in res["abstract_text"]
    assert res["abstract_word_count"] == 21
    assert res["keywords"] == ["federated learning", "clinical triage", "sparse attention"]
    assert res["page_count"] == 7
    assert res["figure_count"] == 1
    assert res["table_count"] == 1
    assert res["reference_count"] == 2
    assert len(res["sample_references"]) == 2
    assert res["detected_citation_style"] == "author_year"

    headings = [(s["heading"], s["level"]) for s in res["sections"]]
    assert ("Abstract", 1) in headings
    assert ("1. Introduction", 1) in headings
    assert ("1.1 Problem Statement", 2) in headings
    assert ("2. Experiments", 1) in headings
    assert ("References", 1) in headings
    assert all(isinstance(s["word_count"], int) and s["word_count"] > 0 for s in res["sections"])

    decl = res["declarations_detected"]
    assert decl["ethics"]["detected"] is True
    assert "IRB-2026-09" in decl["ethics"]["snippet"]
    assert decl["funding"]["detected"] is True
    assert "2410991" in decl["funding"]["snippet"]
    assert decl["conflict_of_interest"]["detected"] is True
    assert "competing financial interests" in decl["conflict_of_interest"]["snippet"]
    assert decl["ai_disclosure"]["detected"] is True
    assert "Generative AI tools" in decl["ai_disclosure"]["snippet"]

    layout = res["docx_layout"]
    assert layout is not None
    assert layout["page_width_in"] == 8.5
    assert layout["page_height_in"] == 11.0
    assert layout["margin_top_in"] == 0.75
    assert layout["margin_bottom_in"] == 1.0
    assert layout["margin_left_in"] == 0.68
    assert layout["margin_right_in"] == 0.68
    assert layout["primary_font"] == "Times New Roman"
    assert layout["font_size_pt"] == 10.0


def test_analyze_docx_stdlib_zip_and_fallback_without_python_docx(tmp_path: Path, monkeypatch):
    doc_path = tmp_path / "zip_built.docx"
    _build_stdlib_zip_docx(doc_path, pages=4, core_title="Document1")

    # Force ImportError on `import docx` to verify stdlib zipfile XML fallback
    monkeypatch.setitem(sys.modules, "docx", None)
    res = analyze_manuscript_document(str(doc_path))

    assert res["extraction_method"] == "docx_zip_xml_fallback"
    assert any("stdlib XML fallback" in w for w in res["warnings"])
    assert res["title"] == "Zero-Trust Provenance Pipelines for Scholarly Verification"
    assert res["page_count"] == 4
    assert res["keywords"] == ["provenance", "deterministic parsing", "citation auditing"]
    assert res["figure_count"] == 1
    assert res["table_count"] == 1
    assert res["reference_count"] == 2
    assert res["detected_citation_style"] == "numeric_bracket"
    assert res["declarations_detected"]["funding"]["detected"] is True
    assert "994412" in res["declarations_detected"]["funding"]["snippet"]
    assert res["declarations_detected"]["ethics"]["detected"] is False

    layout = res["docx_layout"]
    assert layout == {
        "page_width_in": 8.27,
        "page_height_in": 11.69,
        "margin_top_in": 0.75,
        "margin_bottom_in": 1.0,
        "margin_left_in": 0.8,
        "margin_right_in": 0.8,
        "primary_font": "Georgia",
        "font_size_pt": 10.5,
    }


def _clear_docx_app_pages(docx_path: Path) -> None:
    """Replace docProps/app.xml without <Pages> to test absent page metadata."""
    empty_app = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>'
    ).encode("utf-8")
    tmp_zip = docx_path.with_suffix(".noapp.docx")
    with zipfile.ZipFile(docx_path, "r") as zin, zipfile.ZipFile(tmp_zip, "w", zipfile.ZIP_DEFLATED) as zout:
        for item in zin.infolist():
            if item.filename == "docProps/app.xml":
                continue
            zout.writestr(item, zin.read(item.filename))
        zout.writestr("docProps/app.xml", empty_app)
    tmp_zip.replace(docx_path)


def test_zero_fabrication_for_missing_fields_and_generic_titles(tmp_path: Path):
    import docx

    doc_path = tmp_path / "minimal_untitled.docx"
    document = docx.Document()
    document.core_properties.title = "Document1"
    document.add_paragraph("Abstract")
    document.add_paragraph("This short draft omits a title, keywords, figures, tables, references, and disclosures.")
    document.save(str(doc_path))
    _clear_docx_app_pages(doc_path)

    res = analyze_manuscript_document(str(doc_path))

    assert res["extraction_method"] == "python-docx"
    assert res["title"] is None
    assert res["abstract_word_count"] == 12
    assert res["keywords"] == []
    assert res["page_count"] is None
    assert any("docProps/app.xml" in w for w in res["warnings"])
    assert res["figure_count"] == 0
    assert res["table_count"] == 0
    assert res["reference_count"] == 0
    assert res["sample_references"] == []
    assert res["detected_citation_style"] == "unknown"
    for key in ("ethics", "funding", "conflict_of_interest", "ai_disclosure"):
        assert res["declarations_detected"][key] == {"detected": False, "snippet": None}


def test_analyze_synthetic_pdf_and_pypdf_fallback(tmp_path: Path, monkeypatch):
    pdf_path = tmp_path / "synthetic.pdf"
    p1 = _pdf_text_ops([
        ("Structured Verification of Scientific Manuscripts", 72, 720, 18),
        ("Abstract", 72, 680, 12),
        ("We examine deterministic checks for academic submission readiness [1].", 72, 660, 10),
        ("Keywords: manuscript checks, compliance, verification", 72, 640, 10),
        ("1. Introduction", 72, 610, 12),
        ("Automated checks reduce desk rejections across venues [1, 2].", 72, 590, 10),
        ("Figure 1: Compliance checking workflow.", 72, 570, 10),
    ])
    p2 = _pdf_text_ops([
        ("2. Evaluation", 72, 720, 12),
        ("Table 1: Venue compliance metrics.", 72, 700, 10),
        ("This study was funded by NIH Grant No. R01-12345.", 72, 680, 10),
        ("References", 72, 640, 12),
        ("[1] Knuth, D. E. (1984). Literate Programming. Computer Journal.", 72, 620, 10),
        ("[2] Shannon, C. E. (1948). A mathematical theory of communication.", 72, 600, 10),
    ])
    pdf_path.write_bytes(_build_minimal_pdf_bytes([p1, p2]))

    res = analyze_manuscript_document(str(pdf_path))
    assert res["file_type"] == "pdf"
    assert res["extraction_method"] == "pymupdf"
    assert res["requires_ocr"] is False
    assert res["page_count"] == 2
    assert res["title"] == "Structured Verification of Scientific Manuscripts"
    assert res["abstract_text"] == "We examine deterministic checks for academic submission readiness [1]."
    assert res["keywords"] == ["manuscript checks", "compliance", "verification"]
    assert res["figure_count"] == 1
    assert res["table_count"] == 1
    assert res["reference_count"] == 2
    assert res["detected_citation_style"] == "numeric_bracket"
    assert res["declarations_detected"]["funding"]["detected"] is True
    assert res["docx_layout"] is None

    # Verify pypdf fallback when PyMuPDF is absent
    monkeypatch.setitem(sys.modules, "pymupdf", None)
    monkeypatch.setitem(sys.modules, "fitz", None)
    res_fallback = analyze_manuscript_document(str(pdf_path))
    assert res_fallback["extraction_method"] == "pypdf_fallback"
    assert res_fallback["page_count"] == 2
    assert res_fallback["requires_ocr"] is False
    assert res_fallback["reference_count"] == 2


def test_scanned_empty_pdf_triggers_requires_ocr(tmp_path: Path):
    scanned_pdf = tmp_path / "scanned_empty.pdf"
    # Two valid PDF pages with zero extractable text (simulating image-only scan)
    scanned_pdf.write_bytes(_build_minimal_pdf_bytes(["", "   \n"]))

    res = analyze_manuscript_document(str(scanned_pdf))
    assert res["file_type"] == "pdf"
    assert res["page_count"] == 2
    assert res["word_count"] == 0
    assert res["requires_ocr"] is True
    assert res["title"] is None
    assert any("OCR is required" in w for w in res["warnings"])


def test_analyze_markdown_and_ai_disclosure_specificity(tmp_path: Path):
    md_path = tmp_path / "paper.md"
    md_path.write_text(
        "# Benchmark Study on Large Language Models\n\n"
        "## Abstract\n"
        "We benchmark large language models on scientific reasoning tasks.\n\n"
        "Keywords: language models, evaluation\n\n"
        "## 1. Methods\n"
        "We compare open models using standardized prompts.\n\n"
        "| Model | Accuracy |\n"
        "| --- | --- |\n"
        "| Model A | 88.2% |\n\n"
        "## References\n"
        "Brown, T. (2020). Language Models are Few-Shot Learners. NeurIPS.\n",
        encoding="utf-8",
    )

    res = analyze_manuscript_document(str(md_path))
    assert res["extraction_method"] == "plain_text"
    assert res["page_count"] is None
    assert res["docx_layout"] is None
    assert res["requires_ocr"] is False
    assert res["title"] == "Benchmark Study on Large Language Models"
    assert res["table_count"] == 1
    assert res["reference_count"] == 1
    assert res["detected_citation_style"] == "author_year"
    # Discussing LLMs as research topic must NOT falsely trigger AI disclosure
    assert res["declarations_detected"]["ai_disclosure"]["detected"] is False


def test_error_handling_for_missing_and_invalid_files(tmp_path: Path):
    with pytest.raises(ValueError, match="non-empty string"):
        analyze_manuscript_document("")

    with pytest.raises(FileNotFoundError):
        analyze_manuscript_document(str(tmp_path / "missing_file.pdf"))

    with pytest.raises(ValueError, match="not a regular file"):
        analyze_manuscript_document(str(tmp_path))

    bad_ext = tmp_path / "archive.bin"
    bad_ext.write_bytes(b"binary")
    with pytest.raises(ValueError, match="Unsupported manuscript format"):
        analyze_manuscript_document(str(bad_ext))

    bad_docx = tmp_path / "corrupt.docx"
    bad_docx.write_bytes(b"not a zip")
    with pytest.raises(ValueError, match="not a valid zip archive"):
        analyze_manuscript_document(str(bad_docx))

    empty_zip_docx = tmp_path / "no_docxml.docx"
    with zipfile.ZipFile(empty_zip_docx, "w") as zf:
        zf.writestr("readme.txt", "missing word/document.xml")
    with pytest.raises(ValueError, match="word/document.xml missing"):
        analyze_manuscript_document(str(empty_zip_docx))

    html_pdf = tmp_path / "login.pdf"
    html_pdf.write_bytes(b"<!DOCTYPE html><html><body>Login</body></html>")
    with pytest.raises(ValueError, match="HTML document"):
        analyze_manuscript_document(str(html_pdf))


@pytest.mark.asyncio
async def test_runner_analyze_manuscript_document_rpc_dispatch(tmp_path: Path, monkeypatch):
    doc_path = tmp_path / "rpc_test.docx"
    _build_stdlib_zip_docx(doc_path, pages=3)

    commands = "\n".join([
        json.dumps({
            "type": "analyze_manuscript_document",
            "request_id": "req_doc_1",
            "file_path": str(doc_path),
        }),
        json.dumps({
            "type": "analyze_manuscript_document",
            "request_id": "req_doc_err",
            "file_path": str(tmp_path / "nonexistent.pdf"),
        }),
        json.dumps({
            "type": "shutdown",
            "request_id": "req_shut_1",
        }),
    ]) + "\n"

    fake_stdin = io.StringIO(commands)
    fake_stdout = io.StringIO()
    monkeypatch.setattr(sys, "stdin", fake_stdin)
    monkeypatch.setattr(sys, "stdout", fake_stdout)

    await stdin_reader_loop()

    lines = [json.loads(line) for line in fake_stdout.getvalue().splitlines() if line.strip()]
    responses = [m for m in lines if m.get("type") == "response"]
    by_reply = {m["reply_to"]: m for m in responses}

    assert "req_doc_1" in by_reply
    ok_resp = by_reply["req_doc_1"]
    assert ok_resp["type"] == "response"
    assert ok_resp["response_type"] == "analyze_manuscript_document_result"
    payload = ok_resp["payload"]
    assert payload["title"] == "Zero-Trust Provenance Pipelines for Scholarly Verification"
    assert payload["page_count"] == 3
    assert payload["reference_count"] == 2
    assert payload["detected_citation_style"] == "numeric_bracket"

    assert "req_doc_err" in by_reply
    err_resp = by_reply["req_doc_err"]
    assert err_resp["response_type"] == "error"
    assert "does not exist" in err_resp["payload"]["error"]

    assert "req_shut_1" in by_reply
    assert by_reply["req_shut_1"]["response_type"] == "shutdown_ack"


def test_sidecar_subprocess_lightweight_without_scrapy_eager_import(tmp_path: Path):
    doc_path = tmp_path / "subproc_test.docx"
    _build_stdlib_zip_docx(doc_path, pages=5)

    engine_src = str(Path(__file__).resolve().parent.parent / "src")
    env = dict(os.environ)
    env["PYTHONPATH"] = engine_src

    # Verify in a clean Python interpreter that running analyze_manuscript_document RPC
    # via paper_scraper.integration.runner does not import heavy scrapy or adapter modules.
    script = (
        "import asyncio, io, json, sys; "
        "from paper_scraper.integration.runner import stdin_reader_loop; "
        f"cmds = json.dumps({{'type':'analyze_manuscript_document','request_id':'r1','file_path': {str(doc_path)!r}}}) + '\\n' "
        "+ json.dumps({'type':'shutdown','request_id':'r2'}) + '\\n'; "
        "orig_out = sys.stdout; "
        "sys.stdin = io.StringIO(cmds); "
        "out = io.StringIO(); sys.stdout = out; "
        "asyncio.run(stdin_reader_loop()); "
        "sys.stdout = orig_out; "
        "loaded = [m for m in ('scrapy', 'twisted', 'paper_scraper.adapters.registry', 'paper_scraper.spiders') if m in sys.modules]; "
        "resps = [m for m in (json.loads(l) for l in out.getvalue().splitlines() if l.strip()) if m.get('type') == 'response']; "
        "print(json.dumps({'loaded_heavy': loaded, 'responses': resps}))"
    )
    proc = subprocess.run(
        [sys.executable, "-c", script],
        env=env,
        capture_output=True,
        text=True,
        timeout=20,
        check=True,
    )
    summary = json.loads(proc.stdout.strip())
    assert summary["loaded_heavy"] == []
    assert summary["responses"][0]["response_type"] == "analyze_manuscript_document_result"
    assert summary["responses"][0]["payload"]["page_count"] == 5
    assert summary["responses"][1]["response_type"] == "shutdown_ack"

    # Also test real `python -m paper_scraper` sidecar invocation via stdin/stdout pipes
    stdin_payload = (
        json.dumps({
            "type": "analyze_manuscript_document",
            "request_id": "rpc_cli_1",
            "file_path": str(doc_path),
        })
        + "\n"
        + json.dumps({"type": "shutdown", "request_id": "rpc_cli_shut"})
        + "\n"
    )
    cli_proc = subprocess.run(
        [sys.executable, "-m", "paper_scraper"],
        cwd=engine_src,
        env=env,
        input=stdin_payload,
        capture_output=True,
        text=True,
        timeout=20,
        check=True,
    )
    cli_msgs = [json.loads(l) for l in cli_proc.stdout.splitlines() if l.strip()]
    cli_resps = {m["reply_to"]: m for m in cli_msgs if m.get("type") == "response"}
    assert cli_resps["rpc_cli_1"]["response_type"] == "analyze_manuscript_document_result"
    assert cli_resps["rpc_cli_1"]["payload"]["page_count"] == 5
    assert cli_resps["rpc_cli_shut"]["response_type"] == "shutdown_ack"


def test_repo_synthetic_fixtures_consistency():
    fixtures_dir = Path(__file__).resolve().parent.parent.parent / "fixtures" / "documents"
    if not fixtures_dir.exists():
        pytest.skip("Repository document fixtures absent")

    docx_res = analyze_manuscript_document(str(fixtures_dir / "synthetic_paper.docx"))
    assert docx_res["page_count"] == 3
    assert docx_res["table_count"] == 1
    assert docx_res["reference_count"] == 5
    assert docx_res["detected_citation_style"] == "numeric_bracket"
    assert docx_res["declarations_detected"]["ethics"]["detected"] is True
    assert docx_res["declarations_detected"]["conflict_of_interest"]["detected"] is True

    pdf_res = analyze_manuscript_document(str(fixtures_dir / "synthetic_paper.pdf"))
    assert pdf_res["page_count"] == 3
    assert pdf_res["requires_ocr"] is False
    assert pdf_res["table_count"] == 1
    assert pdf_res["reference_count"] == 5
    assert "Page 3 of 3" not in pdf_res["sample_references"][-1]
    assert pdf_res["declarations_detected"]["ethics"]["detected"] is True
    assert pdf_res["declarations_detected"]["conflict_of_interest"]["detected"] is True
