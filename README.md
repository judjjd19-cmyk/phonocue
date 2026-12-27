# PhonoCue

**English** · [한국어](README.ko.md)

**Label audio with an AI agent.** The agent proposes phoneme boundaries and label edits over MCP; you listen, compare, and approve, edit, or reject each draft. Drafts never overwrite your labels — the human keeps control, the agent does the tedious first pass.

Built for singing-voice datasets (DiffSinger-style phoneme labels), where boundary labeling is the slowest part of preparing training data.

Built on [Phonia by mkpoli and contributors](https://github.com/mkpoli/phonia).

![PhonoCue editor with waveform, spectrogram, and phoneme label tier](docs/images/editor.png)

![Agent review panel with proposal progress](docs/images/review.png)
## Features

- **Faster boundary editing.** Move phoneme boundaries by dragging or nudging them in 5 ms steps. Shift-drag pans the shared timeline without moving labels. The label lanes and spectrogram stay aligned while panning and zooming.
- **Listen while labeling.** Click a label to play its range. The speed control offers **0.25×, 0.5×, 0.75×, and 1×**. Slower playback currently lowers pitch.
- **Separate labeling layers.** Keep lyrics, realized pronunciation, syllables, phonemes, notes, performance, phonation, breaths, noise, and quality flags separate. Rhythm and accent use point labels. Checks flag overlapping intervals or duplicate points within the same layer and breaths that overlap labeled speech or singing.
- **Two-way AI chat and review.** Attach a label, a time point, a time range, or a spectrogram box to a message. The connected AI can respond, ask questions, and submit edits as drafts with evidence. Jump to the exact location, compare original and proposed timing by listening, then approve, edit, reject, or defer. Drafts do not overwrite original labels.
- **Model Context Protocol (MCP).** A connected client can read labels, measurements, review context, and the editor's current controls and shortcuts. It can submit drafts and request supported editor actions. Those actions require a click from the reviewer; MCP cannot approve labels, edit originals, or retrieve raw audio.
- **Label-first performance.** The editor renders labels for the current viewport; text edits refresh only the affected row. Pitch, formant, and intensity tracks are off by default and can be enabled when needed. Clicking a label does not trigger those analyses.
- **Training-data checks and export.** Review records export as JSON; approved labels export as JSONL. DiffSinger CSV export requires a gap-free sequence of approved phonemes and no unresolved reviews. These checks do not automatically align lyrics to audio.

## Run locally

From the repository root, with Rust, `wasm-pack`, Bun, and Node.js 20.19+ installed:

```sh
bun install --frozen-lockfile
bun run build
npm ci --prefix tools/review-mcp --ignore-scripts
node tools/review-mcp/server.mjs
```

Configure your MCP client to launch the server over stdio rather than starting it separately when connecting from an AI client. On Windows, the [Codex launcher](tools/review-mcp/Phonia-Codex.cmd) starts Codex with the MCP connection configured; use it in place of the last command. Open the local editor, load a recording, and choose **AI Review → Connect MCP**. See the [setup and tool reference](tools/review-mcp/README.md) (Korean) for details.

## License

[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE).
