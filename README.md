# 😺 cat-printer-web

A fun little project I made so I could print stuff for my son **Nafiz** on one of those
cheap cat-shaped Bluetooth thermal printers. 🐛🖨️

It runs entirely in the browser — no server, no Python, no install. Open the page,
press connect, and print:

- 🐛 **Worm Maker** — a friendly worm (or 🐍 snake, 🐉 dragon, or the armoured 🐲 King!)
  with letters in its
  body for Nafiz to trace, fill in, or colour. Alphabets included: English, Arabic
  (أ ب ت), Russian, Greek, numbers, or your own sequence (`0-50` and `A-Z` ranges work).
- 🔠 **Letter boxes** — tracing/colouring worksheets in dashed or solid boxes.
- 📝 **Text** — plain notes, pick a font and size.
- 🖼️ **Pictures** — drag photos in (several at once!), laid out 1–3 across with an
  adjustable gap, dithered for thermal paper.
- 🗒️ **Markdown** — write a note in Markdown, it prints as a formatted strip
  (headings, lists, `- [ ]` checkboxes, quotes, code blocks).

**✨ Try it:** <https://mohelm97.github.io/cat-printer-web/> — works in Chrome/Edge on
desktop and Android (Web Bluetooth is not available in Safari/Firefox/iOS).

## How it works, briefly

- Everything is plain HTML/CSS/JS. The design is drawn on a `<canvas>` 384 pixels wide
  (that's the whole 5.7 cm paper width at 200 dpi), converted to a 1-bit image, and sent
  to the printer over the **Web Bluetooth API**.
- The printer protocol (commands like `51 78 a2 …`, CRC-8, flow control) is a JavaScript
  port of the Python driver from **[Cat-Printer](https://github.com/NaitLee/Cat-Printer)**
  by NaitLee — a wonderful project, and the reason this one exists. Thank you! 🙏
  The port was verified byte-for-byte against the original driver.
- Supported models (same as Cat-Printer): GB01–GB03, GT01, MX05–MX11, PD01, YT01,
  SC03h, MXTP.
- More technical notes in [NOTES.md](NOTES.md).

Written almost entirely by **Claude** (Anthropic's AI) — I mostly said "make the worm
wigglier" and it did. 🤖

## Run it locally

Browsers refuse Bluetooth on `file://` pages, so serve the folder:

```sh
python -m http.server 8123
# then open http://localhost:8123/ in Chrome or Edge
```

## License

GPL-3.0-or-later, same as Cat-Printer. Protocol pieces derive from its
`printer_lib/commander.py` (CC0-1.0).
