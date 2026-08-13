/*
 * The grown-up print modes: plain text, pictures, and Markdown notes.
 * Each renders into artCanvas and returns { height, algo, brightness, note }
 * for the shared 1-bit pipeline in generator.js.
 *
 * Copyright © 2021-2023 NaitLee Soft. License GPL-3.0-or-later.
 */

'use strict';

/* Extra state for these modes, hung on the generator's state object */
Object.assign(state, {
    textText: 'Hello!\nThis prints as plain text.',
    textSize: 24,
    textFont: 'sans',
    textAlign: 'left',
    picBrightness: 128,
    picAlgo: 'steinberg',
    picRotate: false,
    mdText: '# My note\n\nShopping:\n\n- [x] cat food\n- [ ] more paper\n\n' +
        'It supports **bold**, *italic*, `code` and ~~done~~.\n\n' +
        '> Quotes look like this.\n\n```\ncode blocks too\n```',
    mdSize: 18
});

const MODE_FONTS = {
    sans: '"Segoe UI", Arial, sans-serif',
    serif: 'Georgia, "Times New Roman", serif',
    mono: 'Consolas, "Courier New", monospace',
    comic: KID_FONT
};
const MD_SANS = MODE_FONTS.sans;
const MD_MONO = MODE_FONTS.mono;

/** The picture waiting to be printed, once the user picks one */
let pictureImg = null;

function extraEmptyNote(mode) {
    if (mode === 'text') return 'Type some text first!';
    if (mode === 'picture') return 'Choose a picture first!';
    return 'Write some Markdown first!';
}

/** Entry point used by render() */
function renderExtra(mode) {
    if (mode === 'text') return renderTextMode();
    if (mode === 'picture') return renderPictureMode();
    if (mode === 'md') return renderMdMode();
    return null;
}

/* ------------------------------------------------------------------ *
 * Plain text
 * ------------------------------------------------------------------ */

/** Greedy word wrap of plain text; hands back drawable lines */
function wrapPlain(ctx, text, font, size, maxWidth) {
    ctx.font = size + 'px ' + font;
    const lines = [];
    for (const raw of text.replace(/\r/g, '').split('\n')) {
        if (!raw.trim()) { lines.push(''); continue; }
        let current = '';
        for (const word of raw.split(/\s+/)) {
            const attempt = current ? current + ' ' + word : word;
            if (!current || ctx.measureText(attempt).width <= maxWidth) current = attempt;
            else { lines.push(current); current = word; }
        }
        lines.push(current);
    }
    return lines;
}

function renderTextMode() {
    const text = state.textText;
    if (!text.trim()) return null;
    const size = state.textSize;
    const font = MODE_FONTS[state.textFont] || MODE_FONTS.sans;
    const margin = 10;
    const maxW = PAPER_WIDTH - 2 * margin;
    const lines = wrapPlain(measureCtx, text, font, size, maxW);
    const lineH = Math.round(size * 1.3);
    const height = Math.ceil(lines.length * lineH + margin * 2);
    if (height > MAX_HEIGHT) return { height: height };

    artCanvas.height = height;
    const ctx = artCanvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAPER_WIDTH, height);
    ctx.fillStyle = '#000';
    ctx.font = size + 'px ' + font;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = state.textAlign;
    const x = state.textAlign === 'center' ? PAPER_WIDTH / 2 :
        state.textAlign === 'right' ? PAPER_WIDTH - margin : margin;
    lines.forEach((line, i) => {
        if (line) ctx.fillText(line, x, margin + i * lineH + size, maxW);
    });
    ctx.textAlign = 'left';
    return {
        height: height, algo: 'direct', brightness: 128,
        note: lines.length + ' lines'
    };
}

/* ------------------------------------------------------------------ *
 * Picture
 * ------------------------------------------------------------------ */

function renderPictureMode() {
    if (!pictureImg) return null;
    const w = PAPER_WIDTH;
    const iw = pictureImg.naturalWidth || pictureImg.width;
    const ih = pictureImg.naturalHeight || pictureImg.height;
    if (!iw || !ih) return null;
    const height = Math.max(8, Math.round(state.picRotate ? (w * iw) / ih : (w * ih) / iw));
    if (height > MAX_HEIGHT) return { height: height };

    artCanvas.height = height;
    const ctx = artCanvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, w, height);
    if (state.picRotate) {
        ctx.save();
        ctx.translate(w / 2, height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(pictureImg, -height / 2, -w / 2, height, w);
        ctx.restore();
    } else {
        ctx.drawImage(pictureImg, 0, 0, w, height);
    }
    return {
        height: height, algo: state.picAlgo, brightness: state.picBrightness,
        note: 'picture'
    };
}

function usePictureFile(file) {
    if (!file || !file.type || file.type.indexOf('image/') !== 0) return;
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
        pictureImg = img;
        $('pic-name').textContent = file.name;
        render();
    };
    img.src = url;
}

/* ------------------------------------------------------------------ *
 * Markdown — a small renderer, enough for notes
 * ------------------------------------------------------------------ */

/** Inline markup -> styled segments: **bold** *italic* `code` ~~strike~~ */
function mdInline(text) {
    const segments = [];
    let bold = false, italic = false, strike = false;
    let buffer = '';
    const push = () => {
        if (buffer) segments.push({ text: buffer, bold: bold, italic: italic, strike: strike, code: false });
        buffer = '';
    };
    let i = 0;
    while (i < text.length) {
        if (text.startsWith('**', i)) { push(); bold = !bold; i += 2; continue; }
        if (text.startsWith('~~', i)) { push(); strike = !strike; i += 2; continue; }
        if (text[i] === '*' || text[i] === '_') { push(); italic = !italic; i += 1; continue; }
        if (text[i] === '`') {
            const end = text.indexOf('`', i + 1);
            if (end > 0) {
                push();
                segments.push({ text: text.slice(i + 1, end), code: true, bold: false, italic: false, strike: strike });
                i = end + 1;
                continue;
            }
        }
        buffer += text[i++];
    }
    push();
    return segments;
}

/** Line-by-line block parser: headings, lists, quotes, fenced code, rules */
function mdBlocks(source) {
    const blocks = [];
    const lines = source.replace(/\r/g, '').split('\n');
    let paragraph = [];
    const flush = () => {
        if (paragraph.length) blocks.push({ t: 'p', inline: mdInline(paragraph.join(' ')) });
        paragraph = [];
    };
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (/^```/.test(line)) {
            flush();
            const code = [];
            i++;
            while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
            i++;    // closing fence
            blocks.push({ t: 'code', lines: code });
            continue;
        }
        const heading = line.match(/^(#{1,6})\s+(.*)$/);
        if (heading) {
            flush();
            blocks.push({ t: 'h', level: Math.min(heading[1].length, 3), inline: mdInline(heading[2]) });
            i++;
            continue;
        }
        if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flush(); blocks.push({ t: 'hr' }); i++; continue; }
        const item = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
        if (item) {
            flush();
            let rest = item[3];
            let check = null;
            const box = rest.match(/^\[([ xX])\]\s+(.*)$/);
            if (box) { check = box[1] === ' ' ? 'off' : 'on'; rest = box[2]; }
            blocks.push({
                t: 'li',
                depth: Math.floor(item[1].length / 2),
                marker: /^\d/.test(item[2]) ? item[2].replace(/\)$/, '.') : null,
                check: check,
                inline: mdInline(rest)
            });
            i++;
            continue;
        }
        const quote = line.match(/^\s*>\s?(.*)$/);
        if (quote) { flush(); blocks.push({ t: 'quote', inline: mdInline(quote[1]) }); i++; continue; }
        if (!line.trim()) { flush(); i++; continue; }
        paragraph.push(line.trim());
        i++;
    }
    flush();
    return blocks;
}

/**
 * Lay out (and optionally draw) the parsed blocks.
 * Runs twice: first with draw=false to learn the height, then for real.
 */
function drawMarkdown(ctx, draw, base) {
    const margin = 10;
    const width = PAPER_WIDTH;
    let y = margin;

    const fontFor = (seg, size) =>
        (seg.italic ? 'italic ' : '') + (seg.bold ? 'bold ' : '') +
        size + 'px ' + (seg.code ? MD_MONO : MD_SANS);

    /** Word-wrapped rich text at x0; returns nothing, advances y */
    function flowInline(inline, size, x0, avail, forceBold) {
        const lineH = Math.round(size * 1.35);
        // break segments into word tokens that keep their style
        const tokens = [];
        for (const seg of inline) {
            const style = forceBold ? Object.assign({}, seg, { bold: true }) : seg;
            for (const part of seg.text.split(/(\s+)/)) {
                if (part) tokens.push({ text: part, style: style });
            }
        }
        if (!tokens.length) { y += lineH; return; }
        let x = x0;
        let started = false;
        for (const token of tokens) {
            ctx.font = fontFor(token.style, size);
            const w = ctx.measureText(token.text).width;
            const isSpace = !token.text.trim();
            if (started && !isSpace && x + w > x0 + avail) {
                y += lineH;
                x = x0;
            }
            if (isSpace && x === x0) continue;      // no leading spaces after a wrap
            if (draw && !isSpace) {
                const baseline = y + size;
                if (token.style.code) {
                    // a light box behind inline code, so it survives 1-bit
                    ctx.strokeStyle = '#000';
                    ctx.lineWidth = 1;
                    ctx.strokeRect(x - 1, y + size * 0.08, w + 2, size * 1.1);
                }
                ctx.fillStyle = '#000';
                ctx.fillText(token.text, x, baseline);
                if (token.style.strike) {
                    ctx.strokeStyle = '#000';
                    ctx.lineWidth = Math.max(1.5, size * 0.07);
                    ctx.beginPath();
                    ctx.moveTo(x, baseline - size * 0.32);
                    ctx.lineTo(x + w, baseline - size * 0.32);
                    ctx.stroke();
                }
            }
            x += w;
            started = true;
        }
        y += lineH;
    }

    let orderedIndex = 0;
    for (const block of mdBlocks(state.mdText)) {
        if (block.t !== 'li') orderedIndex = 0;
        switch (block.t) {
            case 'h': {
                const size = Math.round(base * [1.65, 1.35, 1.15][block.level - 1]);
                y += base * 0.4;
                flowInline(block.inline, size, margin, width - 2 * margin, true);
                if (block.level <= 2) {
                    if (draw) {
                        ctx.strokeStyle = '#000';
                        ctx.lineWidth = block.level === 1 ? 3 : 1.5;
                        ctx.beginPath();
                        ctx.moveTo(margin, y + 2);
                        ctx.lineTo(width - margin, y + 2);
                        ctx.stroke();
                    }
                    y += 7;
                }
                y += base * 0.3;
                break;
            }
            case 'p':
                flowInline(block.inline, base, margin, width - 2 * margin, false);
                y += base * 0.35;
                break;
            case 'li': {
                const indent = margin + block.depth * base * 0.9;
                let textX;
                if (block.check !== null) {
                    const boxSize = base * 0.62;
                    const boxY = y + base - boxSize;
                    if (draw) {
                        ctx.strokeStyle = '#000';
                        ctx.lineWidth = 2;
                        ctx.strokeRect(indent, boxY, boxSize, boxSize);
                        if (block.check === 'on') {
                            ctx.beginPath();
                            ctx.moveTo(indent + boxSize * 0.2, boxY + boxSize * 0.55);
                            ctx.lineTo(indent + boxSize * 0.45, boxY + boxSize * 0.8);
                            ctx.lineTo(indent + boxSize * 0.85, boxY + boxSize * 0.2);
                            ctx.stroke();
                        }
                    }
                    textX = indent + boxSize + base * 0.4;
                } else if (block.marker) {
                    orderedIndex++;
                    const label = block.marker;
                    ctx.font = base + 'px ' + MD_SANS;
                    if (draw) {
                        ctx.fillStyle = '#000';
                        ctx.fillText(label, indent, y + base);
                    }
                    textX = indent + ctx.measureText(label).width + base * 0.35;
                } else {
                    if (draw) {
                        ctx.fillStyle = '#000';
                        ctx.beginPath();
                        ctx.arc(indent + base * 0.22, y + base * 0.65, base * 0.14, 0, Math.PI * 2);
                        ctx.fill();
                    }
                    textX = indent + base * 0.7;
                }
                flowInline(block.inline, base, textX, width - margin - textX, false);
                y += base * 0.12;
                break;
            }
            case 'quote': {
                const barX = margin;
                const textX = margin + base * 0.7;
                const before = y;
                flowInline(block.inline, base, textX, width - margin - textX, false);
                if (draw) {
                    ctx.fillStyle = '#000';
                    ctx.fillRect(barX, before + 2, 3, y - before - 4);
                }
                y += base * 0.2;
                break;
            }
            case 'code': {
                const size = Math.round(base * 0.85);
                const lineH = Math.round(size * 1.35);
                const padding = 7;
                const top = y;
                y += padding;
                ctx.font = size + 'px ' + MD_MONO;
                const avail = width - 2 * margin - 2 * padding;
                const drawn = [];
                for (const raw of block.lines) {
                    // hard character wrap, code must not be reflowed by words
                    let line = raw.length ? raw : ' ';
                    while (line.length) {
                        let take = line.length;
                        while (take > 1 && ctx.measureText(line.slice(0, take)).width > avail) take--;
                        drawn.push(line.slice(0, take));
                        line = line.slice(take);
                    }
                }
                for (const text of drawn) {
                    if (draw) {
                        ctx.fillStyle = '#000';
                        ctx.fillText(text, margin + padding, y + size);
                    }
                    y += lineH;
                }
                y += padding;
                if (draw) {
                    ctx.strokeStyle = '#000';
                    ctx.lineWidth = 1.5;
                    ctx.strokeRect(margin, top, width - 2 * margin, y - top);
                }
                y += base * 0.4;
                break;
            }
            case 'hr':
                y += 8;
                if (draw) {
                    ctx.strokeStyle = '#000';
                    ctx.lineWidth = 2;
                    ctx.setLineDash([6, 5]);
                    ctx.beginPath();
                    ctx.moveTo(margin, y);
                    ctx.lineTo(width - margin, y);
                    ctx.stroke();
                    ctx.setLineDash([]);
                }
                y += 10;
                break;
        }
    }
    return Math.ceil(y + margin);
}

function renderMdMode() {
    if (!state.mdText.trim()) return null;
    const base = state.mdSize;
    const height = drawMarkdown(measureCtx, false, base);
    if (height > MAX_HEIGHT) return { height: height };

    artCanvas.height = height;
    const ctx = artCanvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAPER_WIDTH, height);
    ctx.textBaseline = 'alphabetic';
    drawMarkdown(ctx, true, base);
    return { height: height, algo: 'direct', brightness: 128, note: 'note' };
}
