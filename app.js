/*
 * UI wiring for the server-free version: everything talks straight to the
 * printer over Web Bluetooth.
 *
 * Copyright © 2021-2023 NaitLee Soft. License GPL-3.0-or-later.
 *
 * Depends on generator.js (state, render, printableMono, artCanvas, $)
 * and printer.js (CatPrinter).
 */

'use strict';

const printer = new CatPrinter();
let printing = false;

function say(text, kind) {
    const el = $('status');
    el.textContent = text;
    el.className = 'status' + (kind ? ' ' + kind : '');
}

function showProgress(fraction) {
    const wrap = $('progress');
    if (fraction === null) {
        wrap.classList.add('hidden');
        return;
    }
    wrap.classList.remove('hidden');
    $('progress-bar').style.width = Math.round(fraction * 100) + '%';
}

function showConnection() {
    const on = printer.connected;
    $('device-name').textContent = on ? printer.deviceName || 'printer' : 'not connected';
    $('btn-connect').textContent = on ? 'Disconnect' : 'Connect';
    $('printer-dot').classList.toggle('on', on);
}

/* ------------------------------------------------------------------ *
 * Printing
 * ------------------------------------------------------------------ */

function friendlyError(error) {
    const name = (error && error.name) || '';
    const message = (error && error.message) || String(error);
    if (name === 'PrinterAborted') return 'Stopped. ✋';
    if (name === 'NotFoundError') return 'No printer picked. Is it switched on? 🔌';
    if (name === 'SecurityError' || message.indexOf('web-bluetooth-unavailable') !== -1)
        return 'This page needs to be opened over https:// or from localhost.';
    if (message.indexOf('no-printer-characteristic') !== -1)
        return 'That device is not a cat printer 😿';
    if (name === 'NetworkError' || message.indexOf('not-connected') !== -1)
        return 'Lost the printer. Switch it off and on, then try again 🔁';
    if (name === 'NotSupportedError') return 'The printer refused that. Try reconnecting.';
    return 'Something went wrong: ' + message;
}

/** The device picker only opens while the click that triggered us is still fresh */
async function ensureConnected(everything) {
    if (printer.connected) return;
    say('Pick your printer…', 'busy');
    await printer.requestDevice(everything);
    say('Connecting…', 'busy');
    await printer.connect();
    showConnection();
}

async function doPrint() {
    if (printing) return;
    if (!printableMono) {
        say('Nothing to print yet.', 'bad');
        return;
    }
    if (!CatPrinter.available) {
        say(browserProblem(), 'bad');
        return;
    }

    printing = true;
    $('btn-print').disabled = true;
    $('btn-stop').classList.remove('hidden');
    try {
        await ensureConnected(false);
        say('Printing… hold the paper! 🖨️', 'busy');
        showProgress(0);
        await printer.printMono(printableMono, PAPER_WIDTH, artCanvas.height, {
            energy: parseInt($('energy').value, 10) * 0x100,
            speed: parseInt($('quality').value, 10),
            dryRun: $('dry-run').checked,
            onProgress: (done, total) => showProgress(done / total)
        });
        say('All done! 🐛✨', 'good');
    } catch (error) {
        say(friendlyError(error), 'bad');
    } finally {
        printing = false;
        $('btn-print').disabled = false;
        $('btn-stop').classList.add('hidden');
        showProgress(null);
        showConnection();
    }
}

async function toggleConnection(everything) {
    if (printer.connected) {
        printer.disconnect();
        showConnection();
        say('Disconnected.');
        return;
    }
    try {
        await ensureConnected(everything);
        say('Connected to ' + (printer.deviceName || 'printer') + ' 🎉', 'good');
    } catch (error) {
        say(friendlyError(error), 'bad');
        showConnection();
    }
}

function savePng() {
    const names = { worm: 'worm', grid: 'letters', text: 'text', picture: 'picture', md: 'note' };
    const link = document.createElement('a');
    link.download = (names[state.mode] || 'print') + '.png';
    link.href = $('preview').toDataURL('image/png');
    link.click();
}

/* ------------------------------------------------------------------ *
 * Browser support
 * ------------------------------------------------------------------ */

function browserProblem() {
    // Chrome reports file:// as a secure context but still refuses Bluetooth there,
    // so this case has to be caught on its own
    if (location.protocol === 'file:')
        return 'Opening this file directly will not work — browsers block Bluetooth on file:// pages. ' +
            'Serve this folder from localhost (see README) or put it on an https:// address.';
    if (!window.isSecureContext)
        return 'Web Bluetooth needs a secure page. Open this from localhost or an https:// address ' +
            '— opening the file directly will not work.';
    if (!navigator.bluetooth)
        return 'This browser cannot talk to Bluetooth printers. Try Chrome or Edge on ' +
            'Windows, macOS, Linux, Android or ChromeOS. (Safari and Firefox do not support it, ' +
            'and neither does iPhone/iPad.)';
    return '';
}

function checkBrowser() {
    const problem = browserProblem();
    if (!problem) return true;
    const banner = $('browser-warning');
    banner.textContent = '⚠️ ' + problem;
    banner.classList.remove('hidden');
    $('btn-print').disabled = true;
    $('btn-connect').disabled = true;
    $('btn-connect-any').disabled = true;
    return false;
}

/* ------------------------------------------------------------------ *
 * Wiring
 * ------------------------------------------------------------------ */

function applyMode() {
    const mode = state.mode;
    for (const el of document.querySelectorAll('[data-modes]'))
        el.classList.toggle('hidden', el.dataset.modes.split(' ').indexOf(mode) === -1);
    if (mode === 'worm' || mode === 'grid') {
        syncSize();
        updateSpacingLabel();
    }
}

function updateSpacingLabel() {
    const pct = Math.round(state.spacing * 100);
    const what = state.mode === 'grid' ? 'rows' : 'bubbles';
    $('spacing-out').textContent =
        pct < 0 ? what + ' overlap by ' + -pct + '%' :
        pct === 0 ? what + ' just touching' :
        what + ' ' + pct + '% apart';
}

/**
 * The size cap moves with the mode and with which way the head faces,
 * so re-point the slider and pull the current size back in if it no longer fits.
 */
function syncSize() {
    const slider = $('size');
    const max = maxRadius();
    slider.max = String(max);
    state.radius = Math.min(state.radius, max);
    slider.value = String(state.radius);

    const mm = ((state.radius * 2) / PAPER_DPI) * 25.4;
    const what = state.mode === 'grid' ? 'box' : 'bubble';
    $('size-out').textContent = state.radius >= max
        ? 'as big as the paper takes — ' + what + ' ' + mm.toFixed(0) + ' mm wide'
        : what + ' ' + mm.toFixed(0) + ' mm wide';
}

function chipGroup(container, attribute, apply) {
    container.addEventListener('click', (event) => {
        const chip = event.target.closest('.chip');
        if (!chip || !chip.dataset[attribute]) return;
        for (const other of container.querySelectorAll('.chip')) other.classList.remove('active');
        chip.classList.add('active');
        apply(chip.dataset[attribute]);
        render();
    });
}

function init() {
    chipGroup($('mode-chips'), 'mode', (value) => {
        state.mode = value;
        applyMode();
    });
    chipGroup($('preset-chips'), 'preset', (value) => {
        state.preset = value;
        $('custom-field').classList.toggle('hidden', value !== 'custom');
        $('custom-hint').classList.toggle('hidden', value !== 'custom');
    });
    chipGroup($('blank-chips'), 'blankstyle', (value) => (state.blankStyle = value));
    chipGroup($('letterstyle-chips'), 'letterstyle', (value) => (state.letterStyle = value));
    chipGroup($('boxstyle-chips'), 'boxstyle', (value) => (state.boxStyle = value));
    chipGroup($('creature-chips'), 'creature', (value) => {
        state.creature = value;
        // the King's profile head is wide, so the size cap tightens
        syncSize();
    });
    chipGroup($('path-chips'), 'path', (value) => (state.path = value));
    chipGroup($('chardir-chips'), 'chardir', (value) => (state.charDir = value));
    chipGroup($('headdir-chips'), 'headdir', (value) => {
        state.headDir = value;
        // a sideways head needs its antennae room across the roll, so the cap drops
        syncSize();
    });

    $('size').addEventListener('input', (event) => {
        state.radius = parseInt(event.target.value, 10);
        syncSize();
        render();
    });
    $('spacing').addEventListener('input', (event) => {
        state.spacing = parseInt(event.target.value, 10) / 100;
        updateSpacingLabel();
        render();
    });
    $('custom-text').addEventListener('input', (event) => {
        state.custom = event.target.value;
        render();
    });
    $('title-text').addEventListener('input', (event) => {
        state.title = event.target.value.trim();
        render();
    });
    $('blank-pct').addEventListener('input', (event) => {
        state.blankPct = parseInt(event.target.value, 10);
        $('blank-out').textContent = state.blankPct + '%';
        render();
    });
    $('btn-shuffle').addEventListener('click', () => {
        state.seed = Math.floor(Math.random() * 1e9) + 1;
        render();
    });
    // --- text mode
    $('text-area').value = state.textText;
    $('text-area').addEventListener('input', (event) => {
        state.textText = event.target.value;
        render();
    });
    chipGroup($('textfont-chips'), 'textfont', (value) => (state.textFont = value));
    chipGroup($('textalign-chips'), 'textalign', (value) => (state.textAlign = value));
    $('text-size').addEventListener('input', (event) => {
        state.textSize = parseInt(event.target.value, 10);
        $('text-size-out').textContent = event.target.value;
        render();
    });

    // --- picture mode
    $('pic-choose').addEventListener('click', () => $('pic-file').click());
    $('pic-file').addEventListener('change', (event) => {
        addPictureFiles(event.target.files);
        event.target.value = '';    // so the same file can be added again
    });
    chipGroup($('piccols-chips'), 'piccols', (value) => (state.picCols = parseInt(value, 10)));
    $('pic-padding').addEventListener('input', (event) => {
        state.picPad = parseInt(event.target.value, 10);
        $('pic-padding-out').textContent = event.target.value;
        render();
    });
    chipGroup($('picalgo-chips'), 'picalgo', (value) => (state.picAlgo = value));
    $('pic-brightness').addEventListener('input', (event) => {
        state.picBrightness = parseInt(event.target.value, 10);
        $('pic-brightness-out').textContent = event.target.value;
        render();
    });
    $('pic-rotate').addEventListener('change', (event) => {
        state.picRotate = event.target.checked;
        render();
    });
    // drop an image anywhere; switches to picture mode by itself
    document.addEventListener('dragover', (event) => {
        event.preventDefault();
        document.body.classList.add('dropping');
    });
    document.addEventListener('dragleave', () => document.body.classList.remove('dropping'));
    document.addEventListener('drop', (event) => {
        event.preventDefault();
        document.body.classList.remove('dropping');
        const files = event.dataTransfer && event.dataTransfer.files;
        if (!files || !files.length) return;
        if (state.mode !== 'picture') {
            state.mode = 'picture';
            for (const chip of $('mode-chips').querySelectorAll('.chip'))
                chip.classList.toggle('active', chip.dataset.mode === 'picture');
            applyMode();
        }
        addPictureFiles(files);
    });

    // --- markdown mode
    $('md-area').value = state.mdText;
    $('md-area').addEventListener('input', (event) => {
        state.mdText = event.target.value;
        render();
    });
    $('md-size').addEventListener('input', (event) => {
        state.mdSize = parseInt(event.target.value, 10);
        $('md-size-out').textContent = event.target.value;
        render();
    });

    $('btn-print').addEventListener('click', doPrint);
    $('btn-stop').addEventListener('click', () => {
        printer.stop();
        say('Stopping…', 'busy');
    });
    $('btn-connect').addEventListener('click', () => toggleConnection(false));
    $('btn-connect-any').addEventListener('click', () => toggleConnection(true));
    $('btn-save').addEventListener('click', savePng);
    $('energy').addEventListener('input', (e) => ($('energy-out').textContent = e.target.value));
    $('quality').addEventListener('input', (e) => ($('quality-out').textContent = e.target.value));

    printer.onConnectionChange = () => {
        showConnection();
        if (!printer.connected && printing) say('The printer disconnected. 😿', 'bad');
    };

    state.custom = $('custom-text').value;
    state.seed = Math.floor(Math.random() * 1e9) + 1;
    applyMode();
    render();
    showConnection();
    showProgress(null);
    if (checkBrowser()) say('Ready. Press Print, or Connect up in the corner. 😺');
    else say('Bluetooth printing is not available here — you can still save a PNG.', 'bad');
}

document.addEventListener('DOMContentLoaded', init);
