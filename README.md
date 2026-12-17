# File Explorer & Editor

**A code editor inside [Herdr](https://herdr.dev), right next to your agents.** Browse the repo, open what an agent just wrote, search across files, fix the line and save. No trip to another window.

![Find in a code file with its minimap, a rendered README, an SVG preview and the file explorer](preview.png)

Click a file and it opens in a Herdr tab of its own, so the tree stays where it is. When an agent changes that file, the tab updates. When *you* have unsaved edits, it leaves them alone.

[Install](#install) · [What you get](#what-you-get) · [Keys](#keys) · [Open it from scripts](#open-it-from-scripts) · [What it runs](#what-it-runs-on-your-computer) · [Limits](#limits)

## Install

Ask your Herdr agent:

> Read ~/.config/herdr-app/AGENTS.md, then add this mod: herdr.dev/mods/werlang/herdr-file-editor. Use it for my Files panel.

<details>
<summary>Or by hand</summary>

```sh
git clone https://github.com/werlang/herdr-file-editor
cd herdr-file-editor
./sync.sh
```

`sync.sh` copies the mod to `~/.config/herdr-app/mods/file-editor` (it needs `rsync`) and runs `herdr-app check`. Then point the files block of your own layout (`~/.config/herdr-app/layouts/<name>.json`) at it:

```json
{ "id": "files", "type": "block", "content": { "mod": "file-editor" } }
```

Not ready to touch your layout? Try it in a pane first:

```sh
herdr-app do pane.split --direction right --mod file-editor
```

</details>

## What you get

### An explorer that follows you

- **Follows your space.** Switch space or tab and the tree switches with it.
- **Git at a glance.** Changed files carry their `A` / `M` / `D` / `U` mark, and every file type has its own colored icon.
- **Always shows where you are.** The open file is selected, and its folders unfold to reveal it.
- **Preview tabs, as in VS Code.** One click peeks in a temporary tab; a double click or an edit keeps it. Your tab bar stays short.
- **Right-click to act.** Open, place in an empty pane, copy path, open in Finder or Explorer, rename or delete (it asks first).
- **Open in Finder or Explorer.** The folder button in the EXPLORER header opens the workspace folder; a row's menu opens that entry — a folder opens itself, a file opens its folder with the file selected on macOS and Windows.
- **Drag to copy or move.** Drop files from Finder to copy them into a local workspace, or drag entries within the Explorer to move them. A folder row is the destination, a file row uses its parent, and blank space uses the workspace root. Existing items keep their names and contents.
- **See the drop destination.** An accent outline marks the destination folder or the tree when the destination is the workspace root.
- **Delete several entries at once.** Use `Cmd`/`Ctrl` + click to toggle entries and `Shift` + click to select a range. Press `Delete` or use **Delete** from a selected row's context menu to review and confirm the batch.

### A separate file tab group

With the split-group block configured in the [tabs-ref layout](https://github.com/werlang/herdr-tab-actions#file-tab-group), use **+ → Add Split Group to the Right**. The file group’s own **+** opens a picker for that group. Explorer and search results also open in the group while it is visible. Each space keeps its own open files and selection while the layout is loaded. Single-click previews are replaced by the next preview. Double-click or edit a file to keep its tab.

With current versions of `pane-plus` and `agent-chat`, hover at the top of an agent in this group to switch between its terminal and chat. The view belongs to that right-group tab. When `agent-chat` is installed, the group’s **+** menu also offers **Agent Chat**, which adds a fresh standalone chat tab to the right group; it starts an unattached conversation and spawns its harness only on the first prompt. `mod.json` advertises `rightGroupChats: true` so `new-menu-plus` only offers that row when this build can host it.

### A real editor

- **Edit and save.** Line numbers, folding, soft wrap, go to line, and keys to move, duplicate or delete lines.
- **Minimap.** The whole file in color beside your code. Click or drag to travel; find matches and your caret are marked on it.
- **Your theme, your font.** Colors come from your Herdr theme.
- **Safe beside agents.** A save stops with a warning if the file changed on disk since you opened it.
- **Splits.** Put a terminal or another pane to the right or below with one click.
- **Comes back as you left it.** Switch tabs and return to your unsaved edits, selection and place in the file.

### Find and replace that keeps your place

- **Ctrl+F doesn't move your code.** Matches are boxed over the live editor, so you can keep typing with find open.
- **Starts from your selection.** Select a word, press Ctrl+F, and it's already in the box.
- **The options you expect.** Match case, whole word, regex, replace with capture groups, and preserve case.
- **Whole-repo search.** Results grouped by file as you type, with include and exclude globs. ripgrep when you have it, `grep` when you don't.
- **Replace you can check first.** Each result shows its change as an inline diff, and Replace All asks before writing. Files that changed on disk or hold unsaved edits are skipped, and you're told which.

### Previews for what isn't code

| File | What you see |
| --- | --- |
| **Markdown** | GitHub-style headings, tables, code blocks, task lists and Mermaid diagrams |
| **CSV, TSV** | A table with a fixed header and row numbers; the delimiter is detected |
| **Excel** (`.xlsx`, `.xlsm`) | Every sheet as a table, with dates and percentages. No Excel needed |
| **SVG** | Drawn sharp at any zoom, on a light canvas so dark icons stay visible |
| **PDF** | Read-only pages with previous and next controls, a page count, and zoom. Opens local files using PDFKit on macOS or Poppler on Linux and Windows |
| **Images** | PNG, JPEG, GIF, WebP, BMP, ICO (its largest PNG entry) and AVIF, zoomed from 25% to 400% |

Markdown, CSV, TSV and SVG flip between **Preview** and **Code** in one click.

Mermaid fences render offline in Preview with the current theme. The bundled renderer supports flowcharts, sequence, state, class, ER and XY charts. When a diagram can't be drawn, Preview shows its source with a message. Use **Code** to see the full source of a large diagram.

### On other machines too

In a space on another machine, the same tree, search and editor work on that machine's files.

## Keys

| Find and search | macOS | Windows, Linux |
| --- | --- | --- |
| Find in file | `Cmd+F` | `Ctrl+F` |
| Replace in file | `Cmd+Alt+F` | `Ctrl+H` |
| Next / previous match | `Enter` / `Shift+Enter`, `F3` / `Shift+F3` | same |
| Match case / whole word / regex | `Alt+C` / `Alt+W` / `Alt+R` | same |
| Replace all in file | `Cmd+Enter` | `Ctrl+Alt+Enter` |
| Undo the last replace, with find open | `Cmd+Z` | `Ctrl+Z` |
| Search the repo (files panel focused) | `Cmd+Shift+F` | `Ctrl+Shift+F` |
| Replace all in the repo | `Cmd+Shift+1` | `Ctrl+Shift+1` |

| Edit and view | macOS | Windows, Linux |
| --- | --- | --- |
| Save | `Cmd+S` | `Ctrl+S` |
| Go to line, or `line:column` | `Ctrl+G` | `Ctrl+G` |
| Move lines | `Option+↑` / `Option+↓` | `Alt+↑` / `Alt+↓` |
| Duplicate lines | `Shift+Option+↑` / `Shift+Option+↓` | `Shift+Alt+↑` / `Shift+Alt+↓` |
| Delete lines | `Cmd+Shift+K` | `Ctrl+Shift+K` |
| Soft wrap | `Option+Z` | `Alt+Z` |
| Split right | `Cmd+\` | `Ctrl+\` |
| Zoom a picture | `Cmd` + wheel | `Ctrl` + wheel |

## Open it from scripts

Agents can open a file for you, at the place they mean:

```sh
herdr-app do tab.new --name "main.js" --mod file-editor \
  --props '{"folder":"/path/to/repo","file":"src/main.js","find":{"query":"render","line":120}}'
```

Or start a search across the repo:

```sh
herdr-app do pane.split --direction right --mod file-editor \
  --props '{"folder":"/path/to/repo","search":{"query":"render","include":"src/**","exclude":"dist/**"}}'
```

<details>
<summary>All props</summary>

| Prop | What it does |
| --- | --- |
| `folder` | The folder to browse, or the one `file` is in. Defaults to the space's folder |
| `file` | Opens this file in the editor. Without it you get the explorer |
| `viewMode` | `"preview"` or `"code"` |
| `wrap` | `true` for soft wrap |
| `zoom` | Picture zoom, `0.25` to `4` |
| `find` | `query`, `caseSensitive`, `wholeWord`, `regex`, `line`, `replace`, `replaceOpen`, `preserveCase` |
| `search` | `query`, `caseSensitive`, `wholeWord`, `regex`, `include`, `exclude`, `replace`, `replaceOpen`, `preserveCase` |

Props can fill in a replacement but never run one.

</details>

Regex replacements take `$1` to `$99`, `$0` or `$&` for the whole match, `$$`, `\n`, `\t`, and `\u` `\l` `\U` `\L` `\E` to change case.

## What it runs on your computer

The mod makes no web requests. It runs `git` for file status, `rg` or `grep` for search, and `sh` (PowerShell on Windows) for file work such as image previews, renames and deletes. Opening a folder in Finder, Explorer or the Linux file manager runs `open`, `explorer` or `xdg-open` only when you ask. In a space on another machine these run there, through Herdr. Workspace files change only when you save, replace, rename or delete. Picture preview copies are removed when the tab closes. Mermaid drawings are cached locally for reuse across tabs and sessions.

You need the Herdr app and git. [ripgrep](https://github.com/BurntSushi/ripgrep) is optional; it makes search faster and respects `.gitignore`.

## Works well with

None of these are required.

- [herdr-git-graph](https://github.com/werlang/herdr-git-graph): branches, history and changes beside your files.
- [herdr-tab-actions](https://github.com/werlang/herdr-tab-actions): preview tabs marked in the tab bar, and a chooser for new splits.
- [herdr-space-actions](https://github.com/werlang/herdr-space-actions): pin a space to the folder you want the explorer to show.

## Limits

- Files over 400,000 characters open cut short and read-only. Spreadsheets show up to 2,000 rows and 100 columns. Workbooks are read-only, and very large ones (about 6 MB and up) and legacy `.xls` files can't be previewed.
- Mermaid previews accept fences up to 250 lines and 20,000 characters, with SVG output up to 1 MiB. The bundled renderer supports a subset of Mermaid syntax and can omit unsupported constructs within a supported diagram.
- Native colors start off in large files (about 25,000 characters of JavaScript, more or less in other languages), because Herdr recolors the whole file on every keystroke. Until the **Colors** button turns them on, at the cost of slower typing, the visible lines are still colored over the editor and the minimap stays colored. Without native colors there is no folding.
- TypeScript and JSX are colored as JavaScript, SCSS and Less as CSS, TOML as YAML. Swift, Kotlin, Dockerfile and CMake are plain text.
- Search stops at 2,000 matches or 200 files. Replace in files skips files of 1 MiB or more and files that aren't valid UTF-8.
- Match boxes and the minimap slider rely on lines being rows. Both hide when long lines wrap, and the boxes also hide after you use a fold arrow. Stepping through matches still works.
- Dragging the minimap moves the caret, because Herdr's editor has no scroll control. The minimap hides in panes under 480px wide.
- Saving on another machine may drop a file's permissions, such as its executable bit.

## Develop

```sh
node --test test/
herdr-app check mods/file-editor
```

`AGENTS.md` explains how it works inside, and `RECIPE.md` is the brief to build it from scratch.

Run `vendor/beautiful-mermaid/build.sh` with Node and npm to rebuild the bundled Mermaid renderer and its license notices.

## Credits

File icons come from [Material Icon Theme](https://github.com/material-extensions/vscode-material-icon-theme). The minimap's colors come from a port of [syntect](https://github.com/trishume/syntect) and its grammars. Their licenses are in [`icons/LICENSE.txt`](mods/file-editor/icons/LICENSE.txt) and [`grammars/LICENSE.txt`](mods/file-editor/grammars/LICENSE.txt).

MrRomo contributed the Mermaid renderer integration in [PR #2](https://github.com/werlang/herdr-file-editor/pull/2). The bundle uses [beautiful-mermaid](https://github.com/lukilabs/beautiful-mermaid), elkjs and entities. See the [bundled license notices](mods/file-editor/vendor/beautiful-mermaid.LICENSES.txt).

## License

MIT © 2026 [Pablo Werlang](https://github.com/werlang). See [`LICENSE`](LICENSE).

Bundled third-party assets keep their own licenses; see the credits above and the
`LICENSE.txt` files next to them.
