# Third-Party Notices

## Runtime Dependencies (`package.json`)

| Package | Version | License | Use |
|---|---|---|---|
| electron | 45.8.2 (bundled runtime) | MIT | Cross-platform desktop shell |
| sql.js | 1.17.0 | MIT (SQLite is public domain) | SQLite compiled to WebAssembly |

Electron bundles Chromium and Node.js; their licence texts ship with the Electron distribution (`LICENSES.chromium.html`, `LICENSE.electron.txt`).

## Optional Local Speech-to-Text Components

Kestrel does not bundle speech model weights. When the user enables local voice input, it uses tools installed on the machine:

| Component | Licence | Notes |
|---|---|---|
| OpenAI Whisper (model architecture and weights) | MIT | Optional local model download verified via pinned SHA-256 |
| faster-whisper | MIT | Python package installed by the user |
| SYSTRAN faster-whisper-tiny (Hugging Face Hub) | MIT | Pinned optional download into user data folder |
| CTranslate2 | MIT | Inference engine used by faster-whisper |
| onnxruntime | MIT | Voice activity detection dependency of faster-whisper |
| NumPy | BSD-3-Clause | Array handling dependency of the local Python worker |
| FFmpeg | GPL/LGPL (external build) | Optional external CLI tool in PATH; not redistributed with this app |

## Optional OS Text-to-Speech & Automation Tools

These are platform-provided or user-installed external tools; none are bundled:
- Windows: `System.Speech`, Win32 UI Automation, `Windows.Media.Ocr` (optional)
- macOS: `say`, `osascript` / Accessibility APIs
- Linux: `espeak-ng` / `espeak` / `spd-say`, `pactl` / `amixer`, `loginctl`, `wmctrl`, `xdotool`, `tesseract`

## Design Reference Acknowledgement (MIT)

Provider-registry concepts, URL normalization constraints, validation stages, and workflow safety principles were informed by public MIT-licensed patterns from Opensky (`https://github.com/saadkamal/opensky`, commit `0a6ff97217bc3d23113c0b79122160ae77ee1ee6`).

```
MIT License

Copyright (c) 2026 Saad Kamal and Opensky contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Perch Research Review (`docs/research.md`)

All Perch code was written fresh in this repository. No source code, assets, artwork, icons, sounds, or UI strings were copied from any reviewed notch, clipboard, meeting, teleprompter, or reminder repository (including MIT-licensed projects). Notably, `jpomykala/NotchPrompter` uses a custom non-commercial licence rather than MIT and was strictly excluded from code reuse.

## Kestrel Meetings Research & Optional Model Notices (`docs/meetings-research.md`)

- **Yogurt (`https://github.com/FrigadeHQ/yogurt`, MIT License):** Studied for dual-track chunked recording, call detection, and local-first meeting note architecture. No Yogurt source code, name, icons, artwork, or UI strings are shipped in Kestrel.
- **Optional Future Models (not bundled, attribution recorded for CC BY 4.0 compliance):**
  - *NVIDIA Parakeet TDT* © NVIDIA Corporation, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). No endorsement implied.
  - *NVIDIA TitaNet-Large* © NVIDIA Corporation, used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). No endorsement implied.

## Bundled Fonts

| Font | File | License | Use |
|---|---|---|---|
| Noto Sans Devanagari (Variable) | `assets/fonts/NotoSansDevanagari.ttf` | SIL Open Font License 1.1 (`assets/fonts/OFL.txt`) | Devanagari script rendering for Hindi UI & messages |

## Development & Test Tools

- Node.js built-in `node:test`, `node:http`, `node:zlib`
- Synthesised test audio fixtures in `test/fixtures/`
