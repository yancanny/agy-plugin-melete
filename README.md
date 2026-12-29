# Melete for Antigravity

**Melete 2026.12.30 · Mneme Pro · 0.9.24**

[简体中文](README.zh-CN.md) · English · [Español](README.es.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Français](README.fr.md) · [Deutsch](README.de.md) · [Русский](README.ru.md) · [Português](README.pt.md)

Reflect on how you work with AI. After installing, type `/melete` in Google Antigravity.

The interface and in-app changelog are available in nine languages.

**In your AI agent chat, say**

```text
Help me install agy-plugin-melete from GitHub.
```

**Choose your Melete**

[Melete Skill](https://github.com/yancanny/melete-skill) · [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) · [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) · [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) · [Melete Desktop](https://github.com/yancanny/chatgpt-plugin-melete)

All editions share the four-mirror framework: how you use AI, how AI performed, social interaction, and self-observation.

### Fictional example

![Fictional example · Melete](https://raw.githubusercontent.com/yancanny/agy-plugin-melete/main/docs/demo/en.png)

- **I tried to cut a meeting and ended up rehearsing five conversations with AI.**
- **I ran an A/B test overnight. The agent had set up both groups the same way.**
- **Turn your workflow into a Skill** · **Ask AI to quiz you after studying**

## Highlights

- **Local-first with optional cloud mode**: Reviews only Antigravity history in your selected range. Uses the on-device LiteRT model by default; if you explicitly enable cloud mode, locally cropped and redacted excerpts are handled by Antigravity's currently selected cloud model.
- **Isolated local storage**: Desktop reviews are saved under `~/.melete/antigravity/reviews/` (both JSON and Markdown), separated from DSH's `~/.melete/reviews/`, with symlink escape checks.
- **Verifiable citations & unified exports**: Every observation links back to concrete session citations. Export one long PNG or a detailed interactive offline HTML report from one panel, with a shared toggle for Self-observation (included by default inside a sealed envelope).
- **Flexible entry points**: Fixed **Debrief** button in the sidebar (via the optional reversible local bridge), `/melete` in chat, or starter prompts under **Customizations → Installed → Melete**.

## Compare Melete versions

All versions share the same four-mirror framework (how you use AI, how AI performed, social interaction, and self-observation). They mainly differ in **where they run and which histories they read**:

| Version | How to use it | What history it reads | Interface & highlights | Best for |
|---|---|---|---|---|
| [Melete Skill](https://github.com/yancanny/melete-skill) | Drop it into any AI tool that supports Skills (or upload the guide to web chat) and ask for a review | Records from multiple AI tools (DSH, Claude Code, Codex, WorkBuddy), uploaded export files, or current chat memory | No separate UI — delivers the review in chat with local PNGs where supported, then offers interactive HTML | People who use several AI tools or want to try Melete right inside chat |
| [Melete for DSH](https://github.com/yancanny/dsh-plugin-melete) | Enable it in DSH Plugins and open **Debrief** in the sidebar | DSH local history only | **Full-featured reference**: shared 8-civilization UI, Time Capsule, Voices stream, method library, 9 languages, unified PNG & interactive HTML export, plus **tool & plugin usage stats** | Daily DSH users who want the richest visual experience and tool-usage insights |
| [Melete for Antigravity](https://github.com/yancanny/agy-plugin-melete) | Type `/melete` in Antigravity (or add the optional local helper for a fixed sidebar button) | Antigravity local history only | Same shared 8-civilization UI as DSH; **runs an on-device model offline by default**, and only sends redacted summaries to a cloud model (with file tools locked) if you explicitly turn cloud mode on | Antigravity users who want the full UI while keeping strict control over offline vs. cloud processing |
| [Melete Desktop preview](https://github.com/yancanny/chatgpt-plugin-melete) | Install in Codex and ask to open Melete | Selected material in this conversation | Uses the host model and exports only the first three domains. Desktop panels in Work and Codex await verification | Reviewing one selected exchange |
| [Melete for Magpie](https://github.com/yancanny/magpie-plugin-melete) | Install in Magpie and open **Melete Debrief** in the sidebar | DSH and Codex (**can select both for a joint review**) | Same shared 8-civilization UI and 9 languages; **each AI reads only its own history in isolation**, and source badges are re-verified when combined | People who use both DSH and Codex and want a combined cross-agent review |

## Structure

- `plugin.json`: Antigravity plugin manifest with native display name and starter prompts
- `skills/melete/`: Bundled Melete core Skill and Lens
- `src/`: Antigravity log digest, isolated storage, loopback bridge, sidebar/panel adapter, attach-only CDP injector, and installer
- `hooks.json`: Antigravity session hook used for cloud debriefs
- `bin/melete-agy-bridge.js`: Local companion bridge CLI (`start` / `stop` / `status` / `install` / `uninstall`)
- `dist/`: Shared UI synced from `dsh-plugin-melete` and prebuilt React runtime
- `test/`: Synthetic DOM, bridge security, and export test suite

## Local bridge setup & uninstall (reversible)

Requirements: Node.js 22+ and Antigravity desktop with local CDP enabled.

```bash
# 1. Run in the foreground once (recommended for testing; Ctrl+C exits cleanly)
npm run bridge:start

# 2. Or install as a user LaunchAgent (removable anytime)
npm run bridge:install

# 3. Check status / stop / uninstall (keeps ~/.melete/antigravity/reviews/)
npm run bridge:status
npm run bridge:stop
npm run bridge:uninstall
```

Default on-device reviews use [Antigravity SDK LiteRT models](https://antigravity.google/docs/sdk/local-models/). To use Antigravity's currently selected cloud model, install the Melete plugin in Antigravity and run `MELETE_ANTIGRAVITY_CLOUD=1 npm run bridge:install` (switch back with `MELETE_ANTIGRAVITY_CLOUD=0 npm run bridge:install`).

## Security & license

The companion bridge binds strictly to loopback (`127.0.0.1` / `::1`), verifies `Host`, desktop `Origin`, and session tokens, never exposes raw transcript routes, and blocks symlink escapes.

Code: starting from v0.4.0, Melete author-owned code and bundled `skills/melete/` code switched from Apache-2.0 to **MITNC-1.1** (custom source-available license, `LicenseRef-MITNC-1.1`, see [LICENSE](LICENSE)). Prior external contributions (`Clever530`) remain under Apache-2.0 (see [LICENSE-APACHE-2.0](LICENSE-APACHE-2.0) and [NOTICE](NOTICE)), and prior Apache-2.0 releases (`<= v0.3.9`) retain their original authorization. The Melete Lens remains CC BY 4.0. See [NOTICE](NOTICE) for image and runtime (React MIT) attributions.
