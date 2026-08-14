/*
 * Worm and letter-box generators — pure drawing, no printer talk.
 * Shared logic with the server-backed version in ../www/kids.js.
 *
 * Copyright © 2021-2023 NaitLee Soft. License GPL-3.0-or-later.
 *
 * Depends on globals from mono.js: monoGrayscale, monoDirect, monoToRgba
 */

'use strict';

/** Printer paper is a fixed 384 dots wide */
const PAPER_WIDTH = 384;
/** Dots per inch of the thermal head, for the "how long is it" hint */
const PAPER_DPI = 203;
/* Comic Sans covers Latin, Greek and Cyrillic; the rest of the stack is there so
   the browser can fall back per glyph for Arabic. */
const KID_FONT = '"Comic Sans MS", "Chalkboard SE", "Comic Neue", "Segoe UI Rounded",' +
    ' "Segoe UI", Tahoma, "Traditional Arabic", sans-serif';

// Arabic + Arabic Supplement, written as escapes so the file stays ASCII-safe here
const ARABIC_RANGE = new RegExp('[\\u0600-\\u06FF\\u0750-\\u077F]');

/** Head bubble radius and antenna reach, both in units of the body radius */
const HEAD_R = 1.16;
const ANTENNA_REACH = 1.79 * HEAD_R;
/** Canvases taller than this get unreliable across browsers — that is ~2.5 m of paper */
const MAX_HEIGHT = 20000;

const $ = (id) => document.getElementById(id);

const state = {
    /** 'worm' or 'grid' (a sheet of letter boxes) */
    mode: 'worm',
    preset: 'upper',
    custom: 'CAT PRINTER',
    title: '',
    blankPct: 30,
    /** what an empty slot looks like: 'empty' or 'dotted' (a letter to trace) */
    blankStyle: 'empty',
    /** how a filled letter is drawn: 'solid' or 'outline' (hollow, for colouring) */
    letterStyle: 'solid',
    /** grid only: 'dashed', 'solid' or 'none' */
    boxStyle: 'dashed',
    radius: 40,
    /**
     * Extra room between one bubble/row and the next, as a fraction of its size.
     * 0 means they just touch; negative makes them overlap.
     */
    spacing: 0.09,
    /** worm only: which creature the body belongs to: 'worm', 'snake' or 'dragon' */
    creature: 'worm',
    /** worm only: 'wiggle' snakes side to side, 'straight' runs down the middle */
    path: 'wiggle',
    /** worm only: 'up' reads with the strip held tall, 'side' with the strip turned */
    charDir: 'up',
    headDir: 'up',
    seed: 1
};

/** Off-screen canvas the worm is drawn on, also used to measure text at layout time */
const artCanvas = document.createElement('canvas');
artCanvas.width = PAPER_WIDTH;
const measureCtx = artCanvas.getContext('2d');

const TITLE_SIZE = 27;

/** True when the sequence reads right to left, so the letter boxes fill that way */
function isRtl() {
    return state.preset === 'arabic' ||
        (state.preset === 'custom' && ARABIC_RANGE.test(state.custom));
}

/**
 * Biggest radius that still fits across the roll, which depends on what we draw:
 * a grid box is as wide as the paper, while a worm has to leave room for the head
 * and for the antennae sticking out whichever way the head faces.
 */
/** The King's profile head (snout + whisker one way, mane the other) in body radii */
const KING_REACH = 2.05;

function maxRadius() {
    const margin = 8;
    const half = PAPER_WIDTH / 2 - margin;
    if (state.mode === 'grid') return Math.floor(PAPER_WIDTH / 2 - 12);
    const widest = state.creature === 'king'
        ? KING_REACH
        : state.headDir === 'side' ? ANTENNA_REACH : HEAD_R;
    return Math.max(12, Math.floor(Math.min(half, half / widest)));
}

/** Letters are only turned sideways in worm mode */
function sidewaysText() {
    return state.mode === 'worm' && state.charDir === 'side';
}

/** How much vertical room the title needs — sideways titles run down the paper */
function titleBand() {
    if (!state.title) return 12;
    if (!sidewaysText()) return 46;
    measureCtx.font = 'bold ' + TITLE_SIZE + 'px ' + KID_FONT;
    return Math.ceil(Math.min(measureCtx.measureText(state.title).width, PAPER_WIDTH - 40)) + 24;
}

/** Deterministic RNG so the same worm redraws identically until "New one!" */
function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function range(from, to) {
    const out = [];
    for (let i = from; i <= to; ++i) out.push(String(i));
    return out;
}

/** Keep runaway ranges ("0-99999") from freezing the page */
const MAX_SEQUENCE = 500;

/**
 * One token of the custom sequence. Ranges expand:
 *   "0-50"  -> 0, 1, … 50      "20-1" -> counts down
 *   "A-Z"   -> letters          works for any alphabet, e.g. "а-я"
 * Anything else stays as-is, so "CAT" can be one bubble.
 */
function expandToken(token) {
    const numeric = token.match(/^(\d+)-(\d+)$/);
    if (numeric) {
        const from = parseInt(numeric[1], 10);
        const to = parseInt(numeric[2], 10);
        const step = from <= to ? 1 : -1;
        const out = [];
        for (let i = from; step > 0 ? i <= to : i >= to; i += step) {
            out.push(String(i));
            if (out.length >= MAX_SEQUENCE) break;
        }
        return out;
    }
    const chars = Array.from(token);       // code points, so Arabic etc. survive
    if (chars.length === 3 && chars[1] === '-') {
        const from = chars[0].codePointAt(0);
        const to = chars[2].codePointAt(0);
        if (from !== to && Math.abs(to - from) <= MAX_SEQUENCE) {
            const step = from <= to ? 1 : -1;
            const out = [];
            for (let i = from; step > 0 ? i <= to : i >= to; i += step)
                out.push(String.fromCodePoint(i));
            return out;
        }
    }
    return [token];
}

/**
 * The custom box understands three shapes:
 *   one word, no ranges  -> its letters, one per bubble (kids typing a name)
 *   space-separated bits -> one bubble per bit, multi-character allowed
 *   ranges anywhere      -> expanded in place
 */
function parseCustom(text) {
    const tokens = text.trim().split(/\s+/).filter((t) => t !== '');
    if (tokens.length === 0) return [];
    const hasRange = tokens.some((t) => expandToken(t).length > 1);
    if (tokens.length === 1 && !hasRange) return Array.from(tokens[0]);
    return tokens.flatMap(expandToken).slice(0, MAX_SEQUENCE);
}

function buildSequence() {
    switch (state.preset) {
        case 'upper':
            return 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
        case 'lower':
            return 'abcdefghijklmnopqrstuvwxyz'.split('');
        case 'digits':
            return range(0, 9);
        case 'count20':
            return range(1, 20);
        case 'arabic':
            // the 28 letters in their isolated forms
            return 'ابتثجحخدذرزسشصضطظعغفقكلمنهوي'.split('');
        case 'cyrillic':
            return 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ'.split('');
        case 'greek':
            return 'ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩ'.split('');
        case 'custom':
            return parseCustom(state.custom);
        default:
            return [];
    }
}

/** Pick which cells stay empty. Always leave the first couple filled as an example. */
function pickBlanks(count, pct, rand) {
    const wanted = Math.round((count * pct) / 100);
    if (wanted <= 0) return new Set();
    const keepFilled = count > 3 ? 2 : 1;
    const pool = [];
    for (let i = keepFilled; i < count; ++i) pool.push(i);
    for (let i = pool.length - 1; i > 0; --i) {
        const j = Math.floor(rand() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return new Set(pool.slice(0, Math.min(wanted, pool.length)));
}

/* ------------------------------------------------------------------ *
 * Worm generator
 * ------------------------------------------------------------------ */

/**
 * Lay the worm out on a serpentine path: rows alternate direction,
 * with a small "turn" bubble at each row end so the body reads as continuous.
 * Pure math, no drawing — we need the total height before sizing the canvas.
 */
function layoutWorm(chars, r) {
    const margin = 10;
    const pitch = 2 * r * (1 + state.spacing);
    const center = PAPER_WIDTH / 2;
    const headR = r * HEAD_R;
    // the antennae stick out from the head's center in whichever direction it
    // faces; the other axis only has to clear the head bubble itself
    const sideHead = state.headDir === 'side';
    const reach = 1.09 * ANTENNA_REACH * r;   // a little slack past the antenna balls
    let headUp = sideHead ? headR * 1.3 : reach;
    let headSide = sideHead ? reach : headR * 1.3;
    if (state.creature === 'king') {
        // the profile head is wider than tall; rotating it swaps the two
        headUp = (sideHead ? KING_REACH : 1.7) * r;
        headSide = (sideHead ? 1.7 : KING_REACH) * r;
    }
    // how far the worm may swing sideways without running off the roll;
    // dragon fins / the King's segment spikes stick out past the body
    const bodyHalf =
        state.creature === 'dragon' ? r * 1.2 :
        state.creature === 'king' ? r * 1.32 : r;
    const amp = state.path === 'straight'
        ? 0
        : Math.max(0, Math.min(r * 1.5, center - headSide - margin, center - bodyHalf - margin));
    const topY = titleBand() + headUp;

    const rand = mulberry32(state.seed);
    const phase = rand() * Math.PI * 2;
    const xAt = (i) => center + Math.sin(i * 0.55 + phase) * amp;

    const nodes = [{ kind: 'head', x: xAt(0), y: topY, r: headR, dir: 1 }];
    chars.forEach((char, i) =>
        nodes.push({ kind: 'cell', char: char, x: xAt(i + 1), y: topY + (i + 1) * pitch, r: r, dir: 1 })
    );

    // tail: shrinking bubbles trailing off the last body bubble
    const tailSizes = [0.58, 0.40, 0.24];
    const tailStep = r * 0.62 * Math.max(0.4, 1 + state.spacing);
    let ty = topY + chars.length * pitch;
    for (let i = 0; i < tailSizes.length; ++i) {
        ty += tailStep;
        nodes.push({
            kind: 'tail',
            x: xAt(chars.length + 0.5 + i * 0.5),
            y: ty,
            r: r * tailSizes[i],
            dir: 1
        });
    }

    let maxY = 0;
    for (const n of nodes) maxY = Math.max(maxY, n.y + n.r);
    // both dragons' spade tail tips reach past the last tail bubble
    const pad = state.creature === 'dragon' || state.creature === 'king'
        ? Math.max(18, r * 1.3) : 18;
    return { nodes: nodes, height: Math.ceil(maxY + pad) };
}

function drawWorm(ctx, layout, chars) {
    const nodes = layout.nodes;
    const r = state.radius;
    const lw = Math.max(2, Math.round(r * 0.1));
    const rand = mulberry32(state.seed);
    const blanks = pickBlanks(chars.length, state.blankPct, rand);

    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAPER_WIDTH, layout.height);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    drawTitle(ctx);

    // body tube: black outline stroke, then white inner stroke.
    // the tail is left out — it tapers via its own shrinking bubbles.
    const spine = new Path2D();
    nodes.filter((n) => n.kind !== 'tail')
        .forEach((n, i) => (i === 0 ? spine.moveTo(n.x, n.y) : spine.lineTo(n.x, n.y)));
    const tube = 2 * r * 0.6;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = tube + lw * 2;
    ctx.stroke(spine);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = tube;
    ctx.stroke(spine);

    const creature = state.creature || 'worm';

    // dragon back fins go behind the bubbles, so only their tips show
    if (creature === 'dragon') {
        ctx.fillStyle = '#000';
        let cellIdx = 0;
        for (const n of nodes) {
            if (n.kind !== 'cell') continue;
            const side = cellIdx++ % 2 === 0 ? 1 : -1;
            const bx = n.x + side * n.r * 0.7;
            ctx.beginPath();
            ctx.moveTo(bx, n.y - n.r * 0.5);
            ctx.lineTo(n.x + side * n.r * 1.15, n.y - n.r * 0.35);
            ctx.lineTo(bx, n.y + n.r * 0.1);
            ctx.closePath();
            ctx.fill();
        }
    }

    // bubbles — snake and the dragons get a proper tapering tail instead of
    // tail bubbles, and the King's body is armour segments, not circles
    ctx.lineWidth = lw;
    for (let i = 0; i < nodes.length; ++i) {
        const n = nodes[i];
        if (n.kind === 'tail' && creature !== 'worm') continue;
        if (creature === 'king') {
            if (n.kind === 'head') continue;    // drawn as a real head below
            const prev = nodes[i - 1] || n;
            const next = nodes[i + 1] || prev;
            const angle = Math.atan2(next.y - prev.y, next.x - prev.x) - Math.PI / 2;
            drawKingSegment(ctx, n, angle, lw);
            continue;
        }
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
        ctx.strokeStyle = '#000';
        ctx.stroke();
    }

    if (creature !== 'worm') {
        const cells = nodes.filter((n) => n.kind !== 'tail');
        const points = [cells[cells.length - 1]].concat(nodes.filter((n) => n.kind === 'tail'));
        drawTaperTail(ctx, points, r * 0.62, lw, creature === 'dragon' || creature === 'king');
    }

    // face on the head
    const head = nodes[0];
    if (creature === 'snake') drawSnakeHead(ctx, head, lw);
    else if (creature === 'dragon') drawDragonHead(ctx, head, lw);
    else if (creature === 'king') drawKingHead(ctx, head, lw);
    else drawFace(ctx, head, lw);

    // letters
    let cellIndex = 0;
    for (const n of nodes) {
        if (n.kind !== 'cell') continue;
        const i = cellIndex++;
        drawChar(ctx, n.char, n.x, n.y, n.r * 1.45, n.r * 1.15, lw, blanks.has(i));
    }
}

/* ------------------------------------------------------------------ *
 * Letter boxes: a plain grid of characters to trace or colour
 * ------------------------------------------------------------------ */

function layoutGrid(chars, r) {
    const margin = 12;
    const cell = r * 2;
    // one huge box per row is allowed — that is the "as big as the paper" end
    const cols = Math.max(1, Math.floor((PAPER_WIDTH - 2 * margin) / cell));
    const left = (PAPER_WIDTH - cols * cell) / 2;
    const top = titleBand();
    const rtl = isRtl();
    // only the rows move with the spacing slider — the columns stay tidy
    const rowPitch = cell * (1 + state.spacing);

    const nodes = chars.map((char, i) => {
        const raw = i % cols;
        const col = rtl ? cols - 1 - raw : raw;
        return {
            kind: 'cell',
            char: char,
            x: left + col * cell + cell / 2,
            y: top + Math.floor(i / cols) * rowPitch + cell / 2,
            r: cell / 2
        };
    });
    const rows = Math.max(1, Math.ceil(chars.length / cols));
    return {
        nodes: nodes, cell: cell, cols: cols, rows: rows,
        height: Math.ceil(top + (rows - 1) * rowPitch + cell + margin)
    };
}

function drawGrid(ctx, layout, chars) {
    const cell = layout.cell;
    const lw = Math.max(2, Math.round(cell * 0.045));
    const blanks = pickBlanks(chars.length, state.blankPct, mulberry32(state.seed));

    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PAPER_WIDTH, layout.height);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    drawTitle(ctx);

    const pad = cell * 0.08;
    const box = cell - pad * 2;
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lw;
    // boxes first, letters after — with squished spacing a box would otherwise
    // paint over the letter of the row above it
    if (state.boxStyle !== 'none') {
        if (state.boxStyle === 'dashed') ctx.setLineDash([cell * 0.1, cell * 0.075]);
        for (const n of layout.nodes) {
            roundRect(ctx, n.x - box / 2, n.y - box / 2, box, box, cell * 0.16);
            ctx.stroke();
        }
        ctx.setLineDash([]);
    }
    layout.nodes.forEach((n, i) =>
        drawChar(ctx, n.char, n.x, n.y, box * 0.72, box * 0.62, lw, blanks.has(i)));
}

function roundRect(ctx, x, y, w, h, rad) {
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
}

/* ------------------------------------------------------------------ *
 * Shared drawing bits
 * ------------------------------------------------------------------ */

/** Title, turned the same way as the letters so the whole strip reads one way */
function drawTitle(ctx) {
    if (!state.title) return;
    ctx.save();
    ctx.fillStyle = '#000';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold ' + TITLE_SIZE + 'px ' + KID_FONT;
    if (sidewaysText()) {
        ctx.translate(PAPER_WIDTH / 2, 12);
        ctx.rotate(Math.PI / 2);
        ctx.textAlign = 'left';
        ctx.fillText(state.title, 0, 0, PAPER_WIDTH - 40);
    } else {
        ctx.textAlign = 'center';
        ctx.fillText(state.title, PAPER_WIDTH / 2, 24, PAPER_WIDTH - 20);
    }
    ctx.restore();
}

/**
 * One character centred on (x, y).
 * `blank` slots are the ones the child is meant to fill in themselves.
 */
function drawChar(ctx, char, x, y, maxWidth, baseSize, lw, blank) {
    if (blank && state.blankStyle !== 'dotted') return;
    const size = fitFont(ctx, char, maxWidth, baseSize);
    ctx.save();
    ctx.translate(x, y);
    if (sidewaysText()) ctx.rotate(Math.PI / 2);
    ctx.font = 'bold ' + size + 'px ' + KID_FONT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#000';
    ctx.strokeStyle = '#000';
    const dy = size * 0.03;
    if (blank) {
        // a ghost letter to trace over
        ctx.lineWidth = Math.max(1.5, lw * 0.7);
        ctx.setLineDash([3, 3]);
        ctx.strokeText(char, 0, dy);
        ctx.setLineDash([]);
    } else if (state.letterStyle === 'outline') {
        // hollow, so it can be coloured in
        ctx.lineWidth = Math.max(2, size * 0.055);
        ctx.strokeText(char, 0, dy);
    } else {
        ctx.fillText(char, 0, dy);
    }
    ctx.restore();
}

/** Shrink the font until the glyph(s) fit inside the bubble */
function fitFont(ctx, text, maxWidth, base) {
    let size = base;
    ctx.font = 'bold ' + size + 'px ' + KID_FONT;
    const w = ctx.measureText(text).width;
    if (w > maxWidth) size = Math.max(8, Math.floor((size * maxWidth) / w));
    return Math.round(size);
}

/** Drawn in the head's own coordinates: antennae toward -y, face looking +x */
function drawFace(ctx, head, lw) {
    const r = head.r;
    ctx.save();
    ctx.translate(head.x, head.y);
    if (state.headDir === 'side') ctx.rotate(Math.PI / 2);
    const cx = r * 0.1;
    const cy = 0;

    // antennae
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lw;
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + s * r * 0.35, cy - r * 0.85);
        ctx.quadraticCurveTo(cx + s * r * 0.7, cy - r * 1.35, cx + s * r * 0.55, cy - r * 1.6);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx + s * r * 0.55, cy - r * 1.68, Math.max(2.5, r * 0.11), 0, Math.PI * 2);
        ctx.fillStyle = '#000';
        ctx.fill();
    }

    // eyes
    ctx.fillStyle = '#000';
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(cx + s * r * 0.32, cy - r * 0.18, Math.max(2.5, r * 0.13), 0, Math.PI * 2);
        ctx.fill();
    }

    // smile
    ctx.beginPath();
    ctx.arc(cx, cy + r * 0.1, r * 0.42, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lw;
    ctx.stroke();
    ctx.restore();
}

/**
 * A smooth tail that narrows to a point, following the tail bubble positions.
 * `spade` adds the dragon's arrowhead on the tip.
 */
function drawTaperTail(ctx, points, w0, lw, spade) {
    const left = [], right = [];
    let dx = 0, dy = 1;
    for (let i = 0; i < points.length; ++i) {
        const a = points[Math.max(0, i - 1)];
        const b = points[Math.min(points.length - 1, i + 1)];
        const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        dx = (b.x - a.x) / len;
        dy = (b.y - a.y) / len;
        const w = w0 * (1 - i / (points.length - 1));
        left.push({ x: points[i].x - dy * w, y: points[i].y + dx * w });
        right.push({ x: points[i].x + dy * w, y: points[i].y - dx * w });
    }
    ctx.beginPath();
    ctx.moveTo(left[0].x, left[0].y);
    for (let i = 1; i < left.length; ++i) ctx.lineTo(left[i].x, left[i].y);
    for (let i = right.length - 1; i >= 0; --i) ctx.lineTo(right[i].x, right[i].y);
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lw;
    ctx.stroke();

    if (spade) {
        const tip = points[points.length - 1];
        const s = w0 * 1.5;
        ctx.beginPath();
        ctx.moveTo(tip.x + dx * s, tip.y + dy * s);                    // point
        ctx.lineTo(tip.x - dx * s * 0.2 - dy * s * 0.7, tip.y - dy * s * 0.2 + dx * s * 0.7);
        ctx.lineTo(tip.x - dx * s * 0.2 + dy * s * 0.7, tip.y - dy * s * 0.2 - dx * s * 0.7);
        ctx.closePath();
        ctx.fillStyle = '#000';
        ctx.fill();
    }
}

/** Snake: forked tongue, slit eyes, nostrils. Same local coordinates as drawFace. */
function drawSnakeHead(ctx, head, lw) {
    const r = head.r;
    ctx.save();
    ctx.translate(head.x, head.y);
    if (state.headDir === 'side') ctx.rotate(Math.PI / 2);

    // forked tongue flicking out of the top
    ctx.strokeStyle = '#000';
    ctx.lineWidth = Math.max(1.5, lw * 0.8);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.9);
    ctx.lineTo(0, -r * 1.45);
    ctx.moveTo(0, -r * 1.45);
    ctx.lineTo(-r * 0.16, -r * 1.72);
    ctx.moveTo(0, -r * 1.45);
    ctx.lineTo(r * 0.16, -r * 1.72);
    ctx.stroke();

    // slit eyes
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(s * r * 0.33, -r * 0.15, r * 0.13, r * 0.2, 0, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(1.5, lw * 0.7);
        ctx.stroke();
        ctx.beginPath();
        ctx.ellipse(s * r * 0.33, -r * 0.15, Math.max(1, r * 0.035), r * 0.15, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#000';
        ctx.fill();
    }

    // nostrils
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(s * r * 0.13, r * 0.32, Math.max(1.5, r * 0.05), 0, Math.PI * 2);
        ctx.fill();
    }

    // a thin, content smile
    ctx.beginPath();
    ctx.arc(0, r * 0.22, r * 0.36, 0.25 * Math.PI, 0.75 * Math.PI);
    ctx.lineWidth = Math.max(1.5, lw * 0.7);
    ctx.stroke();
    ctx.restore();
}

/** Dragon: horns, angry brows, side spikes, toothy zigzag grin. */
function drawDragonHead(ctx, head, lw) {
    const r = head.r;
    ctx.save();
    ctx.translate(head.x, head.y);
    if (state.headDir === 'side') ctx.rotate(Math.PI / 2);
    ctx.fillStyle = '#000';
    ctx.strokeStyle = '#000';

    // horns
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * r * 0.28, -r * 0.82);
        ctx.quadraticCurveTo(s * r * 0.9, -r * 1.05, s * r * 0.62, -r * 1.62);
        ctx.quadraticCurveTo(s * r * 0.45, -r * 1.15, s * r * 0.12, -r * 0.95);
        ctx.closePath();
        ctx.fill();
    }

    // side spikes (little ears)
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * r * 0.82, -r * 0.12);
        ctx.lineTo(s * r * 1.18, r * 0.02);
        ctx.lineTo(s * r * 0.82, r * 0.18);
        ctx.closePath();
        ctx.fill();
    }

    // angry brows + eyes
    ctx.lineWidth = Math.max(2, lw * 0.9);
    ctx.lineCap = 'round';
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * r * 0.5, -r * 0.48);
        ctx.lineTo(s * r * 0.14, -r * 0.34);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(s * r * 0.3, -r * 0.12, Math.max(2.5, r * 0.12), 0, Math.PI * 2);
        ctx.fill();
    }

    // nostrils
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(s * r * 0.14, r * 0.3, Math.max(1.5, r * 0.05), 0, Math.PI * 2);
        ctx.fill();
    }

    // toothy zigzag grin
    ctx.lineWidth = Math.max(2, lw * 0.9);
    ctx.beginPath();
    ctx.moveTo(-r * 0.42, r * 0.42);
    ctx.lineTo(-r * 0.21, r * 0.58);
    ctx.lineTo(0, r * 0.42);
    ctx.lineTo(r * 0.21, r * 0.58);
    ctx.lineTo(r * 0.42, r * 0.42);
    ctx.stroke();
    ctx.restore();
}

/**
 * One armour segment of the King: a rounded rectangle turned to follow the
 * body's path, with a spike on each side.
 */
function drawKingSegment(ctx, n, angle, lw) {
    const r = n.r;
    ctx.save();
    ctx.translate(n.x, n.y);
    ctx.rotate(angle);

    // side spikes first, the plate covers their base
    ctx.fillStyle = '#000';
    for (const s of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(s * r * 0.9, -r * 0.5);
        ctx.lineTo(s * r * 1.28, -r * 0.2);
        ctx.lineTo(s * r * 0.9, r * 0.05);
        ctx.closePath();
        ctx.fill();
    }

    // the plate
    roundRect(ctx, -r * 0.95, -r * 0.92, r * 1.9, r * 1.84, r * 0.3);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lw;
    ctx.stroke();

    // two little belly lines along the bottom edge
    ctx.lineWidth = Math.max(1.5, lw * 0.6);
    for (const dy of [0.55, 0.74]) {
        ctx.beginPath();
        ctx.moveTo(-r * 0.6, r * dy);
        ctx.lineTo(r * 0.6, r * dy);
        ctx.stroke();
    }
    ctx.restore();
}

/** The King's head: a proper dragon profile — snout, open jaw, horn, mane, whisker */
function drawKingHead(ctx, head, lw) {
    const hr = head.r;
    ctx.save();
    ctx.translate(head.x, head.y);
    // "sideways" must keep the head's up on the same side as the letters' up
    // AND point the snout out along the strip. For a profile that takes a
    // mirror + quarter turn: local (x, y) -> screen (-y, -x).
    if (state.headDir === 'side') ctx.transform(0, -1, -1, 0, 0, 0);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // mane: three flames off the back of the skull
    ctx.fillStyle = '#000';
    for (const [y0, y1, tipY] of [[-0.55, -0.15, -0.45], [-0.1, 0.3, 0.05], [0.35, 0.7, 0.55]]) {
        ctx.beginPath();
        ctx.moveTo(-hr * 0.8, hr * y0);
        ctx.quadraticCurveTo(-hr * 1.35, hr * tipY, -hr * 1.3, hr * (tipY + 0.05));
        ctx.lineTo(-hr * 0.8, hr * y1);
        ctx.closePath();
        ctx.fill();
    }

    // horn swept back from the crown
    ctx.beginPath();
    ctx.moveTo(-hr * 0.05, -hr * 0.68);
    ctx.quadraticCurveTo(-hr * 0.55, -hr * 1.35, -hr * 0.95, -hr * 1.32);
    ctx.quadraticCurveTo(-hr * 0.5, -hr * 1.05, -hr * 0.42, -hr * 0.52);
    ctx.closePath();
    ctx.fill();

    // skull + snout + open jaw, one closed outline
    ctx.beginPath();
    ctx.moveTo(-hr * 0.85, -hr * 0.5);                                          // back of skull
    ctx.quadraticCurveTo(-hr * 0.3, -hr * 0.85, hr * 0.15, -hr * 0.7);          // crown
    ctx.quadraticCurveTo(hr * 0.5, -hr * 0.62, hr * 0.7, -hr * 0.45);           // brow bump
    ctx.quadraticCurveTo(hr * 1.25, -hr * 0.32, hr * 1.5, -hr * 0.18);          // snout top
    ctx.quadraticCurveTo(hr * 1.62, -hr * 0.1, hr * 1.5, hr * 0.02);            // snout hook
    ctx.quadraticCurveTo(hr * 1.1, hr * 0.06, hr * 0.6, hr * 0.1);              // upper lip
    ctx.lineTo(hr * 1.05, hr * 0.52);                                           // open mouth
    ctx.quadraticCurveTo(hr * 0.6, hr * 0.72, hr * 0.05, hr * 0.72);            // lower jaw
    ctx.quadraticCurveTo(-hr * 0.5, hr * 0.72, -hr * 0.85, hr * 0.55);          // chin
    ctx.closePath();
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = '#000';
    ctx.lineWidth = lw;
    ctx.stroke();

    // the open mouth, black, with two white teeth
    ctx.beginPath();
    ctx.moveTo(hr * 0.6, hr * 0.14);
    ctx.lineTo(hr * 1.32, hr * 0.06);
    ctx.lineTo(hr * 1.0, hr * 0.48);
    ctx.quadraticCurveTo(hr * 0.75, hr * 0.6, hr * 0.6, hr * 0.14);
    ctx.closePath();
    ctx.fillStyle = '#000';
    ctx.fill();
    ctx.fillStyle = '#fff';
    for (const [x, y, s] of [[0.78, 0.16, 1], [1.08, 0.12, 1], [0.92, 0.42, -1]]) {
        ctx.beginPath();
        ctx.moveTo(hr * (x - 0.07), hr * y);
        ctx.lineTo(hr * (x + 0.07), hr * y);
        ctx.lineTo(hr * x, hr * (y + s * 0.16));
        ctx.closePath();
        ctx.fill();
    }

    // eye with a stern brow
    ctx.fillStyle = '#000';
    ctx.beginPath();
    ctx.arc(hr * 0.42, -hr * 0.32, Math.max(2.5, hr * 0.11), 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = Math.max(2, lw * 0.9);
    ctx.beginPath();
    ctx.moveTo(hr * 0.16, -hr * 0.52);
    ctx.lineTo(hr * 0.62, -hr * 0.44);
    ctx.stroke();

    // nostril
    ctx.beginPath();
    ctx.arc(hr * 1.28, -hr * 0.14, Math.max(1.5, hr * 0.05), 0, Math.PI * 2);
    ctx.fill();

    // whisker curling off the snout
    ctx.lineWidth = Math.max(1.5, lw * 0.6);
    ctx.beginPath();
    ctx.moveTo(hr * 1.42, hr * 0.05);
    ctx.quadraticCurveTo(hr * 1.72, hr * 0.28, hr * 1.55, hr * 0.5);
    ctx.quadraticCurveTo(hr * 1.45, hr * 0.62, hr * 1.5, hr * 0.66);
    ctx.stroke();
    ctx.restore();
}

/* ------------------------------------------------------------------ *
 * Render: draw in grayscale, then show exactly what will be printed
 * ------------------------------------------------------------------ */

/** @type {Uint8ClampedArray} last thresholded bitmap, ready for PBM */
let printableMono = null;

function blankPreview(note) {
    const preview = $('preview');
    preview.width = PAPER_WIDTH;
    preview.height = 60;
    const c = preview.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, PAPER_WIDTH, 60);
    printableMono = null;
    $('paper-note').textContent = note;
}

function tooLong(height) {
    blankPreview('Whoa — that would be ' + ((height / PAPER_DPI) * 2.54 / 100).toFixed(1) +
        ' m of paper! Make it smaller or shorter.');
}

/** Shared tail of every mode: art canvas -> 1-bit -> preview + note */
function finishRender(height, algo, brightness, noteStart) {
    const w = PAPER_WIDTH;
    const actx = artCanvas.getContext('2d');
    const rgba = actx.getImageData(0, 0, w, height);
    const gray = monoGrayscale(new Uint32Array(rgba.data.buffer), brightness, true);
    printableMono =
        algo === 'steinberg' ? monoSteinberg(gray, w, height) :
        algo === 'halftone' ? monoHalftone(gray, w, height) :
        monoDirect(gray);

    const preview = $('preview');
    preview.width = w;
    preview.height = height;
    const pctx = preview.getContext('2d');
    const shown = new Uint8ClampedArray(monoToRgba(printableMono).buffer);
    pctx.putImageData(new ImageData(shown, w, height), 0, 0);

    const cm = (height / PAPER_DPI) * 2.54;
    $('paper-note').textContent = noteStart + ' · about ' + cm.toFixed(1) + ' cm of paper';
}

function render() {
    // grown-up modes (modes.js) draw their own art
    if (state.mode === 'text' || state.mode === 'picture' || state.mode === 'md') {
        const out = renderExtra(state.mode);
        if (!out) { blankPreview(extraEmptyNote(state.mode)); return; }
        if (out.height > MAX_HEIGHT) { tooLong(out.height); return; }
        finishRender(out.height, out.algo, out.brightness, out.note);
        return;
    }

    const chars = buildSequence();
    if (chars.length === 0) {
        blankPreview('Type something first!');
        return;
    }

    const worm = state.mode === 'worm';
    const layout = (worm ? layoutWorm : layoutGrid)(chars, state.radius);
    if (layout.height > MAX_HEIGHT) { tooLong(layout.height); return; }
    artCanvas.height = layout.height;
    (worm ? drawWorm : drawGrid)(artCanvas.getContext('2d'), layout, chars);
    finishRender(layout.height, 'direct', 128,
        chars.length + (worm ? ' bubbles' : ' letters'));
}
