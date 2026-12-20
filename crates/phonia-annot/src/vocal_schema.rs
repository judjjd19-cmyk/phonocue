use serde::{Deserialize, Serialize};

/// 발성 모드 (Phonation / Vocal Register) — 구간(Interval) 라벨용
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VocalRegister {
    Chest,    // 진성
    Mixed,    // 믹스 보이스
    Falsetto, // 가성
    Head,     // 두성
    Whisper,  // 속삭임
    Fry,      // 보컬 프라이
    Shout,    // 샤우팅
    Growl,    // 그로울
}

impl VocalRegister {
    pub fn shortcut(self) -> char {
        match self {
            Self::Chest => '1',
            Self::Mixed => '2',
            Self::Falsetto => '3',
            Self::Head => '4',
            Self::Whisper => '5',
            Self::Fry => '6',
            Self::Shout => '7',
            Self::Growl => '8',
        }
    }
}

/// 공명 위치 (Resonance Placement)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResonanceType {
    Oral,       // 구강
    Nasal,      // 비성
    Pharyngeal, // 인두(조임)
    Twang,      // 트왱
}

/// 잡음/기식 특성 (Noise / Breathiness Quality)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NoiseQuality {
    Clean,   // 깨끗함
    Breathy, // 기식/숨소리 많음
    Raspy,   // 거침/허스키
    Noisy,   // 환경음/잡음 혼입
}

/// 랩·리듬·강세 이벤트 (Prosody & Accent) — 포인트(Point) 라벨용
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccentKind {
    StressPrimary,   // 주강세
    StressSecondary, // 부강세
    BeatOn,          // 정박
    Syncopation,     // 엇박
    LaidBack,        // 레이드백
    Scoop,           // 음정 밀어올리기
    Drop,            // 음정 떨구기
    Stop,            // 끊어치기(글로탈)
    RegisterBreak,   // 진성↔가성 전환부
}

/// 호흡 및 비음성 이벤트 (Non-verbal Events)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NonVerbalEvent {
    BreathIn, // 들숨
    Exhale,   // 날숨
    LipSmack, // 입소리
    Click,    // 클릭 노이즈
    Silence,  // 순수 무음
    Laughter, // 웃음
}

/// 데이터 품질 검수 플래그 (QC Flags)
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QcFlag {
    Ok,       // 정상
    Clip,     // 클리핑
    Reverb,   // 잔향 과다
    Overlap,  // 화자/MR 겹침
    PitchErr, // F0 추출 오류
    Blur,     // 발음 뭉개짐
}

/// 구간(Interval)에 붙는 구조화된 가창/발성 속성
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct VocalIntervalAttrs {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub register: Option<VocalRegister>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resonance: Option<ResonanceType>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub noise_quality: Option<NoiseQuality>,
    /// 기식(숨소리)/잡음 비율 (0.0 = 완전 클린, 1.0 = 매우 거침/잡음)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub breathiness: Option<f32>,
    /// 공명 강도 (0.0 ~ 1.0)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resonance_strength: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub non_verbal: Option<NonVerbalEvent>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub qc_flags: Vec<QcFlag>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// 포인트(Point)에 붙는 랩 강세/전환부 속성
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VocalPointAttrs {
    pub kind: AccentKind,
    /// 강세/이벤트 강도 (0.0 ~ 1.0)
    #[serde(default = "default_strength")]
    pub strength: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

fn default_strength() -> f32 {
    1.0
}

/// AI/MCP 연동 및 학습용 JSONL 레코드 (1줄 = 1클립)
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VocalAnnotationRecord {
    pub clip_id: String,
    pub audio_path: String,
    pub duration_sec: f64,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub intervals: Vec<LabeledInterval>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub points: Vec<LabeledPoint>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub qc_flags: Vec<QcFlag>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LabeledInterval {
    /// Layer identity; absent in legacy vocal JSONL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<String>,
    pub start_sec: f64,
    pub end_sec: f64,
    #[serde(default)]
    pub text: String,
    #[serde(default)]
    pub attrs: VocalIntervalAttrs,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LabeledPoint {
    /// Layer identity; absent in legacy vocal JSONL.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub layer: Option<String>,
    pub time_sec: f64,
    #[serde(default)]
    pub label: String,
    pub attrs: VocalPointAttrs,
}
