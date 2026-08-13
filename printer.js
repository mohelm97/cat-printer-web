/*
 * Cat-Printer over Web Bluetooth — no server, no Python.
 *
 * The wire protocol here is a direct port of Cat-Printer's `printer_lib/commander.py`
 * and `PrinterDriver._print_bitmap`, so it speaks to the same GB/GT/MX/YT family.
 *
 * Copyright © 2021-2023 NaitLee Soft. License GPL-3.0-or-later.
 * Protocol pieces derived from printer_lib/commander.py (CC0-1.0).
 */

'use strict';

/** Bluetooth names we know how to drive. Printers may append junk, so match by prefix. */
const CAT_MODELS = [
    'GB01', 'GB02', 'GB03', 'GT01', 'MX05', 'MX06', 'MX08', 'MX09', 'MX10',
    'MX11', 'PD01', 'YT01', 'SC03h', 'MXTP', '_ZZ00'
];
/** These take the newer "start printing" command */
const NEW_KIND = ['GB03'];
/** These mishandle the feed command, so we push blank rows out instead */
const PROBLEM_FEEDING = ['MX05', 'MX06', 'MX08', 'MX09', 'MX10'];

/* The driver characteristics live under one of these services depending on model.
   Web Bluetooth will not hand us a service we did not ask for up front. */
const SERVICE_UUIDS = [0xae30, 0xaf30, 0x18f0];
const TX_PREFIX = '0000ae01';
const RX_PREFIX = '0000ae02';

const FLOW_PAUSE = [0x51, 0x78, 0xae, 0x01, 0x01, 0x00, 0x10, 0x70, 0xff];
const FLOW_RESUME = [0x51, 0x78, 0xae, 0x01, 0x01, 0x00, 0x00, 0x00, 0xff];

const START_LATTICE = [0xaa, 0x55, 0x17, 0x38, 0x44, 0x5f, 0x5f, 0x5f, 0x44, 0x38, 0x2c];
const END_LATTICE = [0xaa, 0x55, 0x17, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x17];

const CRC8_TABLE = [
    0x00, 0x07, 0x0e, 0x09, 0x1c, 0x1b, 0x12, 0x15, 0x38, 0x3f, 0x36, 0x31,
    0x24, 0x23, 0x2a, 0x2d, 0x70, 0x77, 0x7e, 0x79, 0x6c, 0x6b, 0x62, 0x65,
    0x48, 0x4f, 0x46, 0x41, 0x54, 0x53, 0x5a, 0x5d, 0xe0, 0xe7, 0xee, 0xe9,
    0xfc, 0xfb, 0xf2, 0xf5, 0xd8, 0xdf, 0xd6, 0xd1, 0xc4, 0xc3, 0xca, 0xcd,
    0x90, 0x97, 0x9e, 0x99, 0x8c, 0x8b, 0x82, 0x85, 0xa8, 0xaf, 0xa6, 0xa1,
    0xb4, 0xb3, 0xba, 0xbd, 0xc7, 0xc0, 0xc9, 0xce, 0xdb, 0xdc, 0xd5, 0xd2,
    0xff, 0xf8, 0xf1, 0xf6, 0xe3, 0xe4, 0xed, 0xea, 0xb7, 0xb0, 0xb9, 0xbe,
    0xab, 0xac, 0xa5, 0xa2, 0x8f, 0x88, 0x81, 0x86, 0x93, 0x94, 0x9d, 0x9a,
    0x27, 0x20, 0x29, 0x2e, 0x3b, 0x3c, 0x35, 0x32, 0x1f, 0x18, 0x11, 0x16,
    0x03, 0x04, 0x0d, 0x0a, 0x57, 0x50, 0x59, 0x5e, 0x4b, 0x4c, 0x45, 0x42,
    0x6f, 0x68, 0x61, 0x66, 0x73, 0x74, 0x7d, 0x7a, 0x89, 0x8e, 0x87, 0x80,
    0x95, 0x92, 0x9b, 0x9c, 0xb1, 0xb6, 0xbf, 0xb8, 0xad, 0xaa, 0xa3, 0xa4,
    0xf9, 0xfe, 0xf7, 0xf0, 0xe5, 0xe2, 0xeb, 0xec, 0xc1, 0xc6, 0xcf, 0xc8,
    0xdd, 0xda, 0xd3, 0xd4, 0x69, 0x6e, 0x67, 0x60, 0x75, 0x72, 0x7b, 0x7c,
    0x51, 0x56, 0x5f, 0x58, 0x4d, 0x4a, 0x43, 0x44, 0x19, 0x1e, 0x17, 0x10,
    0x05, 0x02, 0x0b, 0x0c, 0x21, 0x26, 0x2f, 0x28, 0x3d, 0x3a, 0x33, 0x34,
    0x4e, 0x49, 0x40, 0x47, 0x52, 0x55, 0x5c, 0x5b, 0x76, 0x71, 0x78, 0x7f,
    0x6a, 0x6d, 0x64, 0x63, 0x3e, 0x39, 0x30, 0x37, 0x22, 0x25, 0x2c, 0x2b,
    0x06, 0x01, 0x08, 0x0f, 0x1a, 0x1d, 0x14, 0x13, 0xae, 0xa9, 0xa0, 0xa7,
    0xb2, 0xb5, 0xbc, 0xbb, 0x96, 0x91, 0x98, 0x9f, 0x8a, 0x8d, 0x84, 0x83,
    0xde, 0xd9, 0xd0, 0xd7, 0xc2, 0xc5, 0xcc, 0xcb, 0xe6, 0xe1, 0xe8, 0xef,
    0xfa, 0xfd, 0xf4, 0xf3
];

function crc8(data) {
    let crc = 0;
    for (let i = 0; i < data.length; ++i) crc = CRC8_TABLE[(crc ^ data[i]) & 0xff];
    return crc & 0xff;
}

/** Little-endian, clamped to what `length` bytes can hold — same as int_to_bytes() */
function intToBytes(value, length) {
    length = length || 1;
    const max = Math.pow(2, length * 8) - 1;
    let i = Math.max(0, Math.min(Math.round(value), max));
    const out = new Uint8Array(length);
    for (let p = 0; p < length; ++p) {
        out[p] = i & 0xff;
        i = Math.floor(i / 256);
    }
    return out;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function sameBytes(view, expected) {
    if (view.byteLength !== expected.length) return false;
    for (let i = 0; i < expected.length; ++i) if (view.getUint8(i) !== expected[i]) return false;
    return true;
}

function modelOf(name) {
    const match = CAT_MODELS.filter((m) => name && name.startsWith(m))
        .sort((a, b) => b.length - a.length)[0];
    return {
        name: match || null,
        isNewKind: NEW_KIND.indexOf(match) !== -1,
        problemFeeding: PROBLEM_FEEDING.indexOf(match) !== -1
    };
}

class PrinterAborted extends Error {
    constructor() {
        super('aborted');
        this.name = 'PrinterAborted';
    }
}

class CatPrinter {
    constructor() {
        this.device = null;
        this.tx = null;
        this.rx = null;
        this.model = modelOf(null);
        /** the printer tells us to hold off when its buffer fills */
        this.paused = false;
        this.mtu = 200;
        this.pending = [];
        this.pendingSize = 0;
        this.aborted = false;
        /** called with ('connected' | 'disconnected') */
        this.onConnectionChange = () => {};
    }

    static get available() {
        return typeof navigator !== 'undefined' && !!navigator.bluetooth;
    }

    get connected() {
        return !!(this.device && this.device.gatt && this.device.gatt.connected && this.tx);
    }

    get deviceName() {
        return (this.device && this.device.name) || '';
    }

    /**
     * Must be called straight from a click — the browser only shows its device
     * picker while a user gesture is still fresh.
     * @param everything list every Bluetooth device, not just known cat printers
     */
    async requestDevice(everything) {
        if (!CatPrinter.available) throw new Error('web-bluetooth-unavailable');
        const options = everything
            ? { acceptAllDevices: true, optionalServices: SERVICE_UUIDS }
            : { filters: CAT_MODELS.map((n) => ({ namePrefix: n })), optionalServices: SERVICE_UUIDS };
        this.device = await navigator.bluetooth.requestDevice(options);
        this.model = modelOf(this.device.name);
        this.device.addEventListener('gattserverdisconnected', () => {
            this.tx = this.rx = null;
            this.onConnectionChange('disconnected');
        });
    }

    async connect() {
        if (!this.device) throw new Error('no-device-picked');
        const server = await this.device.gatt.connect();
        this.tx = this.rx = null;

        let services = [];
        try {
            services = await server.getPrimaryServices();
        } catch (error) {
            services = [];
        }
        for (const service of services) {
            let chars = [];
            try {
                chars = await service.getCharacteristics();
            } catch (error) {
                continue;
            }
            for (const char of chars) {
                if (char.uuid.startsWith(TX_PREFIX)) this.tx = char;
                else if (char.uuid.startsWith(RX_PREFIX)) this.rx = char;
            }
        }
        if (!this.tx) {
            try { this.device.gatt.disconnect(); } catch (error) { /* already gone */ }
            throw new Error('no-printer-characteristic');
        }

        if (this.rx && this.rx.properties.notify) {
            await this.rx.startNotifications();
            this.rx.addEventListener('characteristicvaluechanged', (event) => {
                const value = event.target.value;
                if (sameBytes(value, FLOW_PAUSE)) this.paused = true;
                else if (sameBytes(value, FLOW_RESUME)) this.paused = false;
            });
        }
        this.paused = false;
        this.onConnectionChange('connected');
    }

    disconnect() {
        if (this.device && this.device.gatt && this.device.gatt.connected) this.device.gatt.disconnect();
        this.tx = this.rx = null;
    }

    /* ---------------- wire format ---------------- */

    makeCommand(bit, payload) {
        if (payload.length > 0xff) throw new Error('command payload too big');
        const out = new Uint8Array(payload.length + 8);
        out.set([0x51, 0x78, bit, 0x00, payload.length, 0x00], 0);
        out.set(payload, 6);
        out[6 + payload.length] = crc8(payload);
        out[7 + payload.length] = 0xff;
        return out;
    }

    /** Buffer some bytes; nothing leaves until flush() */
    send(bytes) {
        this.pending.push(bytes);
        this.pendingSize += bytes.length;
    }

    async maybeFlush() {
        if (this.pendingSize > this.mtu * 16 && !this.paused) await this.flush();
    }

    async flush() {
        if (!this.pendingSize) return;
        const buffer = new Uint8Array(this.pendingSize);
        let p = 0;
        for (const part of this.pending) {
            buffer.set(part, p);
            p += part.length;
        }
        this.pending = [];
        this.pendingSize = 0;

        for (let i = 0; i < buffer.length; i += this.mtu) {
            if (this.aborted) throw new PrinterAborted();
            // the printer asks us to wait while it catches up
            while (this.paused) {
                if (this.aborted) throw new PrinterAborted();
                await sleep(200);
            }
            await this.write(buffer.subarray(i, i + this.mtu));
            await sleep(20);
        }
    }

    async write(chunk) {
        if (!this.connected) throw new Error('not-connected');
        if (this.tx.properties.writeWithoutResponse && this.tx.writeValueWithoutResponse)
            await this.tx.writeValueWithoutResponse(chunk);
        else await this.tx.writeValue(chunk);
    }

    /* ---------------- printing ---------------- */

    /**
     * Print a 1-bit image.
     * @param mono   one byte per pixel, 0x00 black / 0xff white, row-major
     * @param width  must be a multiple of 8 (384 for these printers)
     * @param energy thermal strength, 0x0000..0xffff
     * @param speed  paper feed value; lower is quicker but prints lighter
     */
    async printMono(mono, width, height, options) {
        const opts = options || {};
        const onProgress = opts.onProgress || function () {};
        const bytesPerRow = width / 8;
        this.aborted = false;
        this.pending = [];
        this.pendingSize = 0;

        // --- prepare
        const sendConfig = () => {
            if (opts.speed) this.send(this.makeCommand(0xbd, intToBytes(opts.speed)));
            if (opts.energy != null) this.send(this.makeCommand(0xaf, intToBytes(opts.energy, 2)));
            this.send(this.makeCommand(0xbe, intToBytes(1)));                   // apply energy
        };
        this.send(this.makeCommand(0xa3, intToBytes(0)));                       // device state
        this.send(this.model.isNewKind
            ? new Uint8Array([0x12, 0x51, 0x78, 0xa3, 0x00, 0x01, 0x00, 0x00, 0x00, 0xff])
            : new Uint8Array([0x51, 0x78, 0xa3, 0x00, 0x01, 0x00, 0x00, 0x00, 0xff]));
        this.send(this.makeCommand(0xa4, intToBytes(50)));                      // 200 dpi
        sendConfig();
        this.send(this.makeCommand(0xa9, intToBytes(0)));                       // update device
        await this.flush();
        this.send(this.makeCommand(0xa6, new Uint8Array(START_LATTICE)));
        // some firmwares only latch speed/energy when they arrive after the
        // lattice marker (the order other cat-printer drivers use) — send twice
        sendConfig();

        // --- the image, one row per command
        const row = new Uint8Array(bytesPerRow);
        for (let y = 0; y < height; ++y) {
            row.fill(0);
            if (!opts.dryRun) {
                const start = y * width;
                for (let x = 0; x < width; ++x) {
                    // black pixel -> set bit; bit order is LSB-first, which is what
                    // commander.py achieves by reversing each byte of the PBM data
                    if (mono[start + x] < 0x80) row[x >> 3] |= 1 << (x & 7);
                }
            }
            this.send(this.makeCommand(0xa2, row.slice()));
            if ((y & 15) === 0) {
                await this.maybeFlush();
                onProgress(y, height);
            }
        }

        // --- finish
        this.send(this.makeCommand(0xa6, new Uint8Array(END_LATTICE)));
        this.send(this.makeCommand(0xbd, intToBytes(8)));                       // slow feed
        if (this.model.problemFeeding) {
            const blank = new Uint8Array(bytesPerRow);
            for (let i = 0; i < 128; ++i) this.send(this.makeCommand(0xa2, blank));
        } else {
            this.send(this.makeCommand(0xa1, intToBytes(128, 2)));              // feed paper
        }
        this.send(this.makeCommand(0xa3, intToBytes(0)));
        await this.flush();
        onProgress(height, height);
    }

    /** Ask an in-flight print to stop at the next chunk boundary */
    stop() {
        this.aborted = true;
    }
}
