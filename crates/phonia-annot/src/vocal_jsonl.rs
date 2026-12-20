use crate::vocal_schema::VocalAnnotationRecord;
use std::io::{BufRead, Write};

#[derive(Debug)]
pub enum VocalJsonlError {
    Io(std::io::Error),
    Json(serde_json::Error),
    Validation { line: usize, message: String },
}

impl std::fmt::Display for VocalJsonlError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Io(e) => write!(f, "IO error: {e}"),
            Self::Json(e) => write!(f, "JSON error: {e}"),
            Self::Validation { line, message } => {
                write!(f, "Validation error at line {line}: {message}")
            }
        }
    }
}

impl std::error::Error for VocalJsonlError {}

impl From<std::io::Error> for VocalJsonlError {
    fn from(e: std::io::Error) -> Self {
        Self::Io(e)
    }
}

impl From<serde_json::Error> for VocalJsonlError {
    fn from(e: serde_json::Error) -> Self {
        Self::Json(e)
    }
}

/// 단일 레코드 정합성 검사 (시간 범위, 0.0~1.0 수치 범위)
pub fn validate_record(record: &VocalAnnotationRecord) -> Result<(), String> {
    if record.duration_sec <= 0.0 || !record.duration_sec.is_finite() {
        return Err("duration_sec must be finite and > 0.0".to_string());
    }

    for (idx, iv) in record.intervals.iter().enumerate() {
        if iv.start_sec < 0.0 || iv.end_sec <= iv.start_sec || iv.end_sec > record.duration_sec + 1e-3 {
            return Err(format!(
                "interval[{idx}] invalid range: {}..{} (duration={})",
                iv.start_sec, iv.end_sec, record.duration_sec
            ));
        }
        if let Some(b) = iv.attrs.breathiness {
            if !(0.0..=1.0).contains(&b) {
                return Err(format!("interval[{idx}] breathiness out of 0..=1: {b}"));
            }
        }
        if let Some(r) = iv.attrs.resonance_strength {
            if !(0.0..=1.0).contains(&r) {
                return Err(format!("interval[{idx}] resonance_strength out of 0..=1: {r}"));
            }
        }
    }

    for (idx, pt) in record.points.iter().enumerate() {
        if pt.time_sec < 0.0 || pt.time_sec > record.duration_sec + 1e-3 {
            return Err(format!(
                "point[{idx}] time_sec out of range: {} (duration={})",
                pt.time_sec, record.duration_sec
            ));
        }
        if !(0.0..=1.0).contains(&pt.attrs.strength) {
            return Err(format!("point[{idx}] strength out of 0..=1: {}", pt.attrs.strength));
        }
    }

    Ok(())
}

/// 레코드 목록을 JSONL(1줄 = 1클립) 형식으로 직렬화
pub fn write_jsonl<W: Write>(
    writer: &mut W,
    records: &[VocalAnnotationRecord],
) -> Result<(), VocalJsonlError> {
    for (idx, record) in records.iter().enumerate() {
        validate_record(record).map_err(|message| VocalJsonlError::Validation {
            line: idx + 1,
            message,
        })?;
        serde_json::to_writer(&mut *writer, record)?;
        writer.write_all(b"\n")?;
    }
    Ok(())
}

/// JSONL 스트림을 읽어 검증된 레코드 목록으로 역직렬화
pub fn read_jsonl<R: BufRead>(reader: R) -> Result<Vec<VocalAnnotationRecord>, VocalJsonlError> {
    let mut records = Vec::new();
    for (idx, line) in reader.lines().enumerate() {
        let line_no = idx + 1;
        let line = line?;
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let record: VocalAnnotationRecord = serde_json::from_str(trimmed)?;
        validate_record(&record).map_err(|message| VocalJsonlError::Validation {
            line: line_no,
            message,
        })?;
        records.push(record);
    }
    Ok(records)
}
