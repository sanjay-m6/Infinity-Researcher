use std::collections::HashSet;
use std::io::{Cursor, Read};
use std::path::Path;

use quick_xml::events::Event;
use quick_xml::Reader;

use crate::errors::AppError;

const OLE2_MAGIC: &[u8; 8] = b"\xD0\xCF\x11\xE0\xA1\xB1\x1A\xE1";
const ZIP_MAGIC: &[u8; 4] = b"PK\x03\x04";
const FREE_SECT: u32 = 0xFFFF_FFFF;
const END_OF_CHAIN: u32 = 0xFFFF_FFFE;
const FAT_SECT: u32 = 0xFFFF_FFFD;
const DIF_SECT: u32 = 0xFFFF_FFFC;
const MAX_REASONABLE_SECTORS: usize = 200_000;

#[derive(Debug, Clone, Default)]
pub struct ExtractedDocMetadata {
    pub raw_text: String,
    pub detected_subformat: String,
    pub title: Option<String>,
    pub author: Option<String>,
    pub keywords: Vec<String>,
    pub page_count: Option<i64>,
    pub warnings: Vec<String>,
}

/// Extracts readable text and optional document properties from `.doc` bytes,
/// supporting genuine OLE2 Word 97–2003 binaries as well as misnamed `.docx`, `.rtf`, or plain text files.
pub fn extract_doc_from_bytes(bytes: &[u8]) -> Result<ExtractedDocMetadata, AppError> {
    if bytes.is_empty() {
        return Err(AppError::Validation("Uploaded .doc file is empty.".into()));
    }

    if bytes.len() >= 4 && &bytes[..4] == ZIP_MAGIC {
        let mut meta = extract_zip_docx_text_only(bytes)?;
        meta.detected_subformat = "docx_renamed_as_doc".to_string();
        meta.warnings.push(
            "File carries a .doc extension but contains an OOXML (.docx) container; extracted via DOCX parser."
                .to_string(),
        );
        return Ok(meta);
    }

    let trimmed_start = bytes
        .iter()
        .position(|&b| !b.is_ascii_whitespace())
        .map(|idx| &bytes[idx..])
        .unwrap_or(bytes);

    if trimmed_start.starts_with(b"{\\rtf") {
        let rtf_str = String::from_utf8_lossy(bytes);
        let text = strip_rtf_to_text(&rtf_str);
        if text.trim().is_empty() {
            return Err(AppError::Validation(
                "RTF document contained no extractable body text.".into(),
            ));
        }
        return Ok(ExtractedDocMetadata {
            raw_text: text,
            detected_subformat: "rtf_saved_as_doc".to_string(),
            warnings: vec![
                "File uses Rich Text Format (.rtf) under a .doc extension; extracted plain prose."
                    .to_string(),
            ],
            ..Default::default()
        });
    }

    if bytes.len() >= 8 && &bytes[..8] == OLE2_MAGIC {
        return extract_ole2_word_doc(bytes);
    }

    // Check plain UTF-8 / HTML fallback saved with .doc extension
    if !bytes.iter().take(2048).any(|&b| b == 0) {
        let text_raw = String::from_utf8_lossy(bytes).to_string();
        let cleaned = if text_raw.to_ascii_lowercase().contains("<html")
            || text_raw.to_ascii_lowercase().contains("<body")
        {
            strip_basic_html(&text_raw)
        } else {
            text_raw
        };
        if !cleaned.trim().is_empty() {
            return Ok(ExtractedDocMetadata {
                raw_text: cleaned,
                detected_subformat: "text_or_html_saved_as_doc".to_string(),
                warnings: vec![
                    "File is plain text/HTML saved with a .doc extension; extracted readable text."
                        .to_string(),
                ],
                ..Default::default()
            });
        }
    }

    Err(AppError::Validation(
        "Unrecognized .doc binary header. Save as .docx or .pdf if the file is corrupt or legacy encrypted."
            .into(),
    ))
}

pub fn extract_doc_from_path(path: &Path) -> Result<ExtractedDocMetadata, AppError> {
    let bytes = std::fs::read(path)
        .map_err(|e| AppError::Validation(format!("Failed to read .doc file: {}", e)))?;
    extract_doc_from_bytes(&bytes)
}

fn read_u16_le(buf: &[u8], offset: usize) -> Option<u16> {
    buf.get(offset..offset + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
}

fn read_u32_le(buf: &[u8], offset: usize) -> Option<u32> {
    buf.get(offset..offset + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

fn read_i32_le(buf: &[u8], offset: usize) -> Option<i32> {
    buf.get(offset..offset + 4)
        .map(|s| i32::from_le_bytes([s[0], s[1], s[2], s[3]]))
}

#[derive(Debug, Clone)]
struct OleDirEntry {
    name: String,
    obj_type: u8,
    start_sector: u32,
    stream_size: u64,
}

struct OleCfb<'a> {
    data: &'a [u8],
    sector_size: usize,
    mini_sector_size: usize,
    mini_cutoff: u64,
    fat: Vec<u32>,
    mini_fat: Vec<u32>,
    mini_stream: Vec<u8>,
    entries: Vec<OleDirEntry>,
}

impl<'a> OleCfb<'a> {
    fn parse(data: &'a [u8]) -> Result<Self, AppError> {
        if data.len() < 512 || &data[..8] != OLE2_MAGIC {
            return Err(AppError::Validation(
                "Invalid OLE2 Compound Binary File header.".into(),
            ));
        }

        let sector_shift = read_u16_le(data, 30).unwrap_or(9);
        if sector_shift != 9 && sector_shift != 12 {
            return Err(AppError::Validation(format!(
                "Unsupported OLE2 sector shift: {}",
                sector_shift
            )));
        }
        let sector_size = 1usize << sector_shift;
        let mini_shift = read_u16_le(data, 32).unwrap_or(6).min(12);
        let mini_sector_size = 1usize << mini_shift;

        let num_fat_sectors = read_u32_le(data, 44).unwrap_or(0) as usize;
        let first_dir_sector = read_u32_le(data, 48).unwrap_or(END_OF_CHAIN);
        let mini_cutoff = read_u32_le(data, 56).unwrap_or(4096) as u64;
        let first_mini_fat_sector = read_u32_le(data, 60).unwrap_or(END_OF_CHAIN);
        let first_difat_sector = read_u32_le(data, 68).unwrap_or(END_OF_CHAIN);
        let num_difat_sectors = read_u32_le(data, 72).unwrap_or(0) as usize;

        // Collect FAT sector IDs from header DIFAT[0..109] + chained DIFAT sectors
        let mut fat_sector_ids = Vec::with_capacity(num_fat_sectors.min(4096));
        for i in 0..109 {
            if let Some(sid) = read_u32_le(data, 76 + i * 4) {
                if sid < DIF_SECT {
                    fat_sector_ids.push(sid);
                }
            }
        }

        let mut difat_sid = first_difat_sector;
        let mut difat_hops = 0usize;
        while difat_sid < DIF_SECT && difat_hops < num_difat_sectors.min(256) {
            difat_hops += 1;
            let Some(slice) = Self::raw_sector_slice(data, sector_size, difat_sid) else {
                break;
            };
            let entries_per_sec = (sector_size / 4).saturating_sub(1);
            for i in 0..entries_per_sec {
                if let Some(sid) = read_u32_le(slice, i * 4) {
                    if sid < DIF_SECT {
                        fat_sector_ids.push(sid);
                    }
                }
            }
            difat_sid = read_u32_le(slice, entries_per_sec * 4).unwrap_or(END_OF_CHAIN);
        }

        let mut fat = Vec::with_capacity(fat_sector_ids.len() * (sector_size / 4));
        for sid in fat_sector_ids.into_iter().take(MAX_REASONABLE_SECTORS) {
            if let Some(slice) = Self::raw_sector_slice(data, sector_size, sid) {
                for chunk in slice.chunks_exact(4) {
                    fat.push(u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
                }
            }
        }

        let dir_bytes = Self::read_fat_chain(data, sector_size, &fat, first_dir_sector, None)?;
        let mut entries = Vec::new();
        for chunk in dir_bytes.chunks_exact(128) {
            let name_len = (read_u16_le(chunk, 64).unwrap_or(0) as usize).min(64);
            let obj_type = chunk[66];
            if obj_type == 0 {
                continue;
            }
            let name_bytes = &chunk[..name_len];
            let mut u16s = Vec::with_capacity(name_len / 2);
            for pair in name_bytes.chunks_exact(2) {
                let code = u16::from_le_bytes([pair[0], pair[1]]);
                if code == 0 {
                    break;
                }
                u16s.push(code);
            }
            let name = String::from_utf16_lossy(&u16s);
            let start_sector = read_u32_le(chunk, 116).unwrap_or(END_OF_CHAIN);
            let size_low = read_u32_le(chunk, 120).unwrap_or(0) as u64;
            let size_high = if sector_size == 4096 {
                read_u32_le(chunk, 124).unwrap_or(0) as u64
            } else {
                0
            };
            let stream_size = (size_high << 32) | size_low;
            entries.push(OleDirEntry {
                name,
                obj_type,
                start_sector,
                stream_size,
            });
        }

        // Mini-FAT and Root Entry mini-stream
        let mini_fat_bytes = if first_mini_fat_sector < DIF_SECT {
            Self::read_fat_chain(data, sector_size, &fat, first_mini_fat_sector, None)
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        let mut mini_fat = Vec::with_capacity(mini_fat_bytes.len() / 4);
        for chunk in mini_fat_bytes.chunks_exact(4) {
            mini_fat.push(u32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
        }

        let mini_stream = if let Some(root) = entries.iter().find(|e| e.obj_type == 5) {
            if root.start_sector < DIF_SECT && root.stream_size > 0 {
                Self::read_fat_chain(
                    data,
                    sector_size,
                    &fat,
                    root.start_sector,
                    Some(root.stream_size as usize),
                )
                .unwrap_or_default()
            } else {
                Vec::new()
            }
        } else {
            Vec::new()
        };

        Ok(Self {
            data,
            sector_size,
            mini_sector_size,
            mini_cutoff,
            fat,
            mini_fat,
            mini_stream,
            entries,
        })
    }

    fn raw_sector_slice(data: &[u8], sector_size: usize, sid: u32) -> Option<&[u8]> {
        let start = 512usize.checked_add((sid as usize).checked_mul(sector_size)?)?;
        let end = start.checked_add(sector_size)?;
        if end <= data.len() {
            Some(&data[start..end])
        } else if start < data.len() {
            Some(&data[start..])
        } else {
            None
        }
    }

    fn read_fat_chain(
        data: &[u8],
        sector_size: usize,
        fat: &[u32],
        start_sector: u32,
        limit_bytes: Option<usize>,
    ) -> Result<Vec<u8>, AppError> {
        let mut out = Vec::new();
        let mut sid = start_sector;
        let mut visited = HashSet::new();
        let max_hops = fat.len().max(1024).min(MAX_REASONABLE_SECTORS);

        while sid < DIF_SECT && visited.len() < max_hops {
            if !visited.insert(sid) {
                break;
            }
            if let Some(slice) = Self::raw_sector_slice(data, sector_size, sid) {
                out.extend_from_slice(slice);
            } else {
                break;
            }
            if let Some(limit) = limit_bytes {
                if out.len() >= limit {
                    out.truncate(limit);
                    return Ok(out);
                }
            }
            let next = *fat.get(sid as usize).unwrap_or(&END_OF_CHAIN);
            if next == FREE_SECT || next == FAT_SECT || next == DIF_SECT || next == END_OF_CHAIN {
                break;
            }
            sid = next;
        }
        if let Some(limit) = limit_bytes {
            out.truncate(limit);
        }
        Ok(out)
    }

    fn read_stream(&self, name: &str) -> Result<Option<Vec<u8>>, AppError> {
        let Some(entry) = self
            .entries
            .iter()
            .find(|e| e.obj_type == 2 && e.name.eq_ignore_ascii_case(name))
        else {
            return Ok(None);
        };
        if entry.stream_size == 0 || entry.start_sector >= DIF_SECT {
            return Ok(Some(Vec::new()));
        }

        let limit = entry.stream_size as usize;
        if entry.stream_size < self.mini_cutoff && !self.mini_stream.is_empty() {
            let mut out = Vec::with_capacity(limit);
            let mut sid = entry.start_sector;
            let mut visited = HashSet::new();
            while sid < DIF_SECT && visited.len() < MAX_REASONABLE_SECTORS {
                if !visited.insert(sid) {
                    break;
                }
                let start = (sid as usize).saturating_mul(self.mini_sector_size);
                if start >= self.mini_stream.len() {
                    break;
                }
                let end = (start + self.mini_sector_size).min(self.mini_stream.len());
                out.extend_from_slice(&self.mini_stream[start..end]);
                if out.len() >= limit {
                    out.truncate(limit);
                    break;
                }
                sid = *self.mini_fat.get(sid as usize).unwrap_or(&END_OF_CHAIN);
            }
            out.truncate(limit);
            return Ok(Some(out));
        }

        let bytes = Self::read_fat_chain(
            self.data,
            self.sector_size,
            &self.fat,
            entry.start_sector,
            Some(limit),
        )?;
        Ok(Some(bytes))
    }
}

fn extract_ole2_word_doc(bytes: &[u8]) -> Result<ExtractedDocMetadata, AppError> {
    let cfb = OleCfb::parse(bytes)?;
    let word_doc = cfb.read_stream("WordDocument")?.ok_or_else(|| {
        AppError::Validation("Invalid Word .doc container: missing 'WordDocument' stream.".into())
    })?;

    if word_doc.len() < 34 {
        return Err(AppError::Validation(
            "Truncated WordDocument FIB header inside .doc file.".into(),
        ));
    }

    let w_ident = read_u16_le(&word_doc, 0).unwrap_or(0);
    if w_ident != 0xA5EC && w_ident != 0xA5DC {
        return Err(AppError::Validation(format!(
            "Unsupported legacy Word FIB identifier (0x{:04X}).",
            w_ident
        )));
    }

    let flags = read_u16_le(&word_doc, 10).unwrap_or(0);
    if flags & 0x0100 != 0 {
        return Err(AppError::Validation(
            "Legacy .doc file is password-protected or encrypted. Remove protection or export as .docx/.pdf.".into(),
        ));
    }

    let use_table1 = (flags & 0x0200) != 0;
    let table_name = if use_table1 { "1Table" } else { "0Table" };
    let table_stream = cfb.read_stream(table_name)?.or_else(|| {
        cfb.read_stream(if use_table1 { "0Table" } else { "1Table" })
            .ok()
            .flatten()
    });

    let mut warnings = Vec::new();
    let mut raw_text = String::new();

    if let Some(table_bytes) = table_stream.as_deref() {
        if let Some((fc_clx, lcb_clx, ccp_text)) = parse_fib_clx_pointers(&word_doc) {
            if lcb_clx > 0 && (fc_clx as usize) < table_bytes.len() {
                let end = ((fc_clx as usize) + (lcb_clx as usize)).min(table_bytes.len());
                let clx_slice = &table_bytes[fc_clx as usize..end];
                raw_text = decode_word_clx_piece_table(&word_doc, clx_slice, ccp_text);
            }
        }
    }

    // Legacy Word 6.0 / fast-fallback when CLX piece table is absent or yielded empty text
    if raw_text.trim().is_empty() {
        let fc_min = read_u32_le(&word_doc, 0x18).unwrap_or(0) as usize;
        let fc_mac = read_u32_le(&word_doc, 0x1C).unwrap_or(0) as usize;
        if fc_mac > fc_min && fc_mac <= word_doc.len() {
            raw_text = decode_cp1252_slice(&word_doc[fc_min..fc_mac]);
            warnings.push(
                "Used direct FIB fcMin..fcMac stream decoding for pre-Word97 .doc structure."
                    .to_string(),
            );
        }
    }

    let cleaned = normalize_word_text(&raw_text);
    if cleaned.trim().is_empty() {
        return Err(AppError::Validation(
            "Unable to extract readable text from .doc file. Save the document as .docx or .pdf and upload again.".into(),
        ));
    }

    // Optional OLE2 summary metadata (\x05SummaryInformation)
    let mut title = None;
    let mut author = None;
    let mut keywords = Vec::new();
    let mut page_count = None;
    if let Ok(Some(sum_bytes)) = cfb.read_stream("\u{0005}SummaryInformation") {
        let (t, a, kw, pc) = parse_ole_summary_info(&sum_bytes);
        title = t;
        author = a;
        keywords = kw;
        page_count = pc;
    }

    Ok(ExtractedDocMetadata {
        raw_text: cleaned,
        detected_subformat: "ole2_word_doc".to_string(),
        title,
        author,
        keywords,
        page_count,
        warnings,
    })
}

fn parse_fib_clx_pointers(fib: &[u8]) -> Option<(u32, u32, Option<usize>)> {
    // FibBase = 32 bytes
    let csw = read_u16_le(fib, 32)? as usize;
    let after_w = 34 + csw * 2;
    let cslw = read_u16_le(fib, after_w)? as usize;
    let fib_rg_lw_start = after_w + 2;
    let ccp_text = if cslw >= 4 {
        read_i32_le(fib, fib_rg_lw_start + 12)
            .filter(|&v| v > 0)
            .map(|v| v as usize)
    } else {
        None
    };

    let after_lw = fib_rg_lw_start + cslw * 4;
    let cb_rg_fc_lcb = read_u16_le(fib, after_lw)? as usize;
    let pairs_start = after_lw + 2;

    // Pair index 33 inside FibRgFcLcb97 is (fcClx, lcbClx)
    if cb_rg_fc_lcb <= 33 {
        return None;
    }
    let clx_offset = pairs_start + 33 * 8;
    let fc_clx = read_u32_le(fib, clx_offset)?;
    let lcb_clx = read_u32_le(fib, clx_offset + 4)?;
    Some((fc_clx, lcb_clx, ccp_text))
}

fn decode_word_clx_piece_table(word_doc: &[u8], clx: &[u8], ccp_text: Option<usize>) -> String {
    let mut pos = 0usize;
    while pos < clx.len() {
        match clx[pos] {
            0x01 => {
                // RgPrc: 1 byte type + u16 cbGrpprl + data
                let Some(cb) = read_u16_le(clx, pos + 1) else {
                    break;
                };
                pos += 3 + cb as usize;
            }
            0x02 => {
                // Pcdt: 1 byte type + u32 lcb + PlcPcd
                let Some(lcb) = read_u32_le(clx, pos + 1) else {
                    break;
                };
                let plc_start = pos + 5;
                let plc_end = (plc_start + lcb as usize).min(clx.len());
                let plc = &clx[plc_start..plc_end];
                if plc.len() < 12 {
                    break;
                }
                // PlcPcd has (n + 1) CP u32s and n Pcd 8-byte structs => len = 4*(n+1) + 8*n = 12*n + 4
                let n = (plc.len() - 4) / 12;
                let pcds_start = (n + 1) * 4;
                let mut out = String::new();
                let mut total_cps = 0usize;

                for i in 0..n {
                    let Some(cp_start) = read_u32_le(plc, i * 4) else {
                        break;
                    };
                    let Some(cp_end) = read_u32_le(plc, (i + 1) * 4) else {
                        break;
                    };
                    if cp_end <= cp_start {
                        continue;
                    }
                    let char_len = (cp_end - cp_start) as usize;
                    let pcd_off = pcds_start + i * 8;
                    let Some(fc_raw) = read_u32_le(plc, pcd_off + 2) else {
                        break;
                    };
                    let is_compressed = (fc_raw & 0x4000_0000) != 0;
                    let fc_val = (fc_raw & 0x3FFF_FFFF) as usize;

                    let remaining = ccp_text.map(|lim| lim.saturating_sub(total_cps));
                    let take_chars = remaining.map(|r| char_len.min(r)).unwrap_or(char_len);
                    if take_chars == 0 {
                        break;
                    }

                    if is_compressed {
                        let byte_start = fc_val / 2;
                        let byte_end = (byte_start + take_chars).min(word_doc.len());
                        if byte_start < byte_end {
                            out.push_str(&decode_cp1252_slice(&word_doc[byte_start..byte_end]));
                        }
                    } else {
                        let byte_start = fc_val;
                        let byte_end = (byte_start + take_chars * 2).min(word_doc.len());
                        if byte_start + 1 < byte_end {
                            let u16s: Vec<u16> = word_doc[byte_start..byte_end]
                                .chunks_exact(2)
                                .map(|c| u16::from_le_bytes([c[0], c[1]]))
                                .collect();
                            out.push_str(&String::from_utf16_lossy(&u16s));
                        }
                    }

                    total_cps += take_chars;
                    if ccp_text.is_some_and(|lim| total_cps >= lim) {
                        break;
                    }
                }
                return out;
            }
            _ => break,
        }
    }
    String::new()
}

fn decode_cp1252_slice(bytes: &[u8]) -> String {
    bytes
        .iter()
        .map(|&b| match b {
            0x80 => '\u{20AC}',
            0x82 => '\u{201A}',
            0x83 => '\u{0192}',
            0x84 => '\u{201E}',
            0x85 => '\u{2026}',
            0x86 => '\u{2020}',
            0x87 => '\u{2021}',
            0x88 => '\u{02C6}',
            0x89 => '\u{2030}',
            0x8A => '\u{0160}',
            0x8B => '\u{2039}',
            0x8C => '\u{0152}',
            0x8E => '\u{017D}',
            0x91 => '\u{2018}',
            0x92 => '\u{2019}',
            0x93 => '\u{201C}',
            0x94 => '\u{201D}',
            0x95 => '\u{2022}',
            0x96 => '\u{2013}',
            0x97 => '\u{2014}',
            0x98 => '\u{02DC}',
            0x99 => '\u{2122}',
            0x9A => '\u{0161}',
            0x9B => '\u{203A}',
            0x9C => '\u{0153}',
            0x9E => '\u{017E}',
            0x9F => '\u{0178}',
            other => other as char,
        })
        .collect()
}

fn normalize_word_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_field_instr = false;

    for ch in raw.chars() {
        match ch {
            '\u{0013}' => in_field_instr = true,
            '\u{0014}' => in_field_instr = false,
            '\u{0015}' => in_field_instr = false,
            '\r' | '\u{000B}' | '\u{000C}' => {
                if !in_field_instr {
                    out.push('\n');
                }
            }
            '\n' => {
                if !in_field_instr {
                    out.push('\n');
                }
            }
            '\u{0007}' => {
                if !in_field_instr {
                    out.push('\t');
                }
            }
            '\t' => {
                if !in_field_instr {
                    out.push(' ');
                }
            }
            c if c.is_control() => {}
            c => {
                if !in_field_instr {
                    out.push(c);
                }
            }
        }
    }

    // Collapse excessive blank lines while preserving paragraphs
    let mut lines: Vec<String> = Vec::new();
    let mut empty_run = 0usize;
    for line in out.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            empty_run += 1;
            if empty_run <= 1 && !lines.is_empty() {
                lines.push(String::new());
            }
        } else {
            empty_run = 0;
            lines.push(trimmed.to_string());
        }
    }
    lines.join("\n").trim().to_string()
}

fn parse_ole_summary_info(
    bytes: &[u8],
) -> (Option<String>, Option<String>, Vec<String>, Option<i64>) {
    let mut title = None;
    let mut author = None;
    let mut keywords = Vec::new();
    let mut page_count = None;

    if bytes.len() < 48 {
        return (title, author, keywords, page_count);
    }
    let Some(section_offset) = read_u32_le(bytes, 44).map(|v| v as usize) else {
        return (title, author, keywords, page_count);
    };
    if section_offset + 8 > bytes.len() {
        return (title, author, keywords, page_count);
    }
    let prop_count = read_u32_le(bytes, section_offset + 4).unwrap_or(0) as usize;
    for i in 0..prop_count.min(64) {
        let entry_off = section_offset + 8 + i * 8;
        let Some(prop_id) = read_u32_le(bytes, entry_off) else {
            break;
        };
        let Some(rel_off) = read_u32_le(bytes, entry_off + 4) else {
            break;
        };
        let val_off = section_offset + rel_off as usize;
        let Some(vt_type) = read_u32_le(bytes, val_off) else {
            continue;
        };
        if vt_type == 30 {
            // VT_LPSTR
            if let Some(len) = read_u32_le(bytes, val_off + 4) {
                let s_start = val_off + 8;
                let s_end = (s_start + len as usize).min(bytes.len());
                if s_start < s_end {
                    let s = decode_cp1252_slice(&bytes[s_start..s_end])
                        .trim_end_matches('\0')
                        .trim()
                        .to_string();
                    if !s.is_empty() {
                        match prop_id {
                            2 => title = Some(s),
                            4 => author = Some(s),
                            5 => {
                                keywords = s
                                    .split(&[',', ';'][..])
                                    .map(|k| k.trim().to_string())
                                    .filter(|k| k.len() >= 2)
                                    .collect();
                            }
                            _ => {}
                        }
                    }
                }
            }
        } else if vt_type == 3 && prop_id == 14 {
            // VT_I4 PIDSI_PAGECOUNT
            if let Some(pc) = read_i32_le(bytes, val_off + 4) {
                if pc > 0 {
                    page_count = Some(pc as i64);
                }
            }
        }
    }
    (title, author, keywords, page_count)
}

fn extract_zip_docx_text_only(bytes: &[u8]) -> Result<ExtractedDocMetadata, AppError> {
    let cursor = Cursor::new(bytes);
    let mut archive = zip::ZipArchive::new(cursor)
        .map_err(|e| AppError::Validation(format!("Invalid ZIP/DOCX container: {}", e)))?;

    let doc_xml = {
        let mut entry = archive.by_name("word/document.xml").map_err(|_| {
            AppError::Validation("Invalid DOCX archive: missing word/document.xml.".into())
        })?;
        let mut s = String::new();
        entry.read_to_string(&mut s).map_err(|e| {
            AppError::Validation(format!("Failed to read word/document.xml: {}", e))
        })?;
        s
    };

    let mut reader = Reader::from_str(&doc_xml);
    reader.config_mut().trim_text(false);
    let mut buf = Vec::new();
    let mut paragraphs = Vec::new();
    let mut cur = String::new();
    let mut in_p = false;
    let mut in_t = false;

    loop {
        match reader.read_event_into(&mut buf) {
            Ok(Event::Start(ref e)) | Ok(Event::Empty(ref e)) => {
                let lname = e.local_name();
                let local = std::str::from_utf8(lname.as_ref()).unwrap_or("");
                match local {
                    "p" => {
                        in_p = true;
                        cur.clear();
                    }
                    "t" if in_p => in_t = true,
                    "tab" if in_p => cur.push(' '),
                    "br" if in_p => cur.push('\n'),
                    _ => {}
                }
            }
            Ok(Event::Text(e)) if in_p && in_t => {
                if let Ok(t) = e.unescape() {
                    cur.push_str(&t);
                }
            }
            Ok(Event::End(ref e)) => {
                let lname = e.local_name();
                let local = std::str::from_utf8(lname.as_ref()).unwrap_or("");
                match local {
                    "t" => in_t = false,
                    "p" => {
                        if !cur.trim().is_empty() {
                            paragraphs.push(cur.trim().to_string());
                        }
                        in_p = false;
                    }
                    _ => {}
                }
            }
            Ok(Event::Eof) => break,
            Err(_) => break,
            _ => {}
        }
        buf.clear();
    }

    Ok(ExtractedDocMetadata {
        raw_text: paragraphs.join("\n\n"),
        detected_subformat: "docx".to_string(),
        ..Default::default()
    })
}

/// Decodes plain prose from Rich Text Format (.rtf), skipping control groups such as fonttbl/colortbl/stylesheet.
pub fn strip_rtf_to_text(rtf: &str) -> String {
    let bytes = rtf.as_bytes();
    let mut i = 0usize;
    let mut depth = 0usize;
    let mut skip_depth: Option<usize> = None;
    let mut out = String::new();

    while i < bytes.len() {
        let b = bytes[i];
        match b {
            b'{' => {
                depth += 1;
                i += 1;
            }
            b'}' => {
                if skip_depth == Some(depth) {
                    skip_depth = None;
                }
                depth = depth.saturating_sub(1);
                i += 1;
            }
            b'\\' => {
                i += 1;
                if i >= bytes.len() {
                    break;
                }
                let next = bytes[i];
                if next == b'*' {
                    skip_depth.get_or_insert(depth);
                    i += 1;
                    continue;
                }
                if next == b'\'' && i + 2 < bytes.len() {
                    if skip_depth.is_none() {
                        if let Ok(hex_byte) = u8::from_str_radix(&rtf[i + 1..i + 3], 16) {
                            out.push_str(&decode_cp1252_slice(&[hex_byte]));
                        }
                    }
                    i += 3;
                    continue;
                }
                if !next.is_ascii_alphabetic() {
                    if skip_depth.is_none()
                        && (next == b'\\' || next == b'{' || next == b'}' || next == b'%')
                    {
                        out.push(next as char);
                    } else if skip_depth.is_none() && next == b'~' {
                        out.push(' ');
                    }
                    i += 1;
                    continue;
                }
                let start = i;
                while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
                    i += 1;
                }
                let word = &rtf[start..i];
                let num_start = i;
                if i < bytes.len() && (bytes[i] == b'-' || bytes[i].is_ascii_digit()) {
                    i += 1;
                    while i < bytes.len() && bytes[i].is_ascii_digit() {
                        i += 1;
                    }
                }
                let num_str = &rtf[num_start..i];
                if i < bytes.len() && bytes[i] == b' ' {
                    i += 1;
                }
                if matches!(
                    word,
                    "fonttbl"
                        | "colortbl"
                        | "stylesheet"
                        | "info"
                        | "pict"
                        | "object"
                        | "header"
                        | "footer"
                ) {
                    skip_depth.get_or_insert(depth);
                } else if skip_depth.is_none() {
                    match word {
                        "par" | "line" => out.push('\n'),
                        "tab" => out.push(' '),
                        "u" => {
                            if let Ok(code) = num_str.parse::<i32>() {
                                let ucode = if code < 0 {
                                    (code + 65536) as u32
                                } else {
                                    code as u32
                                };
                                if let Some(c) = char::from_u32(ucode) {
                                    out.push(c);
                                }
                            }
                        }
                        _ => {}
                    }
                }
            }
            b'\r' | b'\n' => i += 1,
            _ => {
                if skip_depth.is_none() {
                    out.push(b as char);
                }
                i += 1;
            }
        }
    }
    normalize_word_text(&out)
}

fn strip_basic_html(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let mut in_tag = false;
    for ch in html.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            c if !in_tag => out.push(c),
            _ => {}
        }
    }
    normalize_word_text(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn build_minimal_ole2_doc(sample_text: &str, compressed: bool, encrypted: bool) -> Vec<u8> {
        let sector_size = 512usize;
        // Build WordDocument FIB + text bytes
        let mut word_doc = vec![0u8; 512];
        // FibBase: wIdent = 0xA5EC, flags at 10
        word_doc[0..2].copy_from_slice(&0xA5ECu16.to_le_bytes());
        let mut flags: u16 = 0x0200; // fWhichTblStm = 1Table
        if encrypted {
            flags |= 0x0100;
        }
        word_doc[10..12].copy_from_slice(&flags.to_le_bytes());

        // csw = 0 -> after_w = 34
        word_doc[32..34].copy_from_slice(&0u16.to_le_bytes());
        // cslw = 4 -> 16 bytes
        word_doc[34..36].copy_from_slice(&4u16.to_le_bytes());
        let char_count = sample_text.chars().count() as i32;
        word_doc[36 + 12..36 + 16].copy_from_slice(&char_count.to_le_bytes());
        // cbRgFcLcb = 34 pairs
        let pairs_meta_off = 36 + 16;
        word_doc[pairs_meta_off..pairs_meta_off + 2].copy_from_slice(&34u16.to_le_bytes());
        let pairs_start = pairs_meta_off + 2;

        // Place actual text at offset 4096 inside WordDocument
        let text_offset = 4096usize;
        word_doc.resize(text_offset, 0);
        if compressed {
            word_doc.extend_from_slice(sample_text.as_bytes());
        } else {
            for unit in sample_text.encode_utf16() {
                word_doc.extend_from_slice(&unit.to_le_bytes());
            }
        }
        while word_doc.len() < 4608 {
            word_doc.push(0);
        }

        // Build 1Table CLX at offset 0
        // Pcdt: type 0x02 + lcb (u32) + CP[0]=0, CP[1]=char_count + Pcd (8 bytes)
        let mut table1 = vec![0u8; 512];
        let plc_len: u32 = 4 * 2 + 8; // 16 bytes
        table1[0] = 0x02;
        table1[1..5].copy_from_slice(&plc_len.to_le_bytes());
        table1[5..9].copy_from_slice(&0u32.to_le_bytes());
        table1[9..13].copy_from_slice(&(char_count as u32).to_le_bytes());
        let fc_encoded: u32 = if compressed {
            ((text_offset * 2) as u32) | 0x4000_0000
        } else {
            text_offset as u32
        };
        // Pcd is 8 bytes: 2 bytes attr + 4 bytes fc + 2 bytes prm
        table1[15..19].copy_from_slice(&fc_encoded.to_le_bytes());

        let clx_pair_off = pairs_start + 33 * 8;
        word_doc[clx_pair_off..clx_pair_off + 4].copy_from_slice(&0u32.to_le_bytes());
        word_doc[clx_pair_off + 4..clx_pair_off + 8].copy_from_slice(&21u32.to_le_bytes());

        // Assemble minimal OLE2 CFB:
        // Header (512 bytes)
        // Sector 0: FAT
        // Sector 1: Directory (Root + WordDocument + 1Table)
        // Sectors 2..2+wd_secs: WordDocument
        // Sector 2+wd_secs: 1Table
        let wd_secs = word_doc.len().div_ceil(sector_size);
        let tbl_secs = table1.len().div_ceil(sector_size);
        let wd_start = 2u32;
        let tbl_start = wd_start + wd_secs as u32;
        let total_secs = 2 + wd_secs + tbl_secs;

        let mut cfb = vec![0u8; 512 + total_secs * sector_size];
        cfb[..8].copy_from_slice(OLE2_MAGIC);
        cfb[24..26].copy_from_slice(&0x003Eu16.to_le_bytes());
        cfb[26..28].copy_from_slice(&0x0003u16.to_le_bytes());
        cfb[28..30].copy_from_slice(&0xFFFEu16.to_le_bytes());
        cfb[30..32].copy_from_slice(&9u16.to_le_bytes()); // 512
        cfb[32..34].copy_from_slice(&6u16.to_le_bytes());
        cfb[44..48].copy_from_slice(&1u32.to_le_bytes()); // 1 FAT sector
        cfb[48..52].copy_from_slice(&1u32.to_le_bytes()); // Dir sector 1
        cfb[56..60].copy_from_slice(&4096u32.to_le_bytes()); // mini cutoff
        cfb[60..64].copy_from_slice(&END_OF_CHAIN.to_le_bytes());
        cfb[68..72].copy_from_slice(&END_OF_CHAIN.to_le_bytes());
        for idx in 0..109 {
            let val = if idx == 0 { 0u32 } else { FREE_SECT };
            cfb[76 + idx * 4..80 + idx * 4].copy_from_slice(&val.to_le_bytes());
        }

        // Write FAT in Sector 0
        let fat_base = 512;
        let set_fat = |buf: &mut [u8], sid: usize, val: u32| {
            buf[fat_base + sid * 4..fat_base + sid * 4 + 4].copy_from_slice(&val.to_le_bytes());
        };
        for i in 0..128 {
            set_fat(&mut cfb, i, FREE_SECT);
        }
        set_fat(&mut cfb, 0, FAT_SECT);
        set_fat(&mut cfb, 1, END_OF_CHAIN);
        for i in 0..wd_secs {
            let sid = wd_start as usize + i;
            let next = if i + 1 < wd_secs {
                (sid + 1) as u32
            } else {
                END_OF_CHAIN
            };
            set_fat(&mut cfb, sid, next);
        }
        for i in 0..tbl_secs {
            let sid = tbl_start as usize + i;
            let next = if i + 1 < tbl_secs {
                (sid + 1) as u32
            } else {
                END_OF_CHAIN
            };
            set_fat(&mut cfb, sid, next);
        }

        // Write Directory in Sector 1
        let dir_base = 512 + sector_size;
        let write_dir_entry =
            |buf: &mut [u8], slot: usize, name: &str, obj_type: u8, start: u32, size: u32| {
                let off = dir_base + slot * 128;
                let mut u16_bytes = Vec::new();
                for u in name.encode_utf16() {
                    u16_bytes.extend_from_slice(&u.to_le_bytes());
                }
                u16_bytes.extend_from_slice(&0u16.to_le_bytes());
                let copy_len = u16_bytes.len().min(64);
                buf[off..off + copy_len].copy_from_slice(&u16_bytes[..copy_len]);
                buf[off + 64..off + 66].copy_from_slice(&(copy_len as u16).to_le_bytes());
                buf[off + 66] = obj_type;
                buf[off + 116..off + 120].copy_from_slice(&start.to_le_bytes());
                buf[off + 120..off + 124].copy_from_slice(&size.to_le_bytes());
            };
        write_dir_entry(&mut cfb, 0, "Root Entry", 5, END_OF_CHAIN, 0);
        write_dir_entry(
            &mut cfb,
            1,
            "WordDocument",
            2,
            wd_start,
            word_doc.len() as u32,
        );
        write_dir_entry(&mut cfb, 2, "1Table", 2, tbl_start, table1.len() as u32);

        // Copy WordDocument and 1Table payloads
        let wd_off = 512 + (wd_start as usize) * sector_size;
        cfb[wd_off..wd_off + word_doc.len()].copy_from_slice(&word_doc);
        let tbl_off = 512 + (tbl_start as usize) * sector_size;
        cfb[tbl_off..tbl_off + table1.len()].copy_from_slice(&table1);

        cfb
    }

    #[test]
    fn extracts_compressed_and_utf16_ole2_word_doc_streams() {
        let msg = "Abstract\rThis study investigates neural retrieval methods [1].\r1. Introduction\rDense indexing reduces query latency.";
        let doc_bytes = build_minimal_ole2_doc(msg, true, false);
        let res = extract_doc_from_bytes(&doc_bytes).expect("should parse compressed OLE2 doc");
        assert_eq!(res.detected_subformat, "ole2_word_doc");
        assert!(res.raw_text.contains("neural retrieval methods [1]"));
        assert!(res
            .raw_text
            .contains("Dense indexing reduces query latency."));

        let utf16_msg = "Abstract\rMultilingual transformers preserve α/β ratios cleanly.";
        let doc_u16 = build_minimal_ole2_doc(utf16_msg, false, false);
        let res_u16 = extract_doc_from_bytes(&doc_u16).expect("should parse UTF-16LE OLE2 doc");
        assert!(res_u16.raw_text.contains("α/β ratios"));
    }

    #[test]
    fn rejects_encrypted_ole2_doc_and_extracts_rtf_saved_as_doc() {
        let encrypted_bytes = build_minimal_ole2_doc("Protected text", true, true);
        let err = extract_doc_from_bytes(&encrypted_bytes).unwrap_err();
        assert!(err.to_string().contains("password-protected"));

        let rtf = br"{\rtf1\ansi{\fonttbl\f0 Times New Roman;}\pard Abstract\par Methods achieve 94.2\% precision.\par}";
        let rtf_res = extract_doc_from_bytes(rtf).expect("should parse RTF fallback");
        assert_eq!(rtf_res.detected_subformat, "rtf_saved_as_doc");
        assert!(rtf_res
            .raw_text
            .contains("Methods achieve 94.2% precision."));
    }
}
