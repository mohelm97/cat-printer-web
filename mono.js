/*
 * Turning canvas pixels into the 1-bit image a thermal printer wants.
 * Taken from Cat-Printer's www/image.js so the output matches the original app.
 *
 * Copyright © 2021-2023 NaitLee Soft. License GPL-3.0-or-later.
 */

'use strict';

/** RGBA (as packed uint32) -> one grey byte per pixel */
function monoGrayscale(rgba, brightness, alphaAsWhite) {
    const mono = new Uint8ClampedArray(rgba.length);
    let r = 0.0, g = 0.0, b = 0.0, a = 0.0, m = 0.0, n = 0;
    for (let i = 0; i < mono.length; ++i) {
        n = rgba[i];
        r = n & 0xff, g = (n >> 8) & 0xff, b = (n >> 16) & 0xff;
        a = ((n >> 24) & 0xff) / 0xff;
        if (a < 1 && alphaAsWhite) {
            a = 1 - a;
            r += (0xff - r) * a;
            g += (0xff - g) * a;
            b += (0xff - b) * a;
        } else {
            r *= a;
            g *= a;
            b *= a;
        }
        m = r * 0.2125 + g * 0.7154 + b * 0.0721;
        m += (brightness - 0x80) * (1 - m / 0xff) * (m / 0xff) * 2;
        mono[i] = m;
    }
    return mono;
}

/** Hard threshold — right for line art, which is all this app draws */
function monoDirect(mono) {
    for (let i = 0; i < mono.length; ++i) mono[i] = mono[i] > 0x80 ? 0xff : 0x00;
    return mono;
}

/** Floyd–Steinberg error diffusion — the right choice for photographs */
function monoSteinberg(mono, w, h) {
    let p = 0, m, n, o;
    for (let j = 0; j < h; ++j) {
        for (let i = 0; i < w; ++i) {
            m = mono[p];
            n = mono[p] > 0x80 ? 0xff : 0x00;
            o = m - n;
            mono[p] = n;
            if (i >= 0 && i < w - 1 && j >= 0 && j < h) mono[p + 1] += o * 7 / 16;
            if (i >= 1 && i < w && j >= 0 && j < h - 1) mono[p + w - 1] += o * 3 / 16;
            if (i >= 0 && i < w && j >= 0 && j < h - 1) mono[p + w] += o * 5 / 16;
            if (i >= 0 && i < w - 1 && j >= 0 && j < h - 1) mono[p + w + 1] += o * 1 / 16;
            ++p;
        }
    }
    return mono;
}

/** Clustered-dot halftone, an old-newspaper look */
function monoHalftone(mono, w, h) {
    const spot = 4;
    const spotH = spot / 2 + 1;
    const spotS = spot * spot;
    let i, j, x, y, o = 0.0;
    for (j = 0; j < h - spot; j += spot) {
        for (i = 0; i < w - spot; i += spot) {
            for (x = 0; x < spot; ++x) for (y = 0; y < spot; ++y) o += mono[(j + y) * w + i + x];
            o = (1 - o / spotS / 0xff) * spot;
            for (x = 0; x < spot; ++x) for (y = 0; y < spot; ++y) {
                mono[(j + y) * w + i + x] =
                    Math.abs(x - spotH) >= o || Math.abs(y - spotH) >= o ? 0xff : 0x00;
            }
        }
        for (; i < w; ++i) mono[j * w + i] = 0xff;
    }
    for (; j < h; ++j) for (i = 0; i < w; ++i) mono[j * w + i] = 0xff;
    return mono;
}

/** Back to packed RGBA, so the preview shows exactly what will be printed */
function monoToRgba(mono) {
    const rgba = new Uint32Array(mono.length);
    for (let i = 0; i < mono.length; ++i) {
        rgba[i] = 0xff000000 | (mono[i] << 16) | (mono[i] << 8) | mono[i];
    }
    return rgba;
}
