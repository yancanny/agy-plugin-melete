# Changelog
## 0.3.3 — 2026.12.12

- Keep the Melete home model capsule automatically synced with Antigravity’s active cloud model when switching from Melete, switching directly in Antigravity, or reopening the panel, while preserving the current model on cancel.
- Read only the visible active Antigravity model selector, fall back to the generic status label when the host model cannot be confirmed, prevent slow state responses from overwriting newer selections, and keep local LiteRT mode independent.

## 0.3.2 — 2026.12.12

- After interrupting a debrief, the panel reliably follows the next review you start.
- You can now interrupt a running debrief without saving a partial review and start again right away. When a debrief fails, safe diagnostic details (failing stage, HTTP status, or error code) appear under the friendly error message.
- On the home page, figures turn and flee as you follow them, then ease back when the pointer moves away.
- Thanks to @Clever530 for the original debrief cancellation and diagnostics implementation and tests.

## 0.3.1 — 2026.12.10

- Review references are checked against their source text before saving. The in-app changelog uses English if the selected translation is unavailable.
- Harden cross-platform folder reveal so directory paths open directly instead of selecting their parent folder.
- Add complete Korean (`한국어`) support across the interface, sidebar entry (`복기`), review prompts, 16-method catalog, offline interactive HTML export, and all 62 Voices entries.
- Add 9-language built-in changelogs (`CHANGELOG.md` + `changelog/<lang>.md`) that automatically match your active plugin language and fall back to English.
- Smooth the Sun/Moon sky orbit into a continuous arc with horizon fade-in/out, eliminating noon/midnight jumps and 6:00/18:00 hard cuts.
- Speed up review generation with memory-only short evidence references (`[E01]` + short anchor verification, backward compatible), shared prefix ordering across the three public domains for provider Prefix Cache (keeping Self-observation strictly user-only), and local incremental session digest caching (cleared on Delete All).

## 0.3.0 — 2026.12.09 Kairos Pro

- Streamline the home screen with an interactive Time Capsule (horizontal year ruler with Jan–Feb YTD indicator) and a Model Capsule opening Antigravity's native model selector with lightweight model guidance.
- Introduce the data-driven "Entering Time-Space" review transition with custom vector dials for all eight civilizations.
- Unify sharing and export into a single panel with "Export detailed interactive HTML", default-on Self-observation checkbox, and cross-platform folder reveal on Windows, macOS, and Linux.
- Quiet the background and align the default 75/25 Random civilization theme, three-layer About display, and built-in Changelog reader.

## 0.2.0

- Use the shared Melete debrief panel and its four domains from Google Antigravity.
- Review the previous year with a separate year-to-date note in January and February, and export local PNGs or interactive offline HTML.
- Discover related workflows and Skills in Your New World and check for updates in About.
