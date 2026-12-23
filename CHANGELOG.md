# Changelog

## SAILDive 0.9.11 · Multi-step task continuity

- Keep a task alive after a recoverable Guard stop (the target changed, the page was still loading, or an action had no visible effect): take a fresh screenshot, let the model replan, and count up to three recoveries toward the preserved 64-round and new 10-minute limits. A stopped input is never replayed.
- When the model stops after an unverified action, require up to two fresh-screen verification rounds before accepting its answer. Ending with an unresolved check now reports `model_stopped` instead of clearing the task.
- Keep asking for a corrected plan when a model batch is rejected (up to three times), as no input ran; after an eligible whole-task failure, automatically retry the same request from fresh observation up to three times. User control, refused consent, credentials and quota failures are never auto-retried.
- Add a local JSONL task journal with a unique task id, state and outcome, model round types, Guard results, recovery events and a bounded, redacted record. Files live under `logs/tasks/` and contain no screenshots, typed step text or keys.
- LocalVision’s repeated-plan early exit is now a bounded recovery round. Failed stale close-up reads no longer consume the three-close-up allowance.

- Allow function keys F1–F12 in the shortcut validator and all desktop drivers, so Alt+F4 can close the browser window instead of failing with `Unsupported shortcut`.
- Teach the model to delete text with a keyboard step after a focus click: use press text `primary+a` then press text `backspace`, and do not click the field again after it looks unchanged. For a known word it now counts the characters and sends one press backspace step per character, then inspects what remains; Guard feedback and the `Invalid text` hint repeat the example.
- A ChatCompletions response with more than one parallel desktop call is rejected without any input and re-asked one call at a time within the recovery budget.
## SAILDive 0.9.10 · Windows display adaptation

- Choose the foreground window’s monitor at the start of a Windows request, with an explicit monitor choice available in Settings. Invalidate an old capture stream when the selected monitor or layout changes.
- Validate the native pixel rectangle of each monitor against per-display Electron DPI conversion, including negative origins and rotated layouts. Reject a captured frame with a conflicting aspect ratio.
- Preserve fractional control centers, verify that the borrowed cursor reached the intended pixel, and reject out-of-range or unrepresentable absolute mouse coordinates.
- Support relocatable local CPU speech runtimes for packaged models, in addition to existing Python venv installations.
- The public preview uses licensed upstream icon artwork and X-ASR/Whisper. Optional SenseVoice weights may be prepared using the speech setup guide.


## Persistent voice transcript

- Keep the recognized utterance visible through the current voice task and display tool status separately.
- Render partial and final transcription as a centered, smoothly advancing text track with new graphemes rising into focus and older text fading off the left edge.
- On supported Windows desktops, exclude the live bar from screen capture while preserving the existing target-overlap and capture-failure protection.

## Windows native identity

- Give the Windows build its own SAILDive executable, product metadata, AppUserModelID and profile directory.
- Align installer and release asset names with SAILDive; use the independent repository update catalog.
- Migrate previously installed Windows user data before first launch when replacing a localized OpenSky installation.

## UI refinement after the source preview

- Morph the floating settings surface over 460ms with continuous height and width transitions; fade the outgoing panel as it folds.
- Extend the selected-segment and page animation with a gentler ease-out and preserve reduced-motion support.
- Render a pale sky-blue mountain and cloud scene throughout AI configuration and make service cards lighter and more responsive.

## SAILDive 0.9.9 source preview

Base: [OpenSky v0.9.9](https://github.com/saadkamal/opensky/tree/v0.9.9), commit `5002669de200dae9b1a6c90ec9d8ddf08aa465a3`.

### Desktop automation

- Increase the DeepSeek Windows screen-sharing resolution ceiling to 2560px and adjust capture quality.
- Improve the relationship between a control's bounds, the screenshot comparison area and the pointer location. Limit nearby-pixel matching to ordinary unnamed clicks under additional window and input-state checks.
- Reduce false target-change pauses caused by motion elsewhere on the screen. Revalidate the original target and stop when the required identity or outcome cannot be verified.
- On recoverable target-change or verification failure, skip the current operation and keep the voice session available for the next instruction.
- Support Windows key actions and resolve generic browser-launch instructions to Edge on Windows.

### Speech

- Add optional CPU SenseVoiceSmall int8 and X-ASR-zh-en recognition servers with Whisper fallback.
- Add Chinese command vocabulary and phonetic correction, including a confirmation prompt for lower-confidence suggestions.

### Interface

- Rename the application to SAILDive and introduce sky-blue surfaces.
- Use a compact, rounded 20px pointer and improve its motion lifecycle.
- Restore the upstream two-layer microphone waveform.
- Animate forward/back settings navigation and the segmented selection control. Keep controls mounted while their selection animations complete.

### Distribution

- Retain upstream history and MIT license; add a source-only preview, no unverified installer or model binaries.
- Public source builds use a separate release catalog and upstream licensed application artwork.
- Source-level regression tests are included. Clean-install packaging and end-to-end verification across machines remain pending.
