# Skriver

## Kort på norsk

Skriver er et enkelt skriveprogram for bøker. Det ser ut og fungerer omtrent som Word, men lagrer teksten som rene Markdown-filer, én per kapittel.
Versjonene dine lagres med git og kan sendes til GitHub rett fra programmet. Alt kjører lokalt på din egen maskin.

**Du trenger:** Windows, [Node.js](https://nodejs.org), git, og Edge eller Chrome.

**Kom i gang**

1. Lag en bokmappe med en undermappe som heter `src`. Det er der kapitlene ligger. Har du allerede en mdBook-bok, bruker du den mappen.
2. Åpne en terminal i bokmappen og hent programmet: `git clone https://github.com/KennethOpheimshaug/skriver editor`
3. Dobbeltklikk `editor/Skriver.cmd`. Programmet åpnes i et eget vindu og avsluttes når du lukker det.

**Slik bruker du det**

- **Skriv:** velg et kapittel til venstre, eller trykk **+ Nytt kapittel**. Teksten lagres automatisk rett etter at du slutter å skrive.
- **Formater:** bruk verktøylinjen til overskrifter, fet, kursiv, lister, sceneskift, fotnoter og bilder.
- **Les:** trykk **Vis boken** for å se hele boka ferdig formatert.
- **Ta vare på versjoner:** trykk **Lagre versjon** i panelet til høyre. Klikk på en versjon i historikken for å se den eller gjenopprette den.
- **Synkroniser:** **Hent** og **Send** utveksler versjoner med GitHub. Versjoner og synkronisering krever at bokmappen er et git-repo, og synkronisering at det er koblet til GitHub.

## Details (English)

A lightweight, Word-style editor for the book's Markdown files, with git built in.
It uses only Node (no `npm install`) and opens in its own Chrome/Edge app window.

**Setup:** the program edits the book in the folder *above* its own, so clone it as `editor` inside a book folder
(one with a `src/` folder of `.md` files, and optionally mdBook's `book.toml`):
`git clone https://github.com/KennethOpheimshaug/skriver editor`
`Skriver.exe` is not in the repo. Build it with the command below, or start with `Skriver.cmd`.

**Start:** double-click `editor/Skriver.exe` (or the Skriver shortcut on the desktop). You can also use `Skriver.cmd` or `node editor/server.js`.
The program quits on its own when you close the window.

`Skriver.exe` is a small launcher (about 20 KB) that starts `server.js` with Node, without a console window.
Rebuild it and the icon (`skriver.ico`, `public/icon.png`) with:
`powershell -ExecutionPolicy Bypass -File editor\build-exe.ps1`

- **Toolbar:** style (Normal / Overskrift 1–4 / Sitat), font, size, line spacing, bold/italic/strikethrough, lists, scene break (`* * *`), link.
  Font, size and line spacing **only affect how the text looks in the editor**. The `.md` files stay clean.
- **Shortcuts:** Ctrl+S save, Ctrl+B/I, Ctrl+E center, Ctrl+Alt+F footnote, Ctrl+Alt+1–4 headings, Ctrl+Alt+0 normal text, Ctrl+K link, F11 focus mode.
- **Center:** saved as `<div style="text-align: center">` with ordinary Markdown inside (mdBook shows it centered).
- **Footnotes:** saved as `[^1]` in the text and `[^1]: text` at the bottom of the chapter. Click the number to jump between the text and the note.
- **Images:** click an image to get its toolbar: text wrap (*Over og under* = on its own line, *Rundt, venstre/høyre* = text flows around it),
  alignment, width (or drag a corner), *Beskjær* (crop), caption and remove. Drag the image to move it: with text wrap it is placed at the start of the paragraph you drop it on,
  otherwise it goes on its own line above or below it. A cropped picture is saved as a new file (`bilder/navn-beskaret.jpg`). The original is kept, so you can crop again later.
  A formatted image is saved as `<img … data-wrap="left" data-width="40" style="float: left; width: 40%; …">`, so mdBook shows it the same way.
- **Page numbers:** "Side 3 av 11 · Boka: side 14 av 87" in the toolbar. They're estimated from A4 pages in the font you've chosen,
  and each chapter starts on a new page. They're never written to the files.
- **Autosave:** the file is written to disk about a second after you stop typing.
- **Kilde (Source):** switch to raw Markdown. Things the editor doesn't support (tables, HTML, footnote definitions)
  appear as gray locked boxes and are kept exactly as they are.
- **Versjoner (git):** "Lagre versjon" = commit of the selected files (files in `src/` are selected by default).
  "Hent" = `git pull --rebase`, "Send" = fetches first, then `git push` (the GitHub workflow adds a `bok.md` commit after every push). Click a version in the history to see it,
  see the changes since then (word by word), or restore it.

Port 4321 (change with `SKRIVER_PORT`). Log: `editor/skriver.log`.
