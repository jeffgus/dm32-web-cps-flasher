// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// The network directories' file (DM32-nxdn-p25 docs/spec/dmr-networks.md 4): talkgroup and reflector names for the
// channel networks, and the NXDN ID list (4.1), in the last 512 KB of the radio's open-firmware area. The bytes must be
// the ones tools/net_write.py encode_dirs makes for the same lists and build time; read_list and read_nxdn_ids are
// followed rule for rule, so a list gives the same entries and the same warnings here as with the loader.
//
// A directory here: {tag (up to 8 characters), kind (0 talkgroups, 1 reflectors, 2 modules), strings (1 a name, 2 a name
// and a second line), records: [[number, name bytes, line bytes]] sorted by number}. Image addresses as in image.js.

import { crc32 } from "../flasher/bytes.js?v=c16ffd9bbf";
import { FL } from "./image.js?v=c16ffd9bbf";

export const PAGE = 4096;
export const DIR_SIZE = 0x80000;		// the file's area: the last 512 KB of the image (net_dir.h NET_DIR_SIZE)
export const RPT_SIZE = 0x20000;		// the repeater list's: the top 128 KB of it, never touched here
export const DIR_FILE_MAX = DIR_SIZE - RPT_SIZE;
export const DIR_MAX = 32;
export const TAG_LEN = 8;
export const NAME_MAX = 24;
export const LINE_MAX = 40;
const PAGE_FILL = 3686;				// a record page is closed at 90 %, as the ID database's
const ROW = 24;
const INDEX_ENTRY = 8;
export const SAME = 0xFF;			// a second line's length byte: the line of the record before, in its page (version 2)
export const KINDS = { talkgroups: 0, reflectors: 1, modules: 2, calls: 3 };

// --- The D-STAR call list (net_write.py read_calls; dmr-networks.md 9.4) ---
// A destination call sign as its eight characters (upper case, spaces after), null when it is none
export function callField(s) {
	const v = String(s ?? "").replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "").toUpperCase();	// (spaces around it are not part of it)
	return v && v.length <= 8 && /^[A-Z0-9 /]+$/.test(v) ? v.padEnd(8, " ") : null;
}

// [[number, name bytes, line bytes]] of a call list's text: a line each, the call sign PTT sends to, its name and a
// group's leave call sign (tab, ';' or ','), numbered in the file's order; the line holds the two call signs. report
// gains the lines left out (unread) and the zone routing entries ('/', zone)
export function readCalls(text, { report = newReport() } = {}) {
	const out = [];
	for (const raw of lines(text)) {
		const row = raw.replace(/[\r\n]+$/, "");
		if (!row.trim() || row.trimStart().startsWith("#")) continue;
		const sep = row.includes("\t") ? "\t" : row.includes(";") ? ";" : ",";
		const cols = row.split(sep);
		const ur = callField(cols[0]);
		const off = cols.length > 2 && cols[2].trim() ? callField(cols[2]) : " ".repeat(8);
		if (ur === null || off === null || ["CQCQCQ", "UR", "CALL", "CALLSIGN"].includes(ur.trim())) {	// (or a header)
			report.unread++;
			continue;
		}
		if (ur.startsWith("/")) report.zone = (report.zone ?? 0) + 1;
		const nm = cols.length > 1 ? cols[1].replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "") : "";
		const name = radioText(nm || ur.trim(), NAME_MAX, report);
		out.push([out.length + 1, name, ascii(ur + off)]);
	}
	return out;
}
export const NXDN_ID_TAG = "NXDNID";		// the NXDN ID list's tag (4.1): no network may use it
export const NXDN_ID_MAX = 65535;

export class DirError extends Error {
	constructor(code, params = {}) {
		super(code);
		this.name = "DirError";
		this.code = code;
		this.params = params;
	}
}

// --- Where the file lives ---

// The file's base as an image address for a codeplug room ending at end (an image address), or null when the room is
// too small for it: net_dir.c net_dir_base, openfw_flash being the flash image's start
export function dirBase(end) {
	if (!Number.isFinite(end) || end < FL + 2 * DIR_SIZE || end % PAGE !== 0) return null;
	return end - DIR_SIZE;
}

// Where the DMR ID database's room ends for a codeplug room ending at end: below the directories' area when the room
// has one (dmr_iddb.c room_end)
export function iddbRoomEnd(end) {
	return dirBase(end) ?? end;
}

// --- Text (net_write.py radio_text) ---

// Python's str.strip() whitespace, not JavaScript's trim() (which also takes U+FEFF and leaves U+001C-U+001F, U+0085)
const WS = "\t\n\v\f\r\x1c\x1d\x1e\x1f \x85\xa0                　";
const isWs = (c) => WS.includes(c);
export function pyStrip(s, chars = null) {
	const set = chars === null ? isWs : (c) => chars.includes(c);
	let a = 0, b = s.length;
	while (a < b && set(s[a])) a++;
	while (b > a && set(s[b - 1])) b--;
	return s.slice(a, b);
}
const pyLstrip = (s) => {
	let a = 0;
	while (a < s.length && isWs(s[a])) a++;
	return s.slice(a);
};
const isDigits = (s) => /^[0-9]+$/.test(s);
// Python's str.isdigit() of one character: decimal digits of any script, and superscripts and other digit signs
const pyIsDigit = (c) => c !== undefined && /[\p{Nd}\u00B2\u00B3\u00B9\u2070\u2074-\u2079\u2080-\u2089\u2460-\u2468\u2474-\u247C\u2488-\u2490\u24EA\u24F5-\u24FD\u24FF\u2776-\u277E\u2780-\u2788\u278A-\u2792\u1369-\u1371\u19DA\u{10A40}-\u{10A43}\u{1F100}-\u{1F10A}]/u.test(c);

// s in the radio's text bytes (one a character: ASCII and Latin-1 0xA0-0xFF), at most limit. A character Latin-1 has
// is kept, another is folded to its plain form, or to a space when it has none; spaces are collapsed. report counts the
// names changed ("replaced") and cut ("cut")
export function radioText(s, limit, report = null) {
	const out = [];
	let changed = false;
	for (const ch of String(s).normalize("NFC")) {
		const c = ch.codePointAt(0);
		if ((c >= 0x20 && c < 0x7F) || (c >= 0xA0 && c <= 0xFF)) {
			out.push(c);
			continue;
		}
		changed = true;
		const plain = [...ch.normalize("NFKD")].filter((x) => x.codePointAt(0) >= 0x20 && x.codePointAt(0) < 0x7F).join("");
		for (const x of plain || " ") out.push(x.charCodeAt(0));
	}
	// bytes.split() and a join: the only whitespace byte left is the space
	const words = [];
	let w = [];
	for (const c of out) {
		if (c === 0x20) {
			if (w.length) words.push(w);
			w = [];
		} else w.push(c);
	}
	if (w.length) words.push(w);
	let text = [];
	words.forEach((x, i) => {
		if (i) text.push(0x20);
		text.push(...x);
	});
	if (report && changed) report.replaced++;
	if (text.length > limit) {
		if (report) report.cut++;
		text = text.slice(0, limit);
		while (text.length && text[text.length - 1] === 0x20) text.pop();
	}
	return Uint8Array.from(text);
}

export const textOf = (b) => String.fromCharCode(...b);
const ascii = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
const sameBytes = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// A list's report: counts for the warnings, and log, every line left out or changed as {line, code, params} in
// net_write.py's codes (log_line): heading, not_entry, sep, range, dup, split, replaced, cut
export function newReport() {
	return { replaced: 0, cut: 0, skipped: 0, unread: 0, dup: 0, split: 0, log: [] };
}

const SEP_NAMES = { ";": "';'", ",": "','", "\t": "a tab" };

function logLine(report, line, code, params = {}) {
	report.log?.push({ line, code, params });
}

// radioText(), with a log entry when s is changed (characters the radio can't show) or cut (net_write.py logged_text)
function loggedText(s, limit, report, line, what = "name") {
	const r = report.replaced, c = report.cut;
	const b = radioText(s, limit, report);
	if (report.replaced > r) logLine(report, line, "replaced", { what, text: s, stored: textOf(b) });
	if (report.cut > c) logLine(report, line, "cut", { what, text: s, stored: textOf(b), limit });
	return b;
}

// A line whose first column is no entry's: a heading or a line left out. When the second column is a number, the log
// says the number belongs first (net_write.py not_entry)
function notEntry(report, line, cols, modules, heading) {
	const second = !modules && cols.length > 1 && isDigits(cols[1]) ? cols[1] : "";
	logLine(report, line, heading ? "heading" : "not_entry", { first: cols[0], second, modules });
}

// --- D-STAR modules (net_write.py module_number, module_text) ---

const MODULE_TYPES = { REF: 1, DCS: 2, XRF: 3 };

export function moduleNumber(text) {
	const s = String(text).toUpperCase().replaceAll(" ", "");
	if (s.length !== 7 || !(s.slice(0, 3) in MODULE_TYPES) || !isDigits(s.slice(3, 6)) || !(s[6] >= "A" && s[6] <= "Z")) return null;
	return MODULE_TYPES[s.slice(0, 3)] * 100000 + Number(s.slice(3, 6)) * 100 + s.charCodeAt(6) - 64;
}

export function moduleText(number) {
	const kind = Math.floor(number / 100000), refl = Math.floor(number / 100) % 1000, mod = number % 100;
	const name = Object.keys(MODULE_TYPES).find((k) => MODULE_TYPES[k] === kind);
	return name && mod >= 1 && mod <= 26 ? `${name}${String(refl).padStart(3, "0")} ${String.fromCharCode(64 + mod)}` : "";
}

// --- List files (net_write.py read_list) ---

// A list file's lines as Python's text mode gives them (universal newlines), the encoding's byte order mark dropped
function lines(text) {
	const s = String(text).replace(/^﻿/, "");
	const out = s.split(/\r\n|\r|\n/);
	if (out.length && out[out.length - 1] === "") out.pop();
	return out;
}

// The separator of a list file, from a line of it: a tab, else whichever of ';' and ',' comes first
export function listSep(line) {
	line = pyStrip(line);
	if (line.includes("\t")) return "\t";
	const found = [";", ","].filter((c) => line.includes(c)).map((c) => [line.indexOf(c), c]).sort((a, b) => a[0] - b[0]);
	return found.length ? found[0][1] : ",";
}

function looksLikeData(line, modules) {
	const first = pyStrip(pyStrip(line, "\r\n").split(listSep(line))[0]);
	return modules ? moduleNumber(first) !== null : isDigits(first);
}

function startsLikeData(line, modules) {
	const s = pyStrip(line).toUpperCase();
	return modules ? s.slice(0, 3) in MODULE_TYPES && /^[0-9]/.test(pyLstrip(s.slice(3))) : /^[0-9]/.test(s);
}

// Python's str.split(sep, maxsplit)
function splitMax(s, sep, max) {
	const out = [];
	let rest = s;
	while (out.length < max) {
		const i = rest.indexOf(sep);
		if (i < 0) break;
		out.push(rest.slice(0, i));
		rest = rest.slice(i + sep.length);
	}
	out.push(rest);
	return out;
}

// [[number, name bytes, line bytes]] of a list file's text, sorted, the first of each number kept. modules: the first
// column is a D-STAR reflector and module. report (newReport()) gains the names replaced or cut, the lines left out
// for another separator than the file's (skipped) and the lines that begin as data but can't be read (unread)
export function readList(text, { nameCol = 1, lineCol = null, stripPrefix = null, width = 6, modules = false, report = newReport() } = {}) {
	const out = new Map(), firstLine = new Map();
	let fileSep = null, seenData = false, heading = false, n = 0;
	for (const raw of lines(text)) {
		n++;
		const row = pyStrip(raw);
		if (!row || row.startsWith("#")) continue;
		const sep = fileSep || listSep(row);
		const cols = row.split(sep).map((c) => pyStrip(c));
		let num;
		if (modules) num = moduleNumber(cols[0]);
		else num = isDigits(cols[0]) ? Number(cols[0]) : null;
		if (num === null) {
			if (fileSep !== null && looksLikeData(row, modules)) {
				report.skipped++;
				logLine(report, n, "sep", { sep: SEP_NAMES[listSep(row)], file_sep: SEP_NAMES[fileSep] });
			} else if (!seenData && !heading && !startsLikeData(row, modules)) {
				heading = true;
				notEntry(report, n, cols, modules, true);
			} else {
				report.unread++;
				notEntry(report, n, cols, modules, false);
			}
			continue;
		}
		seenData = true;
		if (/[\t;,]/.test(row)) fileSep = sep;
		if (stripPrefix !== null) {
			if (Math.floor(num / 10 ** width) !== stripPrefix) continue;
			num %= 10 ** width;
		}
		if (!(num > 0 && num <= 0xFFFFFF)) {
			report.unread++;
			logLine(report, n, "range", { number: cols[0], max: 0xFFFFFF });
			continue;
		}
		if (out.has(num)) {
			report.dup++;
			logLine(report, n, "dup", { number: num, first_line: firstLine.get(num) });
			continue;
		}
		firstLine.set(num, n);
		if (sep === "," && lineCol !== null && cols.length > Math.max(nameCol, lineCol) + 1) {
			report.split++;
			logLine(report, n, "split");
		}
		let name;
		if (sep === "," && lineCol === null) {
			const parts = splitMax(row, sep, nameCol);
			name = parts.length > nameCol ? parts[nameCol] : "";
		} else name = cols.length > nameCol ? cols[nameCol] : "";
		const line = lineCol !== null && cols.length > lineCol ? cols[lineCol] : "";
		let nb = loggedText(name, NAME_MAX, report, n);
		if (!nb.length) nb = ascii(modules ? moduleText(num) : String(num));
		const lb = loggedText(line, LINE_MAX, report, n, "line");
		out.set(num, [num, nb, sameBytes(lb, nb) ? new Uint8Array(0) : lb]);
	}
	return [...out.keys()].sort((a, b) => a - b).map((k) => out.get(k));
}

// --- The NXDN ID list (net_write.py read_nxdn_ids) ---

// Rows of a CSV text as Python's csv.reader reads it (the excel dialect): quotes doubled inside a quoted field, a
// quote inside an unquoted field kept, characters after a closing quote kept, a blank line an empty row
export function csvRows(text) {
	const s = String(text);
	const rows = [];
	let row = [], field = "", state = "start", i = 0, line = 1;
	const endField = () => {
		row.push(field);
		field = "";
	};
	while (i < s.length) {
		const c = s[i];
		if (state === "quoted") {
			if (c === '"' && s[i + 1] === '"') {
				field += '"';
				i += 2;
				continue;
			}
			if (c === '"') state = "after";
			else {
				field += c;
				if (c === "\n" || (c === "\r" && s[i + 1] !== "\n")) line++;
			}
			i++;
			continue;
		}
		if (c === "\r" || c === "\n") {
			if (state !== "start" || row.length) endField();
			Object.defineProperty(row, "line", { value: line++ });	// (not enumerable: rows stay plain arrays)
			rows.push(row);
			row = [];
			state = "start";
			i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
			continue;
		}
		if (c === ",") {
			endField();
			state = "fstart";
		} else if (c === '"' && (state === "start" || state === "fstart")) state = "quoted";
		else {
			field += c;
			state = "field";
		}
		i++;
	}
	if (state !== "start") {
		endField();
		Object.defineProperty(row, "line", { value: line });
		rows.push(row);
	}
	return rows;
}

// [[id, name bytes, empty]] of radioid.net's NXDN list (RADIO_ID, CALLSIGN, FIRST_NAME, ...; a header line first): the
// name is the call sign and first name. IDs past 65535, and lines that begin as an ID but aren't one, are counted in
// report.unread, never kept; the first line of an ID is kept
export function readNxdnIds(text, { report = newReport() } = {}) {
	const out = new Map(), firstLine = new Map();
	let heading = false;
	for (const row of csvRows(String(text).replace(/^\uFEFF/, ""))) {
		const n = row.line;
		if (!row.length || !pyStrip(row[0]) || pyLstrip(row[0]).startsWith("#")) continue;
		const first = pyStrip(row[0]);
		if (!isDigits(first)) {
			if (!out.size && !heading && !pyIsDigit(first[0])) {
				heading = true;		// the header line
				logLine(report, n, "heading", { first, second: "", modules: false });
			} else {
				report.unread++;
				logLine(report, n, "not_entry", { first, second: "", modules: false });
			}
			continue;
		}
		const num = Number(first);
		if (!(num > 0 && num <= NXDN_ID_MAX)) {
			report.unread++;
			logLine(report, n, "range", { number: first, max: NXDN_ID_MAX });
			continue;
		}
		if (out.has(num)) {
			report.dup++;
			logLine(report, n, "dup", { number: num, first_line: firstLine.get(num) });
			continue;
		}
		firstLine.set(num, n);
		const words = row.slice(1, 3).map((c) => pyStrip(c)).filter(Boolean);
		let name = loggedText(words.join(" "), NAME_MAX, report, n);
		if (!name.length) name = ascii(String(num));
		out.set(num, [num, name, new Uint8Array(0)]);
	}
	return [...out.keys()].sort((a, b) => a - b).map((k) => out.get(k));
}

// --- The file (net_write.py encode_dirs, decode_dirs) ---

function leb(v) {
	const out = [];
	for (;;) {
		const b = v % 128;
		v = Math.floor(v / 128);
		out.push(b | (v ? 0x80 : 0));
		if (!v) return out;
	}
}

const le16 = (v) => [v & 0xFF, (v >> 8) & 0xFF];
const le32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];
const filledPage = (bytes) => {
	const p = new Uint8Array(PAGE).fill(0xFF);
	p.set(bytes);
	return p;
};

// A tag's 8 bytes: its characters padded with spaces
export function tagBytes(tag) {
	const s = String(tag);
	if (s.length < 1 || s.length > TAG_LEN || !/^[\x21-\x7E]+$/.test(s) || s !== s.toUpperCase()) throw new DirError("dir_tag", { tag: s });
	return ascii(s.padEnd(TAG_LEN, " "));
}

// The number of pages a directory takes (its index page and record pages), for the room check before an import
export function dirPages(d) {
	return encodePages(d).length;
}

// [index page, record pages...] of one directory, as encode_dirs lays it out from first (the index page's number)
function encodePages(d, first = 1) {
	const pages = [null];
	const index = [];
	let cur = [0, 0], count = 0, prev = 0, start = 0, prevLine = null, same = false;
	const close = () => {
		if (count) {
			cur[0] = count & 0xFF;
			cur[1] = count >> 8;
			index.push(...le32(start), ...le16(first + pages.length), ...le16(count));
			pages.push(filledPage(cur));
		}
		cur = [0, 0];
		count = 0;
	};
	// A second line the same as the record before's, in the same page, is the one byte SAME (net_write.py's rule)
	const tailOf = (name, line, repeat) => [name.length, ...name,
		...(d.strings !== 2 ? [] : repeat ? [SAME] : [line.length, ...line])];
	for (const [num, name, line] of d.records) {
		let repeat = Boolean(count && line.length && prevLine && sameBytes(line, prevLine));
		let body = [...leb(count ? num - prev : num), ...tailOf(name, line, repeat)];
		if (count && cur.length + body.length > PAGE_FILL) {
			close();
			repeat = false;
			body = [...leb(num), ...tailOf(name, line, false)];
		}
		if (!count) start = num;
		same ||= repeat;
		cur.push(...body);
		count++;
		prev = num;
		prevLine = line;
	}
	close();
	if (index.length > PAGE) throw new DirError("dir_index_full", { tag: d.tag });
	pages[0] = filledPage(index);
	pages.entries = index.length / INDEX_ENTRY;
	pages.same = same;
	return pages;
}

// The file's bytes for dirs, deterministic for one build time (seconds since 1970)
export function encodeDirs(dirs, built) {
	if (dirs.length > DIR_MAX) throw new DirError("dir_too_many", { n: dirs.length, max: DIR_MAX });
	const pages = [null];
	const rows = [];
	let same = false;			// SAME used: the file is version 2
	for (const d of dirs) {
		const tag = tagBytes(d.tag);
		const indexPage = pages.length;
		const own = encodePages(d, indexPage);
		pages.push(...own);
		const entries = own.entries;
		same ||= own.same;
		rows.push(...tag, d.kind, d.strings, ...le16(d.records.length), ...le16(indexPage), ...le16(entries),
			...le16(entries ? indexPage + 1 : 0), 0, 0, 0, 0, 0, 0);
	}
	if (pages.length * PAGE > DIR_FILE_MAX) throw new DirError("dir_too_big", { bytes: pages.length * PAGE, max: DIR_FILE_MAX });
	const head = [0x4E, 0x44, 0x69, 0x72, same ? 2 : 1, dirs.length, ...le16(pages.length), ...le32(crc32(Uint8Array.from(rows))), ...le32(built >>> 0)];
	pages[0] = filledPage([...head, ...rows]);
	const out = new Uint8Array(pages.length * PAGE);
	pages.forEach((p, i) => out.set(p, i * PAGE));
	return out;
}

// The header of a file, or null when data holds none: {count, pages, crc, built}
export function readDirHeader(data) {
	if (!data || data.length < 16 || data[0] !== 0x4E || data[1] !== 0x44 || data[2] !== 0x69 || data[3] !== 0x72 || (data[4] !== 1 && data[4] !== 2) || data[5] > DIR_MAX) return null;
	const pages = data[6] | (data[7] << 8);
	if (!pages || pages * PAGE > DIR_SIZE) return null;
	return { count: data[5], pages, crc: (data[8] | (data[9] << 8) | (data[10] << 16) | (data[11] << 24)) >>> 0,
		built: (data[12] | (data[13] << 8) | (data[14] << 16) | (data[15] << 24)) >>> 0 };
}

// {built, list: [directory]} of a file, null when it is none (or damaged: its table's CRC or its pages wrong)
export function decodeDirs(data) {
	const h = readDirHeader(data);
	if (!h || data.length < PAGE || crc32(data.subarray(16, 16 + ROW * h.count)) !== h.crc || h.pages * PAGE > data.length) return null;
	const u16 = (a) => data[a] | (data[a + 1] << 8);
	const u32 = (a) => (data[a] | (data[a + 1] << 8) | (data[a + 2] << 16) | (data[a + 3] << 24)) >>> 0;
	const list = [];
	try {
		for (let i = 0; i < h.count; i++) {
			const r = 16 + ROW * i;
			const tag = textOf(data.subarray(r, r + TAG_LEN)).replace(/[\0\xFF ]+$/, "");
			const kind = data[r + 8], strings = data[r + 9], ipage = u16(r + 12), entries = u16(r + 14);
			if (strings < 1 || strings > 2 || (entries && (ipage < 1 || ipage >= h.pages))) return null;
			const records = [];
			for (let e = 0; e < entries; e++) {
				const at = ipage * PAGE + e * INDEX_ENTRY, page = u16(at + 4), count = u16(at + 6);
				if (page < 1 || page >= h.pages) return null;
				let p = page * PAGE + 2, num = 0;
				for (let k = 0; k < count; k++) {
					let v = 0, mul = 1, b;
					do {
						b = data[p++];
						v += (b & 0x7F) * mul;
						mul *= 128;
					} while (b & 0x80 && mul < 2 ** 35);
					num = k === 0 ? v : num + v;
					const texts = [];
					for (let s = 0; s < strings; s++) {
						const n = data[p];
						if (s === 1 && n === SAME) {
							if (k === 0) return null;	// nothing before it in the page
							texts.push(records[records.length - 1][2]);
							p++;
							continue;
						}
						texts.push(data.slice(p + 1, p + 1 + n));
						p += 1 + n;
					}
					if (p > (page + 1) * PAGE) return null;
					records.push([num, texts[0], strings === 2 ? texts[1] : new Uint8Array(0)]);
				}
			}
			list.push({ tag, kind, strings, records });
		}
	} catch {
		return null;
	}
	return { built: h.built, list };
}

// --- The editor's directories (model.dirs) ---
// null: the radio's directories aren't known (a file opened, a new codeplug): a write leaves them as they are.
// {built, list, raw}: the directories the radio is to hold. raw: the file as read, while nothing changed, so a write
// compares the radio's own bytes and sends nothing; an edit drops it and the file is made again with a new build time

// The file a write is to leave on the radio: bytes, or null for none (every directory removed: its header page erased)
export function dirsFile(dirs) {
	if (!dirs) return undefined;
	if (dirs.raw) return dirs.raw;
	return dirs.list.length ? encodeDirs(dirs.list, dirs.built) : null;
}

// dirs (or none yet) with the directory of tag replaced by d, or removed when d is null; a new object, for undo.
// Throws DirError when the file would not fit
export function withDirectory(dirs, tag, d, built = Math.floor(Date.now() / 1000)) {
	const list = (dirs?.list ?? []).filter((x) => x.tag !== tag);
	if (d) {
		const at = (dirs?.list ?? []).findIndex((x) => x.tag === tag);
		list.splice(at < 0 ? list.length : at, 0, { ...d, tag });
	}
	const next = { built, list, raw: null };
	if (list.length) encodeDirs(list, built);	// the room and the count checked now, not at the write
	return next;
}

export const findDir = (dirs, tag) => dirs?.list.find((d) => d.tag === tag) ?? null;

// Bytes the file takes, and how many pages: for the room line
export function dirsUse(dirs) {
	const f = dirs ? dirsFile(dirs) : null;
	const pages = f ? readDirHeader(f)?.pages ?? 0 : 0;
	return { bytes: pages * PAGE, max: DIR_FILE_MAX, pages };
}
