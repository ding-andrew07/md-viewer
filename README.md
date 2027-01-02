# Markdown Notes viewer

An Obsidian-style viewer and editor for a folder of Markdown notes, for example your OneDrive folder. The sidebar works like a file explorer and shows every file, not just notes.

![Notes showing a project folder with notes, Word, Excel and PDF files side by side](docs/screenshot.png)

## Why I built this
I used Obsidian for a while, but I didn't like that only Markdown files could live in my vault. My work isn't only notes. It's also PDFs, Word documents, spreadsheets, images and everything else, and those were in my OneDrive folder, apart from my notes.

So I wrote a Markdown reader that can open any folder, specifically my OneDrive folder. My notes now sit right next to all my other work files, so everything is in one place and much better organized. I can still write and link notes the way I did in Obsidian, and preview or open every other file from the same sidebar.

Having everything in one folder is also better for working with AI. When I give an AI assistant context, I can point it at one folder that holds my notes *and* the documents they're about, instead of collecting files from two places.

## Requirements
- Windows 10 or 11. The app uses Windows for opening files in their default app, File Explorer and the Recycle Bin.
- To install the desktop app: nothing else. To build it yourself: [Node.js](https://nodejs.org).
- To run the browser version instead: [Python 3](https://www.python.org) and Microsoft Edge.

## Install it (desktop app)
**[Download the latest installer](https://github.com/ding-andrew07/md-viewer/releases/latest)** (the `.exe` file under *Assets*) and run it. It installs Notes for your Windows account only, with no admin rights needed. It adds Notes to the Start menu and the desktop and opens it.
- Windows may say *"Windows protected your PC"*, because the installer isn't signed by a publisher. Click **More info**, then **Run anyway**.
- The app runs on its own. It doesn't need Python, Edge or `Notes.cmd`, and it works offline, maths included.
- It opens your OneDrive folder first. To pick another main folder, click the folder name at the bottom left. The choice is saved in `%APPDATA%\Notes\config.json`.
- Ctrl+plus, Ctrl+minus and Ctrl+0 zoom. Right-click text for cut, copy, paste and spelling suggestions.
- To uninstall, go to Settings, then Apps, then Notes. Your notes are never touched.
- To update, run a newer installer; it replaces the old version. When a new version is out, the bottom bar says so, with a link to it. The app asks GitHub for the latest version number shortly after it starts and twice a day, and sends nothing about you or your notes. To turn that off, use *Tell me when there's a new version* in the gear menu.

To build the installer yourself, for example after changing the app, run `npm install` once in `desktop`, then `npm run dist`. It's saved in `desktop/dist`. `npm start` runs the app without installing it.

**Notes (Dev)** runs the app straight from this folder, so you don't have to reinstall after each change. Run `npm run dev-shortcut` in `desktop` once. It adds a *Notes (Dev)* shortcut to the Start menu and the desktop, which you can pin to the taskbar. Each time the app starts, it rebuilds itself from `index.html`, `lib/` and `editor-src/`, so to see a change, close it and open it again. Ctrl+R also rebuilds and reloads the page without restarting. A change to `desktop/main.js` needs a restart. Notes and Notes (Dev) share their settings and can't run at the same time. `desktop/main.js` does the helper's job inside the app, and `desktop/build-web.js` copies `index.html` and `lib/` in.

## Start it without installing (browser version)
Double-click **`Notes.cmd`**. It starts a small helper (`server.py`) in the background and opens the app in its own Edge window. It needs Python 3 (with `pythonw` on your PATH).

The first time, it opens your OneDrive folder. To pick a different folder, click the folder name at the bottom left. The app remembers your choice in `config.json`.

The helper keeps running in the background after you close the window, so starting it again is instant. If the app has been updated, starting it replaces the old helper automatically. To stop it, end `pythonw.exe` in Task Manager.

## Editing (Live Preview)
Notes open in **Live Preview**, as in Obsidian: they look rendered, and you edit them in place. Click anywhere and type. The line your cursor is on shows its Markdown (`**`, `#`, `[[ ]]` and so on), and every other line stays rendered.
- **Enter** starts a new paragraph, with space above it as in Word. **Shift+Enter** goes to the next line in the same paragraph. In a list, Enter adds the next item, and Enter on an empty item ends the list.
  - In the file, paragraphs are separated by a blank line, as Markdown needs. The app adds it, shows it as a small gap, and the cursor skips over it. Backspace at the start of a paragraph joins it to the one above. Source mode shows the blank lines as they are.
- Click a link to follow it. On the line you're editing, Ctrl+click it instead.
- Click a checkbox to tick it. Click a math block or the Properties box to edit its Markdown.
- The **formatting bar** above the note has bold, italic, strikethrough, highlight, code, headings, lists, checklists, quotes, a note link and **Insert table**. Ctrl+B and Ctrl+I also work.
- **Tables** edit like a small spreadsheet. Click a cell and type.
  - Tab and Shift+Tab move between cells; Enter and the arrow keys move up and down. Tab or Enter on the last row adds a row. Esc leaves the table.
  - Hover the table for the **+** buttons that add a row or column. Right-click a cell to insert or delete rows and columns, set a column's alignment or delete the table.
  - **Drag a column's right edge** in the header to make it wider or narrower; double-click the edge to reset it. Widths are remembered per note.
  - A table wider than the page scrolls sideways on its own.
  - The note still stores an ordinary Markdown table, neatly lined up, so Obsidian and other apps read it as usual.
- **Ctrl+E**, or the eye/pencil button at the top right, switches to **Reading view**, which you can't edit by accident.
- The bottom bar shows the number of words and characters in the note. **Select some text** to see how many are in it, for example *12 of 340 words*. This works in Reading view too.
- The gear has **Source mode** if you'd rather see plain Markdown everywhere while editing.
- **Ctrl+F** opens a small find box at the top right of the note. Enter goes to the next match and Shift+Enter to the previous one, **Aa** matches case, the arrow on the left opens *Replace*, and Esc closes it. Ctrl+Z undoes. It works in Reading view too, without *Replace*.
- **Collapse a heading** like in Word: hover a heading and click the arrow to its left. Everything under it is hidden, up to the next heading of the same or a higher level, so collapsing an H1 also hides its H2s. Click the arrow or the **…** to expand it again.
  - The arrows in the **Outline** on the right do the same: the section is collapsed in the note, and its smaller headings are hidden in the outline.
  - It works in Reading view too. Each note remembers which headings are collapsed.
  - Ctrl+Shift+[ collapses the heading the cursor is on, and Ctrl+Shift+] expands it. Ctrl+Alt+[ and Ctrl+Alt+] collapse or expand them all, as do *Collapse/Expand all headings in this note* in the gear menu.
  - Moving into a collapsed section, for example with Find or a link to a heading in it, expands it.
- **Paste an image** (for example a screenshot from Win+Shift+S), or drag an image file into a note. It's saved to the note's Attachments folder and embedded where your cursor is. The Attachments folder used is the nearest one in the note's folder or a folder above it. If there's none, a new `Attachments` folder is made next to the note. The picture button in the formatting bar inserts one from a file.
- **Pictures**: click one to select it, then drag a corner to resize it. Double-click a corner to go back to its original size.
  - Right-click a picture to set its width, align it left, centre or right, copy it, open it, describe it (alt text) or remove it. Delete and Backspace remove it too. The file stays in the Attachments folder.
  - Ctrl+C and Ctrl+X copy or cut the selected picture, to put it elsewhere in a note or in another app.
  - The size and alignment are saved in the link, for example `![[photo.png|center|300]]`. Obsidian shows the same size, but not the alignment. They're kept when you export or print.
  - To edit the link itself, turn on Source mode in the gear menu.

- **Paste formatted text** from Word, Google Docs, Excel, a web page or an email, and its headings, bold, links, lists and tables are kept, as Markdown. Pictures inside pasted text are only kept if they're on the internet; paste the others one at a time. **Ctrl+Shift+V** pastes plain text.

## Tabs
- **Open a note in a new tab** by middle-clicking it in the sidebar, in the search results or on a link in Reading view, or right-click it and choose *Open in a new tab*. In the quick switcher, press Ctrl+Enter. A normal click opens it in the current tab.
- Ctrl+T opens a new tab, Ctrl+W or a middle-click closes one, and Ctrl+Shift+T brings back the last one closed. Ctrl+Tab and Ctrl+Shift+Tab go to the next and previous tab. Drag tabs to reorder them.
- Each tab has its own Back and Forward. Your tabs are still there the next time you open the app.
- In the browser version, the browser may keep some of these shortcuts for itself.

## Saving
- Notes save by themselves as you type. If a note can't be saved, for example because another app has the file locked, the bottom bar says *Not saved yet*, and the app keeps your edits and keeps trying, even if you open another note or close the app.
- **Changes made elsewhere**, such as by OneDrive or Obsidian, show up in the open note within a few seconds.
- **If a note was changed elsewhere while you were editing it**, both versions are kept. Yours stays in the note, and the other is saved next to it as *Name (other version …)*.

## Export, print and copy
Use the share button at the top right of a note, or right-click the note in the sidebar to export it.
- **Export as PDF** or **as a Word document**, with headings, lists, tables, pictures and maths. In Word, equations can be edited. In the browser version, *Export as PDF* opens the print window, where you can choose *Save as PDF*.
- **Print** (Ctrl+P).
- **Copy for Word or Google Docs** copies the whole note with its formatting. Copying selected text keeps its formatting too.
- Comments and properties are left out.

## Comments
Comment on any text in a note, as in Google Docs.
- **Select some text** and click the round comment button that appears next to it, the comment button in the formatting bar, or press **Ctrl+Alt+M**. It works in Live Preview, in table cells and in Reading view.
- Comments are listed in the right sidebar, in the **Comments** tab next to the Outline, in the order they appear in the note. Click a comment to go to its text, or click highlighted text to see its comment.
- **Edit** a comment or reply with the pencil. Ctrl+Enter or *Save* keeps the change, and Esc cancels it. Edited ones are marked *edited*.
- **Reply** to a comment, mark it as resolved with the **✓**, or delete it with the bin. Ctrl+Enter sends a comment or reply; Esc cancels. Resolved comments move to *Resolved* at the bottom of the tab, where you can reopen or delete them.
- A comment follows its text as you edit. If you delete the text, the comment stays in the list and says so, and it attaches itself again if the text comes back.
- Comments are saved **inside the note's own file**, in a hidden block (an HTML comment) at the very end, so they stay with the note when you move, rename, copy or sync it. Other Markdown apps don't show the block in the rendered note, but you'll see it there in the raw Markdown. Deleting a note's last comment removes the block.

## The sidebar
- **Show or hide it** with the button at the top left of the note, or Ctrl+\\.
- **Click a note** to open it. **Click any other file** to preview it, if it's an image, PDF, Word document (.docx), video, audio or text file.
  - Word documents are shown as pages, with their formatting, tables, images, headers and footers. The preview is read-only. To edit, double-click the file to open it in Word. Older .doc files can't be previewed.
- **Double-click any non-note file** to open it in its default Windows app, just like in File Explorer.
- **Right-click** a file or folder for these options: open in default app, show in File Explorer, rename, new note or folder, copy path, and delete. Delete sends things to the Recycle Bin.
- A thin line runs down from each open folder along everything in it. It's brighter for the folder of the note you have open, and for the one you point at.
- **Drag and drop** files and folders to move them.
- **Select several items**: Ctrl+click adds or removes one, Shift+click selects a range, and Ctrl+A selects everything shown. Esc clears the selection. Dragging any selected item moves them all. Right-click the selection to move or delete it in one go.
- **Move to…** (Ctrl+Shift+M, or right-click) opens a list of folders. Type to filter it, then press Enter. It moves the selection, or the open file if nothing is selected.
- **Undo**: Ctrl+Z undoes the last move, rename or group change, and Ctrl+Y (or Ctrl+Shift+Z) redoes it. While you're typing in a note, Ctrl+Z still undoes your typing. Click the sidebar first to undo a file change. Deleting can't be undone this way; restore the item from the Recycle Bin instead.
- **Rename** (F2, or right-click) changes only the name. The file's extension, such as `.pdf`, stays as it is.
  - You can also rename the open file where it's shown: click the note's title at the top of the page (or the file name above a preview), type, and press Enter. Esc cancels. Ctrl+Z in the sidebar undoes it.
- To make a **new note or folder**, right-click a folder or an empty part of the sidebar, or press Ctrl+N.
- **Hide** a file or folder from the sidebar: right-click it (or a selection) and choose *Hide from sidebar*. Everything inside a hidden folder is hidden too, including from the filter box. Nothing on disk changes, and the quick switcher and search still find hidden notes.
  - To bring something back, type `hidden` in the *Filter by name…* box. Hidden items are listed at the top. Right-click one and choose *Unhide*. Ctrl+Z doesn't unhide.
- **Groups** arrange a folder in the sidebar. They don't move or change any files.
  - A group is a named section at the top of its folder. A folder can have as many groups as you like, and a group can hold notes, other files and folders. Everything not in a group is listed below the groups in the usual order.
  - To make a group, right-click a file or folder and choose *New group with this…*, or right-click a folder (or an empty part of the sidebar) and choose *New group inside…*. With several items selected, the new group gets all of them.
  - Drag a file or folder onto a group's name to add it. Inside a group, drag items up and down to put them in any order; a line shows where they'll go. Drop a folder on the middle of another folder to move it inside, or on its top or bottom edge to place it next to it.
  - To take something out of a group, drag it onto an ungrouped file, or right-click it and choose *Remove from group*.
  - Click a group's name to fold or unfold it. Drag a group's name above or below another group to reorder groups, or right-click it to rename, reorder or remove it. Removing a group keeps its files.
  - Dragging an item from another folder onto a group moves the file into that folder too.
  - Groups follow items when you rename or move them in the app. Ctrl+Z undoes group changes too. Groups are saved for each notes folder on this computer. Notes you pinned in an earlier version are now in a group called *Pinned*.
- **Colours**: by default a note is shown like a Word document, black text on white, with the sidebars in dark grey. To switch to the all-dark look, use *Colours: Dark* in the gear menu.
- **Other folders**: click the folder button next to the gear to show another folder, such as a code repo, below the main one. Add as many as you like. A thin line separates each one.
  - They work like the main folder: open, edit, preview, rename, group, hide, search and drag files, also between folders on the same drive.
  - The **MD / All** button next to a folder's name switches between Markdown files only and all file types. A new folder starts with Markdown only, which also loads faster in a big repo. Each folder remembers its own setting.
  - Click the folder's name to fold it. Right-click it for more options, including *Remove from sidebar*, which leaves its files alone.
  - Links in a note only look for files in the folder that note is in. Other folders stay when you change the main folder.
- **Attachments folders are hidden** in the sidebar. Turn on *Show Attachments folders* in the gear menu to see them.
- The **gear** at the bottom has *Show all file types* (turn it off to see notes only; this is for the main folder), the sort order, *Collapse all folders* and *Rescan folder*.

## Shortcuts
| Keys | Action |
|---|---|
| Ctrl+O | Quick switcher: find or create a note |
| Ctrl+Shift+F | Search inside all notes; click a result to go to that match |
| Ctrl+T / Ctrl+W | New tab / close tab |
| Ctrl+Tab / Ctrl+Shift+Tab | Next / previous tab |
| Ctrl+Shift+T | Reopen the last closed tab |
| Ctrl+E | Switch between Live Preview (editing) and Reading view |
| Ctrl+F | Find / replace in the note |
| Ctrl+B / Ctrl+I | Bold / italic |
| Ctrl+Shift+V | Paste as plain text |
| Ctrl+P | Print the note |
| Ctrl+Alt+M | Comment on the selected text |
| Ctrl+N | New note |
| Ctrl+S | Save now (it also autosaves) |
| Ctrl+\ | Show or hide the sidebar |
| Ctrl+Z / Ctrl+Y | Undo / redo a move, rename or group change (when you're not typing in a note) |
| Ctrl+Shift+M | Move the selected items to a folder |
| F2 | Rename the open or selected item |
| Delete | Delete the selected items (with the sidebar focused) |
| Alt+← / Alt+→ | Back / forward |

## Notes support
- `[[wikilinks]]` (by name anywhere in the folder, as in Obsidian), image, PDF and note embeds.
- Properties, callouts, math (needs internet for KaTeX), tables, highlights, tags and clickable checkboxes.
- Outline tab on the right: click a heading to jump to it, or the arrow next to it to collapse or expand it.
- New, renamed and deleted files show up when you switch back to the window. Changes to the open note show up by themselves (see [Saving](#saving)).

## Safety
The helper only listens on this PC (127.0.0.1). Each request has to carry a random code that changes every time the helper starts, and only the app's own page knows it, so other websites can't use the helper. It also refuses any path outside the folders you chose.

## For tinkering
The editor is built with CodeMirror 6. Its source is `editor-src/editor.js`, with pasting in `editor-src/paste.js`. After changing it, run `npm install` and then `npm run build` in `editor-src` to rebuild `lib/editor.js`. The app itself only needs `lib/editor.js`; `editor-src` is only needed to change the editor. `lib/export.js` makes the Word documents and is written by hand.

To run the tests, run `node tests/run.js`, or `node tests/run.js tabs paste` for just some of them (run `npm install` in `desktop` and `editor-src` first). They use a copy of the app and made-up notes in a temporary folder, so your own notes and settings aren't touched. `--app` followed by the path to a `Notes.exe` tests an installed app instead.

## Credits
Notes bundles these open-source libraries, each under its own license:
- [CodeMirror 6](https://codemirror.net) and [Lezer](https://lezer.codemirror.net) (MIT): the editor
- [marked](https://github.com/markedjs/marked) (MIT): Markdown rendering
- [KaTeX](https://katex.org) (MIT): math
- [docx-preview](https://github.com/VolodymyrBaydalka/docxjs) (Apache 2.0): Word document previews
- [JSZip](https://stuk.github.io/jszip/) (MIT or GPLv3): reading and writing .docx files
- [Electron](https://www.electronjs.org) (MIT): the desktop app

## License
[MIT](LICENSE)
