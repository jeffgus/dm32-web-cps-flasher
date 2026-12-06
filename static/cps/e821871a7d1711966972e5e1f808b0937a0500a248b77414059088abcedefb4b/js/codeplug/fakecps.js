// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// A simulated RadioFoundry radio as the codeplug editor sees it: the debug link VERSION answer and the open-firmware CPS
// (reads, sector writes, C 5), on a data flash with the codeplug at a base address. Writes outside the codeplug's
// room are refused as the radio refuses them (cps-protocol.md 2.3). For the tests and the page's #sim mode.

import { concat, crc32, le32 } from "../flasher/bytes.js?v=c16ffd9bbf";
import { frame, parseFrames } from "../flasher/link.js?v=c16ffd9bbf";
import { decodeBlock, encodeBlock } from "../flasher/lz4.js?v=c16ffd9bbf";

const BLOCK = 4096, EE_SIZE = 0x10000, FL_START = 0x20000;
const SUMS_MAX = 16, DATA_MAX = 61, READ_MAX = 1000;	// the firmware's (cps_fast.h)
const R = { RANGE: 1, NO_STAGING: 3, STATE: 6, CRC: 7, STREAM: 8, FLASH: 9 };

export class FakeCpsRadio {
	// foreign: the settings region still holds another firmware's data until a STORAGE CLAIM (settings-store.md 5).
	// uid: the byte the chip UID is filled with (INFO_CHIP), so two radios can be told apart. features: VERSION's list
	// (IDDB_COMPACT for a radio that reads a format C ID database; no CPS_FAST: this radio speaks only the CPS).
	// release: VERSION's release, for a radio that runs one. gitTime: VERSION's git_time, 0 for none. noMap: a memory chip
	// smaller than the board's flash map needs: no settings region (STORAGE answers unavailable). region: the STORAGE
	// INFO region byte instead of ours or foreign (0: a map whose flash didn't start). radioInfo: area 9
	// answered, with the chip's size (core/cps/cps_openfw.c). With CPS_FAST in features the radio also speaks the fast
	// codeplug protocol (docs/spec/cps-fast.md: direct sessions, no staging). failAfter: the radio refuses every block or
	// sector write after that many, as a flash that fails or a write cut short would leave it
	constructor({ board = "DM-1701", base = 0, end = 0xE00000, size = 0x1000000, image = null, cable = false, foreign = false, uid = 0x11,
		features = "FM,DMR", release = null, gitTime = 0, noMap = false, radioInfo = false, region = null, programmingLocked = false,
		failAfter = Infinity } = {}) {
		Object.assign(this, { board, base, end, cable, foreign, uid, features, release, gitTime, noMap, radioInfo, region, programmingLocked, failAfter });
		this.spi = new Uint8Array(size).fill(0xFF);
		if (image) this.spi.set(image.subarray(0, Math.min(image.length, end - base)), base);
		this.writes = [];		// [addr, length] of every X 2
		this.commits = 0;
		this.reloads = 0;
		this.readBytes = 0;
		this.blocks = [];		// image address of every block the fast protocol wrote, in order
		this.fast = null;		// the fast protocol's session
	}

	// Whether one more write takes (failAfter)
	takes() {
		if (this.failAfter <= 0) return false;
		this.failAfter--;
		return true;
	}

	// An image block the fast protocol may read and write (cps_fast.c block_ok)
	blockOk(off) {
		const end = this.end - this.base;
		return off % BLOCK === 0 && (off < EE_SIZE || (off >= FL_START && off + BLOCK <= end)) && this.base + off + BLOCK <= this.spi.length;
	}

	// One CODEPLUG request (cps-fast.md 3): the reply's payload after the status, or a status (and reason) refused
	fastAnswer(p) {
		const u16 = (o) => p[o] | (p[o + 1] << 8), u32 = (o) => (p[o] | (p[o + 1] << 8) | (p[o + 2] << 16) | (p[o + 3] << 24)) >>> 0;
		const le16 = (v) => [v & 0xFF, v >> 8];
		const ok = (...b) => Uint8Array.from([0, ...b]);
		const refuse = (why) => Uint8Array.of(7, why);
		const block = (a) => this.spi.subarray(this.base + a, this.base + a + BLOCK);
		const blank = (b) => b.every((x) => x === 0xFF);
		const s = this.fast;
		switch (p[0]) {
		case 0:		// INFO
			return ok(1, 2, ...le16(BLOCK), SUMS_MAX, DATA_MAX, ...le16(READ_MAX), ...le32(EE_SIZE), ...le32(FL_START), ...le32(this.end - this.base), ...le32(this.base), 0, 0);
		case 1: {	// SUMS
			const a = u32(1), n = p[5];
			if (!n || n > SUMS_MAX) return Uint8Array.of(2);
			for (let i = 0; i < n; i++) if (!this.blockOk(a + i * BLOCK)) return refuse(R.RANGE);
			let mask = 0;
			const crcs = [];
			for (let i = 0; i < n; i++) {
				const b = block(a + i * BLOCK);
				if (blank(b)) mask |= 1 << i;
				crcs.push(...le32(crc32(b)));
			}
			return ok(...le32(a), n, ...le16(mask), ...crcs);
		}
		case 2: {	// READ
			const a = u32(1), off = u16(5);
			if (!this.blockOk(a)) return refuse(R.RANGE);
			const b = block(a), empty = blank(b);
			const stream = empty ? new Uint8Array(0) : encodeBlock(b);
			if (off > stream.length) return Uint8Array.of(2);
			this.readBytes += BLOCK;
			const part = stream.subarray(off, off + READ_MAX);
			return ok(...le32(a), empty ? 2 : 1, ...le16(stream.length), ...le32(crc32(b)), ...le16(off), 0, ...part);
		}
		case 3:		// BEGIN
			if (s) return refuse(R.STATE);
			if (p[1]) return refuse(R.NO_STAGING);
			this.fast = { block: null, written: 0 };
			return ok(0, 0);
		case 4: {	// BLOCK
			if (!s) return refuse(R.STATE);
			const a = u32(1);
			if (!this.blockOk(a)) return refuse(R.RANGE);
			s.block = { addr: a, format: p[5], length: u16(6), crc: u32(8), stream: new Uint8Array(0) };
			return ok();
		}
		case 5: {	// DATA
			if (!s?.block) return refuse(R.STATE);
			const off = u16(1), data = p.subarray(3);
			if (off + data.length > s.block.stream.length) {
				if (off !== s.block.stream.length || off + data.length > s.block.length) return refuse(R.STREAM);
				s.block.stream = concat(s.block.stream, data);
			}
			return ok(...le16(s.block.stream.length));
		}
		case 6: {	// END: the block decoded, checked and written
			const b = s?.block;
			if (!b) return refuse(R.STATE);
			s.block = null;
			let bytes;
			try {
				bytes = b.format === 2 ? new Uint8Array(BLOCK).fill(0xFF) : decodeBlock(b.stream, BLOCK);
			} catch {
				return refuse(R.STREAM);
			}
			if (crc32(bytes) !== b.crc) return refuse(R.CRC);
			if (!this.takes()) return refuse(R.FLASH);
			this.spi.set(bytes, this.base + b.addr);
			this.blocks.push(b.addr);
			s.written++;
			return ok();
		}
		case 7:		// COMMIT
			if (!s || s.block) return refuse(R.STATE);
			this.fast = null;
			this.commits++;
			return ok();
		case 8:		// STATUS
			return ok(s ? 1 : 0, 0, ...le16(s?.written || 0), 0, 0, 0);
		case 9:		// ABORT
			this.fast = null;
			return ok();
		default:
			return Uint8Array.of(1);
		}
	}

	writable(a, n) {
		const ee = a >= this.base && a + n <= this.base + 0x10000;
		const fl = a >= this.base + 0x20000 && a + n <= this.end;
		return ee || fl;
	}

	answer(req) {
		if (req[0] === 0xA5) {
			// a window of requests sent in one write (fast DATA): each answered in turn
			const all = parseFrames(req);
			if (all.length > 1) return concat(...all.map((x) => this.answer(frame(x.cmd, x.seq, x.payload))));
			const f = all[0];
			if (f?.cmd === 0x02) {
				const text = `proto=1\ngit=0123abcd\n${this.gitTime ? `git_time=${this.gitTime}\n` : ""}${this.release ? `release=${this.release}\n` : ""}board=${this.board}\nfeatures=${this.features}\ncodec=present\n${this.programmingLocked ? "programming_locked=1\n" : ""}`;
				return frame(0x82, f.seq, concat(new Uint8Array([0]), new TextEncoder().encode(text)));
			}
			const ok = (...b) => frame(f.cmd | 0x80, f.seq, new Uint8Array([0, ...b]));
			if (f?.cmd === 0x1C && this.features.split(",").includes("CPS_FAST")) return frame(0x9C, f.seq, this.fastAnswer(f.payload));
			if (f?.cmd === 0x0B) return ok(...new Uint8Array(28).fill(this.uid));	// INFO_CHIP: the UID's low word 0x11111111 by default
			if (f?.cmd === 0x0F && this.noMap) return frame(0x8F, f.seq, new Uint8Array([4]));
			if (f?.cmd === 0x0F && f.payload[0] === 0) return ok(this.region ?? (this.foreign ? 2 : 1), 0, ...new Uint8Array(24));
			if (f?.cmd === 0x0F && f.payload[0] === 2) {
				if (!this.foreign || f.payload[1] !== this.uid) return frame(0x8F, f.seq, new Uint8Array([this.foreign ? 7 : 4, 1]));
				this.foreign = false;
				this.claims = (this.claims || 0) + 1;
				return ok();
			}
			return frame((f?.cmd ?? 0) | 0x80, f?.seq ?? 0, new Uint8Array([1]));
		}
		if (req[0] === 0x52) {
			const addr = ((req[2] << 24) | (req[3] << 16) | (req[4] << 8) | req[5]) >>> 0, len = (req[6] << 8) | req[7];
			if (req[1] === 9 && this.radioInfo) {
				const d = new Uint8Array(46);
				d[0] = 3;
				d[4] = 6;
				d.set(new TextEncoder().encode("0123abcd"), 8);
				d.set(new TextEncoder().encode("20261101120000"), 24);
				d[40] = Math.log2(this.spi.length);
				d[41] = 0x40;
				return concat(new Uint8Array([0x52, 0, 46]), d);
			}
			if (req[1] !== 1 || len === 0 || addr + len > this.spi.length) return new Uint8Array([0x2D]);
			this.readBytes += len;
			return concat(new Uint8Array([0x52, len >> 8, len & 0xFF]), this.spi.subarray(addr, addr + len));
		}
		if (req[0] === 0x58) {
			if (req[1] === 1) {
				if (this.foreign || this.sector) {
					this.sector = null;	// a sector still pending is dropped with the refusal, as the radio does
					return new Uint8Array([0x2D]);
				}
				this.pending = ((req[2] << 16) | (req[3] << 8) | req[4]) * 4096;
				this.sector = this.spi.slice(this.pending, this.pending + 4096);
				return req.subarray(0, 2);
			}
			if (req[1] === 2 && this.sector) {
				const addr = ((req[2] << 24) | (req[3] << 16) | (req[4] << 8) | req[5]) >>> 0, len = (req[6] << 8) | req[7];
				if (addr < this.pending || addr + len > this.pending + 4096 || !this.writable(addr, len)) {
					this.sector = null;	// a refusal drops the pending sector (open-firmware-cps.md 2.2)
					return new Uint8Array([0x2D]);
				}
				this.sector.set(req.subarray(8, 8 + len), addr - this.pending);
				this.writes.push([addr, len]);
				return req.subarray(0, 2);
			}
			if (req[1] === 3 && this.sector) {
				if (!this.takes()) {
					this.sector = null;
					return new Uint8Array([0x2D]);
				}
				this.spi.set(this.sector, this.pending);
				this.sector = null;
				this.commits++;
				return req.subarray(0, 2);
			}
			return new Uint8Array([0x2D]);
		}
		if (req[0] === 0x43) {
			if (req[1] === 5) this.reloads++;
			return new Uint8Array([0x2D]);
		}
		return new Uint8Array([0x2D]);
	}

	// A stream as SerialStream offers it (buf, clear, take, write, close)
	stream() {
		const radio = this;
		const s = {
			buf: new Uint8Array(0),
			clear() { s.buf = new Uint8Array(0); },
			take(n) {
				const o = s.buf.slice(0, n);
				s.buf = s.buf.slice(n);
				return o;
			},
			async write(data) {
				s.buf = concat(s.buf, radio.answer(data));
			},
			async close() {},
		};
		return s;
	}
}
