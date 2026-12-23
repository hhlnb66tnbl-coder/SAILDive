# SAILDive · 航行游

[简体中文](README.md) | English

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**A Windows 11–focused AI desktop automation project** with improved Chinese voice input, target verification and a sky-blue interface. SAILDive is an independent community fork of [OpenSky v0.9.9](https://github.com/saadkamal/opensky/tree/v0.9.9), maintained by `hhlnb66tnbl-coder`.

> Windows x64 preview 0.9.11. Read the [v0.9.11 release notes](https://github.com/hhlnb66tnbl-coder/SAILDive/releases/tag/v0.9.11). This release provides source only, not a rebuilt installer. Native clicks were tested on a Windows 11 2560×1440 desktop, with simulated mixed-DPI and multiple-monitor layouts. The source uses the upstream licensed icon, portable CPU X-ASR and Whisper; SenseVoice is optional. Real testing across additional computers is pending.

## What changed?

| Area | SAILDive changes |
| --- | --- |
| Display adaptation | Automatically select the foreground monitor for each request, map to native physical pixels across mixed-DPI layouts, and reject mismatched capture geometry. |
| Target precision | The DeepSeek path permits screenshots with a longest edge of up to 2560 px; close-ups, comparison regions, Windows UI Automation and window checks work together to reduce false target changes. |
| Execution | Improved click regions, change detection, waits and result checks. Stop the operation when the target is invalid or the intended outcome cannot be verified. |
| Voice continuity | After supported recoverable errors, end the current command and resume listening; manual Stop and action approvals remain separate. |
| Chinese ASR | Optional local CPU SenseVoiceSmall int8 and X-ASR-zh-en, with Whisper fallback in automatic mode. Contextual, pinyin-based corrections for common desktop commands. |
| DeepSeek | Preserves model selection, adjusts tool and result handling, and disables extra reasoning on this path. The selected model and service determine actual vision capability. |
| Windows | Windows key and common shortcuts; generic browser-opening commands prefer Microsoft Edge. |
| Interface | Sky-blue surfaces, rounded 20 px pointer, less repeated click-animation flicker, two-layer microphone waveform and animated settings navigation. |

See [the changelog](CHANGELOG.md) for details.

## Run from source

Prerequisites: Windows 11 x64, Git, Node.js 24 and npm. Start with an isolated test desktop or a simple window containing no sensitive information.

```powershell
git clone https://github.com/hhlnb66tnbl-coder/SAILDive.git
cd SAILDive
node scripts/check-lockfile.js
npm ci --ignore-scripts
node node_modules/electron/install.js
npm start
```

The explicit Electron installer downloads its runtime. Run `npm run servers` only if you need the upstream Whisper or local vision runtime; this downloads or builds additional dependencies. A Windows x64 installer build can be attempted with `npm run dist -- --win --x64 --publish never`; clean-machine installation remains unverified.

- [Windows first-run walkthrough and troubleshooting (Chinese)](docs/saildive-start.md)
- [Local speech-backend setup (Chinese)](docs/saildive-asr.md)
- [Release validation checklist (Chinese)](docs/saildive-release-checklist.md)

### Voice and models

Choose the AI provider and a supported model in Settings → Your AI. Use your own API key when required. When using a cloud model, prompts and screenshots may be sent to that provider and incur charges. Local CPU speech transcription itself requires no paid API. In automatic mode with Simplified Chinese, the app looks for complete installed SenseVoice, X-ASR and Whisper backends in that order; the model weights and Python environments are not included in Git.

## Safe first use

Use an empty test window. Start with a local command such as `label Hello`, followed by a simple navigation command. Check target selection before more complex tasks. **Stop ends pending work, not actions that already reached another app.** Do not publish private screenshots, logs, recordings or keys.

See [security and privacy](SECURITY.md) for the inherited safety design and [the source preview guide](docs/saildive-start.md) for current fork-specific testing advice.

## Tests

```powershell
node --test test/precision-upgrade.test.js test/target-check.test.js test/voice-continuation.test.js test/win-key.test.js test/saildive-ui.test.js
npm test
```

These regression tests use fixtures and mock drivers. Passing tests are not evidence of a flawless real desktop, speech accuracy across accents or a verified release package. Report reproducible issues in [this fork's issue tracker](https://github.com/hhlnb66tnbl-coder/SAILDive/issues) and use synthetic data only.

## Credits and license

SAILDive builds on [OpenSky](https://github.com/saadkamal/opensky) by Saad Kamal and all of its contributors. The original Git history and [MIT license](LICENSE) are preserved. [The upstream README](README.upstream.md) and inherited documentation remain available. The upstream announcement and governance describe the upstream project, not SAILDive's independent maintainer.

Optional models, speech engines and dependencies have their own licenses. User recordings, screenshots, credentials, local settings, and locally customized artwork are not distributed as part of the public source.
