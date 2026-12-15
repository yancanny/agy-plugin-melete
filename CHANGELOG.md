# Changelog
## 0.3.6 — 2026.12.16

- Review progress now shows a green check for finished domains and a writing-pen cue for the active one. The review setup uses the same 360px width as the selectors, expanded More fills the space beside it when one-column width allows, and the confusing cross-card pager is gone.
- One verified quotation is now enough for a single-event card, and prompts ask to cover every direction with even one solid clue. AI-performance evidence no longer repeats the host line and shows the confirmed model instead of an irrelevant agent warning.
- Method cards give How to try the visual priority, include an example for judging the result, and no longer show time estimates.

- Newly generated review cards store the original event title (`eventTitle`) and a judgment-based type title (`title`) separately; the body is assembled so its first paragraph is exactly the event title, followed by a blank line and the analysis. Existing reviews are unchanged.

- The share panel now exports one long PNG, keeps evidence in the detailed HTML, and drops the contradictory privacy promise. Review cards show a short “View basis” link; Settings exposes share defaults. Your New World can follow a chosen review, save methods, and show model-suggested GitHub/community methods from that review.

## 0.3.5 — 2026.12.15

- Fix the "view original context" button on a card evidence so it opens the matching passage, and restore the missing citation-link and page-turner styling in the public plugin builds.

## 0.3.4 — 2026.12.15

- Review cards now open with a clear judgment instead of repeating the event; the concrete event becomes the first sentence of the body. A card expands in place to show why it happens, the evidence, and the full detail; the side drawer, footer citations/marks, and the crescent side accent are gone.
- The home page drops the Voices heading so the quotes start higher and fill the space; the Tools & environment appendix now sits just above the coverage details.
- Judgment labels and direction criteria now read in plain language ("What supports the judgment" / "Another explanation"); prompts ask for a neutral stance but an explicit conclusion when the evidence warrants it, and name AI the way the output language normally does.
- The waiting page now distinguishes scanning, reading, and preparing the local digest, refreshes reading counts every 0.4 seconds, and shows each domain and the summary as queued, writing, or done.
- Antigravity cloud reviews now automatically clean up the temporary conversations created for the current run after saving, defaulting to delete; the setting can switch to archive or keep, and a host delete confirmation automatically falls back to archiving.
- The homepage voices board now shows AI and friend cards in a near-even mix. The extra subtitle and add-card form are gone, and the cards fill the available height on wide screens.
- Time and model capsules now line up at the same width, all eight civilization compasses are more ornate, and dragging the top title area moves the DSH window again.
- Show live reading progress while local records are read. The count comes from local code and adds no model calls.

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
