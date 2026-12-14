<p align="center">
  <img src="app/assets/brand/logo.png" width="112" alt="Tangram Studio Logo">
</p>

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
</p>

<h1 align="center">Tangram Studio (七巧) · Open-source video editor, 3D modeling and AI creative workspace</h1>

Tangram Studio is an open-source desktop app for Windows and macOS. Its built-in **multitrack video editor** lets you cut footage, add subtitles, mix audio, and export MP4 files. Basic editing works offline without a model or API key.

Generate images and videos on the canvas, send a new shot straight to the timeline, or reuse the same assets in cover art, presentations, Word documents, and spreadsheets. Projects and media live on your computer. Connect an AI client via the Model Context Protocol (MCP) to assemble a rough cut, then fine-tune it frame by frame.

[Download the latest stable release](https://github.com/Even1997/tangram-studio/releases/latest) · [Video editing](#video-editing) · [3D modeling](#3d-modeling) · [MCP setup](#mcp-let-ai-use-tangram-studio) · [Changelog](CHANGELOG.md) · [Development guide](app/README.md)

This page is available in English; the guides linked below are in Chinese. Some application labels remain in Chinese, so the instructions include the original menu names where useful.

## Video editing

Open a project, select Video Editor (剪辑), create a timeline, and drag in local footage. You can also right-click a video in the project directory to add it to an existing timeline. The editor ships with the app.

| Task | How it works |
| --- | --- |
| Edit interviews | Trim clips and adjust video and audio separately. Via MCP, detect pauses, shorten gaps, and lower background music automatically during speech. |
| Make vertical videos | Adjust speed, transitions, keyframes, and color. MCP can reframe landscape footage for vertical video with offline subject tracking. |
| Add captions and AI voiceovers | Connect a speech model to transcribe recordings with timestamps, review the transcript, or turn a script into narration. |
| Add shots and export | Use a timeline frame as a reference to generate a new shot on the canvas. Via MCP, export MP4, standalone audio, or SRT / VTT subtitles to the project's 成片 folder. |

**Try a rough cut.** Ask your connected AI client:

> Put the videos from the Interviews folder on a new timeline in filename order. Keep the original audio. Show me the timecodes of pauses longer than two seconds, then shorten only the ones I approve to half a second.

Use `list_commands` with the `cut` domain to discover 25 video editing commands. Cloud transcription, voiceovers, and video generation require compatible providers you configure.

## 3D modeling

Select **3D Modeling (3D 建模)** on the home screen. Each click opens a new tab. The first save writes a file to the project’s 3D 建模 folder, creating a project only if needed. Discarding a draft leaves no empty project or canvas node. [Sculta](https://github.com/wrong-nebula/sculta) is bundled with the app, so you can model offline from the first launch without an AI provider.

![Editing a gear in Tangram Studio: tooth count, module, thickness and bore](docs/studio-evidence/modeling-gear.png)

Start with one of 18 shapes or import a GLB, OBJ or STL mesh. Cut holes, bevel edges, arrange parts in a circular pattern and check wall thickness. Export STEP, 3MF, an SVG drawing or a four-view PNG. BLEND export requires a local Blender installation.

**Try a non-destructive edit** in a connected MCP client:

> Find the two-tier stand on my canvas. Raise the top shelf by 10 mm. Show me four views before saving and wait for my approval. Leave the base unchanged.

Use `list_commands` with the `modeling` domain to discover [14 modeling commands](docs/engineering/mcp-creative-commands.md). Saving a model does not change scenes. Import it into the director workspace when you want to set up cameras or record a shot.

## What you can do

| Module | Main features |
| --- | --- |
| Video editor | Multitrack editing, subtitles, voiceovers, audio mixing, color grading, transitions, keyframes, and MP4 export |
| 3D modeling | Parametric parts, curves and surfaces, mesh import, geometry checks and technical drawings |
| Home | See project and task summaries, resume recent work, and find MCP connection instructions |
| Prompts | Manage reusable modules and recipes, preview module text or combined recipe content on hover, and organize references, requirements, and visual analysis results |
| Canvas | Connect text, references, generation workbenches, and image tools; results appear as separate image nodes to the right, ready for further processing or branches; select multiple images for side-by-side comparison |
| Layers | Multiple artboards, a vertical tool rail and persistent layer list; inline text editing, selection formatting, lines, groups, masks, adjustments, effects, and basic PSD import/export |
| PPT | A top formatting ribbon, inline text editing and selection formatting; multiple decks, outlines, speaker notes, lines, shapes, presentation mode, and editable `.pptx` export |
| Directory | Browse real project folders, create and organize files, preview documents, and restore items from project trash |
| Word and Excel | Edit rich text and worksheets, format selected content, and import or export DOCX and XLSX files |
| Tools | Remove backgrounds, upscale, resize, crop, rotate, extend, and adjust images; combine images into GIFs, and connect supported image tools as canvas workbenches |
| Assets | Import, search, preview, and reuse images and GIFs; inspect sources and generation details, and manage unused assets |
| Fonts | Create font projects, import glyph sheets, recognize and review character mappings, adjust outlines, export TTF / WOFF2, and use the fonts in Tangram Studio |
| Settings | Configure appearance, canvas interaction, notifications, storage, model connections, MCP, shortcuts, and updates separately |

Use each module independently. Layers and PPT share a font library. Search in-app Help for instructions.

## Download and install

Choose the installer for your system from the [latest stable release](https://github.com/Even1997/tangram-studio/releases/latest). You do not need to clone the repository or run the Web or Go services.

| Platform | Installer |
| --- | --- |
| Windows x64 | `tangram-studio-VERSION-win-x64.exe` |
| macOS 13+ · Apple Silicon (M series) | `tangram-studio-VERSION-mac-arm64.dmg` |
| macOS 13+ · Intel | `tangram-studio-VERSION-mac-x64.dmg` |

Versions through v0.9.3 keep their original filenames. Match the platform and architecture in the filename. Release assets include SHA256 checksums and matching video editor source code (`tangram-cut-VERSION-source.zip`). See [all releases](https://github.com/Even1997/tangram-studio/releases) for macOS ZIP packages. There is currently no official Linux installer.

All three platform packages use the same version of the source. The macOS packages are ad-hoc signed and have not been notarized by Apple.

- **Windows:** Run the EXE and follow the installer. The package has no commercial code signature, so Windows may show an unknown-publisher warning. Verify the download source and checksum.
- **Mac:** Open the DMG for your processor and drag `Tangram Studio.app` into Applications. The app currently uses ad-hoc signing and is not notarized by Apple. If macOS blocks the first launch, verify the source and follow the system's Privacy & Security instructions.
- **Updates:** Save your project first. With automatic checks enabled, Tangram Studio checks at startup and every 30 minutes while running. You can also check manually in Settings → Updates (设置 → 更新). A new version triggers a dialog and keeps an update entry available. “Skip this version” silences only that version; newer versions can still notify you. Installation requires confirmation. On Mac, save and quit before replacing the app manually. After the first upgrade to the new app name, replace the old MCP client entry with the configuration from Settings.

On macOS, versions through v0.9.3 look for the old DMG filename. For the first upgrade, save and quit, then download the matching DMG from [Releases](https://github.com/Even1997/tangram-studio/releases). The new app has a different name, so it can sit alongside the old copy. Launch only `Tangram Studio.app`. Existing installations keep their data directory.

## First steps

Basic image editing, layer composition, and PPT editing do not require cloud models. Configure your own provider when you need AI image generation, visual analysis, or text assistance:

1. Create a project and open Settings → Model connections → Manage providers and models (设置 → 模型连接 → 管理供应商与模型).
2. Add a provider with its API endpoint and API key. A provider can store multiple named keys; create separate providers for different endpoints.
3. Test the connection, fetch or manually enter model IDs, and set defaults for image generation, visual analysis, and text assistance.
4. On the Canvas (画布), add prompts, reference images, and a generation workbench. Connect the inputs and generate. Results appear to the right; the task panel shows progress and lets you cancel or retry manually.
5. Connect results to tools such as upscaling or background removal, or use them in Layers (图层) and PPT. Save your project and export your work.

Image nodes support brushes, rectangles, and ellipses for marking a local edit region before sending it to a generation workbench. Image editing support, models, dimensions, and quality depend on the provider. Tangram Studio does not include free model credits; canceling a local task does not guarantee that the provider stops billing.

## Making presentations

Create, edit, and present manually, or use an AI client connected through MCP:

1. **Write the outline first.** Organize titles and content by slide, edit each slide in a single text field, and ask the user to confirm.
2. **Choose the next step.** After outline approval, let the user choose visual design or speaker notes first. The AI should not perform both automatically.
3. **Follow the selected branch.** For design, confirm the scope of visual proposals, show concept boards, and wait for a selection before building the deck. Speaker notes are saved separately without changing slide visuals or generating images. Preserve existing notes during design.
4. **Review the rendered slides and deliver.** Inspect actual screenshots slide by slide, fix issues, capture them again, then save or export `.pptx`. Speaker notes are exported as notes and do not appear on the presentation canvas.

These are workflow instructions for external AI clients. Tangram Studio does not contain an Agent that automatically completes the entire process. See the [PPT design standard](docs/engineering/ppt-design-standard.md).

## MCP: let AI use Tangram Studio

1. Start Tangram Studio and enable the service in Settings → MCP & AI (设置 → MCP 与 AI 调用).
2. Copy the generated generic JSON, VS Code JSON, or Codex TOML into your client's MCP configuration.
3. Keep Tangram Studio running. The AI should call `get_state` for live state, then `list_commands` to discover commands. Create or open a project before editing it.

The connection uses **local stdio**, not a remote HTTP URL. Any AI client supporting standard stdio can connect according to its own configuration format; it is not limited to Codex. Configuration includes local paths, so use the configuration generated on your own device. Copied configurations do not include provider API keys.

MCP covers video editing, projects, prompts, canvas nodes, image tools, layers and masks, PPT outlines and notes, fonts, models, and tasks. Edits share the same project as the UI, with live revision checks, batch undo, and generation request deduplication. `ppt.preview` returns an actual PNG image; `ui.capture` captures the visible application UI. The client must support MCP images, and the Tangram Studio window must be visible during capture. If a large video import returns a task ID, see [how to retrieve the result](docs/engineering/independent-mcp.md#导入大视频).

For example, ask your connected AI client:

> Use Tangram Studio to create a project report presentation. Show me the outline for approval first, then let me choose visual design or speaker notes. Use Tangram Studio image generation when illustrations are needed, and inspect screenshots of every slide after designing it.

MCP supplies tools and rules; the AI client handles planning, questions, and execution. This does not mean every UI feature can be automated. See [PPT and MCP](docs/engineering/presentations.md) and [UI capture and navigation](docs/engineering/ui-mcp.md).

## Data, connectivity, and limitations

**Local data.** Projects, assets, font projects, and tasks are stored locally. Fresh installs use the following default workspace locations; upgrades keep the existing directory. Settings → Files & storage (设置 → 文件与存储) shows the actual directory. Development previews use a separate data directory.

```text
Windows  %APPDATA%\Tangram Studio\workspace
macOS    ~/Library/Application Support/Tangram Studio/workspace
```

Before backing up, save and quit Tangram Studio, then copy the entire user data directory, not just the project JSON. The desktop main process stores API keys through the operating system's encryption interface. When calling cloud models, prompts and reference images are sent to the configured provider.

**Local tools.** Local AI components and fonts download on demand. Initial downloads require internet access; the corresponding features can run offline after downloading and installing them. Cloud generation and analysis still require internet access. See the [font catalog](app/assets/fonts/CATALOG.md) for available fonts and licenses.

Keep these limitations in mind:

- **GIF:** Create animations from multiple images, or import GIFs into the canvas, asset library, and Layers. Layers supports playback, frame selection with a slider, and export as GIF or a selected-frame PNG.
- **PPT:** Creation, editing, presentation, and export are supported. `.pptx` import is not yet supported, fonts are not embedded, and GIFs use their first frame. Tangram Studio screenshots do not replace checking the exported layout in Office / WPS.
- **PSD:** Basic import/export includes a conversion report on import. Complex Photoshop effects and text are not guaranteed to remain fully editable or visually identical.
- **Font creation:** OCR, tracing, and font compilation require additional local setup; see the [font environment guide](app/README.md#字体环境). Exports contain only glyphs that were imported and reviewed. A few designed characters do not automatically produce a complete Chinese font.

## Run from source

The current desktop app lives in `app/` and uses Node.js 22 LTS or a compatible newer version. Historical Web / Go code and documentation remain in this repository but are not startup dependencies for the desktop app.

```sh
git clone https://github.com/Even1997/tangram-studio.git
cd tangram-studio/app
npm ci
npm run dev
```

Development previews support UI hot reload. Changes to the main process, preload, or runtime dependencies still require saving and restarting. For builds, tests, font setup, and releases, see the [desktop developer guide](app/README.md).

## Documentation, license, and feedback

- [Release notes](https://github.com/Even1997/tangram-studio/releases/latest) · [Changelog](CHANGELOG.md)
- [PPT design and MCP workflow](docs/engineering/ppt-design-standard.md) · [Font catalog](app/assets/fonts/CATALOG.md)
- [Developer guide](app/README.md) · [Documentation index](docs/index.md) · [Pending verification](docs/progress/pending-test.md) · [Roadmap](docs/progress/todo.md)

The project's own code is licensed under [Apache-2.0](LICENSE), Copyright © 2026 Even. Third-party code, fonts, models, and runtimes retain their respective licenses; see [NOTICE](NOTICE), [licensing scope](app/LICENSING.md), and [third-party notices](THIRD-PARTY-NOTICES.md). The current LICENSE does not retroactively change licenses for historical versions.

Report issues on [GitHub Issues](https://github.com/Even1997/tangram-studio/issues) with the version, operating system, reproduction steps, and redacted screenshots. Do not upload API keys or private assets you are not authorized to share.
