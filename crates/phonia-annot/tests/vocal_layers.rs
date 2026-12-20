use phonia_annot::vocal_jsonl::{read_jsonl, write_jsonl};
use std::io::Cursor;

#[test]
fn jsonl_round_trip_preserves_simultaneous_layers_and_legacy_rows() {
    let input = concat!(
        r#"{"clip_id":"old","audio_path":"old.wav","duration_sec":1.0,"intervals":[{"start_sec":0.0,"end_sec":0.2,"text":"old"}]}"#,
        "\n",
        r#"{"clip_id":"take","audio_path":"take.wav","duration_sec":1.0,"intervals":[{"layer":"phoneme","start_sec":0.0,"end_sec":0.2,"text":"a"},{"layer":"phonation","start_sec":0.0,"end_sec":0.2,"attrs":{"register":"chest"}}],"points":[{"layer":"rhythm","time_sec":0.1,"attrs":{"kind":"beat_on"}}]}"#,
        "\n"
    );
    let data = read_jsonl(Cursor::new(input)).unwrap();
    assert!(data[0].intervals[0].layer.is_none());
    let mut out = Vec::new();
    write_jsonl(&mut out, &data).unwrap();
    let restored = read_jsonl(Cursor::new(out)).unwrap();
    let intervals = &restored[1].intervals;
    assert_eq!(intervals[0].layer.as_deref(), Some("phoneme"));
    assert_eq!(intervals[1].layer.as_deref(), Some("phonation"));
    assert_eq!(restored[1].points[0].layer.as_deref(), Some("rhythm"));
}
