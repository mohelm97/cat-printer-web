# Cat Print — Bluetooth edition

A printing app for cat thermal printers with **no Python and no server** — it talks to
the printer straight from the browser using the Web Bluetooth API. For everyone: plain
text, pictures and Markdown notes; for kids: the worm and letter-box generators.

Just HTML, CSS and JavaScript — nothing to install, nothing to build.

```
web-ble/
  index.html      the page
  style.css       styling
  mono.js         canvas pixels -> 1-bit (threshold, Floyd–Steinberg, halftone)
  generator.js    the kids' generators (worm, letter boxes) + shared render pipeline
  modes.js        the grown-up modes: text, picture, Markdown
  printer.js      the cat printer protocol over Web Bluetooth
  app.js          UI wiring and the print flow
```

## Modes

- **🐛 Worm / 🔠 Letter boxes** — the kids' generators. The custom sequence understands
  ranges and multi-character cells: `0-50`, `A-Z`, `а-я`, `10 20 30`, `CAT DOG`.
  A single word like `SARA` still becomes one letter per bubble.
- **📝 Text** — wrapped plain text; font (sans/serif/mono/comic), size, alignment.
- **🖼️ Picture** — choose or drag-and-drop an image; photo dithering (Floyd–Steinberg),
  halftone dots, or line-art threshold; brightness; sideways option for wide pictures.
- **🗒️ Markdown** — notes rendered to paper: `# headings`, **bold**, *italic*,
  `code`, ~~strike~~, lists, `- [ ]` check-boxes, quotes, fenced code blocks, `---` rules.

Pairing sits in the header — the dot is green while a printer is connected.

## Running it

Browsers refuse Bluetooth on `file://` pages, so the folder has to be served — but any
plain static file server will do, and it stays a static site. Pick whichever you have:

```sh
# Python (already on this machine)
cd web-ble && python -m http.server 8000

# or Node
npx serve web-ble
```

Then open <http://localhost:8000/>. `localhost` counts as a secure origin, so Bluetooth
works. Hosting the folder on GitHub Pages, Netlify or any `https://` address works too.

## Browser support

Web Bluetooth is Chrome/Edge only:

| Platform | Works |
|---|---|
| Chrome / Edge on Windows, macOS, Linux, ChromeOS | yes |
| Chrome on Android | yes |
| Firefox, Safari | no |
| any browser on iPhone / iPad | no |

The page detects this and says so rather than failing silently. Saving a PNG still works
everywhere.

## Using it

1. Build a worm or a letter sheet — the preview shows exactly the 1-bit image that gets
   printed.
2. Press **🖨️ Print!** and pick your printer from the browser's dialog. The browser
   requires that dialog to be opened by a real click, so the first print is always
   two steps: click, then choose.
3. It stays connected for later prints. **✋ Stop** aborts a print in progress; the
   progress bar shows how far along it is.

Under *For grown-ups* you can connect or disconnect explicitly, set darkness and quality,
do a dry run, and save the design as a PNG. **Show all Bluetooth devices** lifts the name
filter, for a printer whose advertised name is not one of the known models.

## Supported printers

Same list as the main project: `GB01 GB02 GB03 GT01 MX05 MX06 MX08 MX09 MX10 MX11 PD01
YT01 SC03h MXTP`. Paper is 384 dots (about 5.5 cm) wide.

`GB03` gets the newer start-printing command; `MX05`–`MX10` mishandle the feed command, so
blank rows are pushed out at the end instead. Both quirks are carried over from the Python
driver.

## How the printing works

`printer.js` is a port of `printer_lib/commander.py` and `PrinterDriver._print_bitmap`:

- Commands are `51 78 <bit> 00 <len> 00 <payload> <crc8> ff`, with the same CRC-8 table.
- Characteristic `0000ae01…` is written to, `0000ae02…` is subscribed to. The printer
  sends a pause frame when its buffer fills and a resume frame when it drains; writes
  block while paused.
- Each image row is one `0xa2` command carrying 48 bytes, bit order LSB-first with a set
  bit meaning black.
- Writes go out in 200-byte chunks with a 20 ms gap, matching the Python driver's pacing.

This was checked by capturing the bytes this code would write for a test image and
diffing them against the bytes the Python driver produces for the same image — they match
exactly.

## Relationship to the main app

`generator.js` started as the drawing half of `../www/kids.js` and has since grown past
it (sequence ranges, the shared render pipeline for the extra modes). The server version
under `../www/` still works but no longer matches this one feature-for-feature.

## Licence

GPL-3.0-or-later, same as Cat-Printer. Protocol pieces derive from `printer_lib/commander.py`
(CC0-1.0).
