import pytest
from pathlib import Path

fitz = pytest.importorskip("fitz")

from paper_scraper.extractors.pdf_assets import extract_pdf_assets


def _create_sample_research_pdf(path: Path) -> None:
    doc = fitz.open()
    page = doc.new_page(width=595, height=842)
    # Draw a real vector figure rectangle + circle above Figure 1 caption
    page.draw_rect(fitz.Rect(72, 90, 520, 250), color=(0.1, 0.3, 0.7), width=2)
    page.draw_circle(fitz.Point(296, 170), 42, color=(0.8, 0.2, 0.2), fill=(0.95, 0.9, 0.9))
    page.insert_text(
        fitz.Point(72, 272),
        "Figure 1: System pipeline illustrating vector PDF extraction and verification.",
        fontsize=11,
    )
    page.insert_text(
        fitz.Point(72, 330),
        "Table 1: Benchmark F1 scores across evaluation splits.",
        fontsize=11,
    )
    page.insert_text(
        fitz.Point(72, 360),
        "L(theta) = alpha * Precision + beta * Recall (1)",
        fontsize=11,
    )
    doc.save(path)
    doc.close()


def test_extract_pdf_assets_extracts_cropped_figure_table_and_equation(tmp_path: Path):
    pdf_path = tmp_path / "research_sample.pdf"
    out_dir = tmp_path / "assets_out"
    _create_sample_research_pdf(pdf_path)

    report = extract_pdf_assets(str(pdf_path), str(out_dir), max_pages=10, max_assets=20)

    assert report["status"] == "ok"
    assert report["page_count"] == 1
    assert report["is_encrypted"] is False
    assert report["is_scanned"] is False
    assert len(report["pages"]) == 1

    assets = report["assets"]
    fig_assets = [a for a in assets if a["asset_type"] == "figure"]
    tbl_assets = [a for a in assets if a["asset_type"] == "table"]
    eq_assets = [a for a in assets if a["asset_type"] == "equation"]

    assert len(fig_assets) >= 1
    assert fig_assets[0]["image_path"] is not None
    assert Path(fig_assets[0]["image_path"]).is_file()
    assert "Figure 1" in fig_assets[0]["title"]

    assert len(tbl_assets) >= 1
    assert len(eq_assets) >= 1
    assert eq_assets[0]["label"] == "Eq. (1)"


def test_extract_pdf_assets_flags_scanned_blank_pdf_as_ocr_required(tmp_path: Path):
    pdf_path = tmp_path / "blank_scanned.pdf"
    out_dir = tmp_path / "assets_blank"
    doc = fitz.open()
    doc.new_page(width=595, height=842)
    doc.save(pdf_path)
    doc.close()

    report = extract_pdf_assets(str(pdf_path), str(out_dir))
    assert report["is_scanned"] is True
    assert report["status"] == "ocr_required"
    assert report["assets"] == []
