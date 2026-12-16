// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The repeater list file (DM32-nxdn-p25 docs/spec/repeater-list.md): repeaters with their positions, frequencies and
// modes, for the radio's nearby repeaters and call sign search, in the top 128 KB of the network directories' area. The
// bytes must be the ones tools/repeaters/rptlist.py build makes for the same CSV files, filters and build time:
// rec_from_row, merge, the filters and encode are followed rule for rule, so a CSV gives the same repeaters and the same
// counts here as with the tool. The editor only reads files the user picks: it never fetches a list from anywhere.
//
// A repeater here: {call, name (bytes), lat, lon (packed), freq (125 Hz units), split (1.25 kHz units), modes, tone,
// flags, code, file, line}: the fields of rptlist.py's Rec, and where the row came from, for the import log.

import { crc32 } from "../flasher/bytes.js?v=c16ffd9bbf";
import { csvRows, pyStrip, radioText, textOf } from "./netdir.js";

export const RPT_SIZE = 0x20000;		// the file's area: the top 128 KB of the directories' (rpt_list.h RPT_LIST_SIZE)
export const HEAD = 64;
export const REC = 24;
const VERSION = 1;
const BANDS = 180;
export const NAME_MAX = 24;
const CALL_LEN = 8;
export const REC_MAX = 0xFFFF;
const NAMES_MAX = 0xFFFF;
export const FREQ_UNIT = 125;			// Hz
const SPLIT_UNIT = 1250;			// Hz
const SPLIT_NONE = -0x8000;
const LAT_SCALE = (1 << 23) / 90;
const LON_SCALE = (1 << 23) / 180;
const I24_MAX = (1 << 23) - 1;
const ALPHABET = " -./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
export const SOURCE_LEN = 16;

export const MODES = ["fm", "dstar", "dmr", "p25", "nxdn", "ysf", "m17", "other"];
export const MODE_BIT = Object.fromEntries(MODES.map((m, i) => [m, 1 << i]));
export const MODE_NAMES = { fm: "FM", dstar: "D-STAR", dmr: "DMR", p25: "P25", nxdn: "NXDN", ysf: "YSF", m17: "M17", other: "other" };

const F_EXACT = 0x01, F_OFF_AIR = 0x02, TONE_SHIFT = 2, F_DCS_INV = 0x10, F_CC = 0x20;
const TONE_KINDS = ["", "tone", "tsql", "dcs"];
const CTCSS = [67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8,
	118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 150.0, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8,
	177.3, 179.9, 183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8,
	250.3, 254.1];
const DCS = [23, 25, 26, 31, 32, 36, 43, 47, 51, 53, 54, 65, 71, 72, 73, 74, 114, 115, 116, 122, 125, 131, 132, 134, 143,
	145, 152, 155, 156, 162, 165, 172, 174, 205, 212, 223, 225, 226, 243, 244, 245, 246, 251, 252, 255, 261, 263,
	265, 266, 271, 274, 306, 311, 315, 325, 331, 332, 343, 346, 351, 356, 364, 365, 371, 411, 412, 413, 423, 431,
	432, 445, 446, 452, 454, 455, 462, 464, 465, 466, 503, 506, 516, 523, 526, 532, 546, 565, 606, 612, 624, 627,
	631, 632, 654, 662, 664, 703, 712, 723, 731, 732, 734, 743, 754];

// The common CSV's columns (rptlist.py COLUMNS)
export const COLUMNS = ["call", "name", "lat", "lon", "exact", "freq_mhz", "input_mhz", "modes", "tone_mode", "tone", "dmr_cc",
	"p25_nac", "m17_can", "on_air", "source"];

export class RptError extends Error {
	constructor(code, params = {}) {
		super(code);
		this.name = "RptError";
		this.code = code;
		this.params = params;
	}
}

// --- Python's numbers ---

// round() of a float: halves to the even neighbour (x - floor(x) is exact for a double)
export function pyRound(x) {
	const f = Math.floor(x), d = x - f;
	if (d > 0.5) return f + 1;
	if (d < 0.5) return f;
	return f % 2 === 0 ? f : f + 1;
}

// float() of a string: null where Python raises ValueError. Digits may be grouped with "_"; inf, infinity and nan in any case
const FLOAT = /^[+-]?(?:(?:\d(?:_?\d)*)(?:\.(?:\d(?:_?\d)*)?)?|\.\d(?:_?\d)*)(?:[eE][+-]?\d(?:_?\d)*)?$/;
export function pyFloat(s) {
	const v = pyStrip(String(s ?? ""));
	const special = /^([+-]?)(inf|infinity|nan)$/i.exec(v);
	if (special) return special[2].toLowerCase() === "nan" ? NaN : special[1] === "-" ? -Infinity : Infinity;
	return FLOAT.test(v) ? Number(v.replaceAll("_", "")) : null;
}
const failed = (v) => v === null;

// int() of a string in base 10 or 16 (an optional 0x after the sign): null where Python raises ValueError
export function pyInt(s, base = 10) {
	const v = pyStrip(String(s ?? ""));
	const m = base === 16 ? /^([+-]?)(?:0[xX]_?)?([0-9a-fA-F](?:_?[0-9a-fA-F])*)$/.exec(v) : /^([+-]?)(\d(?:_?\d)*)$/.exec(v);
	if (!m) return null;
	const n = parseInt(m[2].replaceAll("_", ""), base);
	return m[1] === "-" ? -n : n;
}

// --- Fields (rptlist.py call_pack, call_clean, lat_pack, band_of, tone_index) ---

// A call sign as the 6 bytes' value (40^8 < 2^53: exact as a number): sorts as the call signs do
export function callValue(call) {
	const s = String(call ?? "").toUpperCase().slice(0, CALL_LEN).padEnd(CALL_LEN, " ");
	let v = 0;
	for (const ch of s) {
		const i = ALPHABET.indexOf(ch);
		v = v * 40 + (i > 0 ? i : 0);
	}
	return v;
}

export function callPack(call) {
	let v = callValue(call);
	const out = new Uint8Array(6);
	for (let k = 5; k >= 0; k--) {
		out[k] = v % 256;
		v = Math.floor(v / 256);
	}
	return out;
}

export function callUnpack(b) {
	let v = 0;
	for (const x of b) v = v * 256 + x;
	const out = [];
	for (let k = 0; k < CALL_LEN; k++) {
		out.push(ALPHABET[v % 40]);
		v = Math.floor(v / 40);
	}
	return out.reverse().join("").replace(/ +$/, "");
}

// The call sign as the file keeps it: upper case, the alphabet only, at most 8; a D-STAR module after a space moved to
// the 8th place ("Q1ABC B")
export function callClean(call) {
	const s = [...pyStrip(String(call ?? "").toUpperCase())].map((ch) => (ALPHABET.includes(ch) ? ch : " ")).join("");
	const parts = s.split(" ").filter(Boolean);
	if (parts.length === 2 && parts[1].length === 1 && parts[0].length < CALL_LEN) return parts[0].padEnd(CALL_LEN - 1, " ") + parts[1];
	return s.slice(0, CALL_LEN).replace(/ +$/, "");
}

const clamp = (v) => Math.max(-I24_MAX, Math.min(I24_MAX, v));
export const latPack = (lat) => clamp(pyRound(lat * LAT_SCALE));
export const lonPack = (lon) => clamp(pyRound(lon * LON_SCALE));
const bandOf = (latRaw) => Math.min(BANDS - 1, Math.max(0, Math.floor(latRaw / LAT_SCALE) + 90));

// [tone byte, flag bits] of a tone: kind tone | tsql | dcs, value Hz or a DCS code ("023", "D023N", "023I"); [0, 0] when
// none or not a standard one. A kind Python's tool doesn't know with a standard tone stops it; here it is no tone
function toneIndex(kind, value) {
	if (!kind || !value) return [0, 0];
	if (kind === "dcs") {
		let s = String(value).toUpperCase().replace(/^D+/, "");
		const inv = s.endsWith("I") || s.endsWith("R");
		s = s.replace(/[NIR]+$/, "");
		if (!/^[0-9]+$/.test(s) || !DCS.includes(Number(s))) return [0, 0];
		return [DCS.indexOf(Number(s)) + 1, (3 << TONE_SHIFT) | (inv ? F_DCS_INV : 0)];
	}
	const hz = pyFloat(String(value).toLowerCase().replaceAll("hz", ""));
	if (failed(hz)) return [0, 0];
	const i = CTCSS.findIndex((x) => Math.abs(x - hz) < 0.05);
	if (i < 0 || !TONE_KINDS.includes(kind)) return [0, 0];
	return [i + 1, TONE_KINDS.indexOf(kind) << TONE_SHIFT];
}

// --- Rows (rptlist.py rec_from_row, read_csv, merge) ---

// A report: counts by rptlist.py's reasons (the same keys, the same numbers as the tool's report), and log, each row left
// out, merged or changed as {file, line, code, params}
export function newReport() {
	return { counts: {}, log: [] };
}

const count = (report, why) => {
	report.counts[why] = (report.counts[why] ?? 0) + 1;
};
const logLine = (report, where, code, params = {}) => report.log.push({ file: where.file, line: where.line, code, params });

// A repeater from a CSV row ({column: text}), or null when it can't go in the file (counted and logged)
export function recFromRow(row, report, where = { file: "", line: 0 }) {
	const get = (k) => row[k] ?? null;	// a short row's missing columns are None, as csv.DictReader leaves them
	const bad = (why, code, params = {}) => {
		count(report, why);
		logLine(report, where, code, params);
		return null;
	};
	const r = { file: where.file, line: where.line };
	r.call = callClean(get("call") ?? "");
	if (!r.call && !pyStrip(get("name") || "")) return bad("no call sign or name", "no_call");
	const lat = pyFloat(get("lat") || "nan"), lon = pyFloat(get("lon") || "nan");
	if (failed(lat) || failed(lon) || !(lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) || (lat === 0 && lon === 0))
		return bad("no position", "no_position", { lat: get("lat") ?? "", lon: get("lon") ?? "" });
	r.lat = latPack(lat);
	r.lon = lonPack(lon);
	r.exact = ["1", "yes", "true", "exact"].includes(pyStrip(String(get("exact") ?? "None")).toLowerCase());
	const mhz = pyFloat(get("freq_mhz") ?? "");
	// (a frequency of inf, or a row too short to have one, stops the tool; here it is no frequency)
	if (!Number.isFinite(mhz)) return bad("no frequency", "no_frequency", { text: get("freq_mhz") ?? "" });
	const outHz = pyRound(mhz * 1e6);
	r.freq = pyRound(outHz / FREQ_UNIT);
	if (!(r.freq > 0 && r.freq <= 0xFFFFFF)) return bad("frequency out of range", "freq_range", { text: get("freq_mhz") });
	if (r.freq * FREQ_UNIT !== outHz) {
		count(report, "frequency rounded");
		logLine(report, where, "freq_rounded", { text: get("freq_mhz"), mhz: (r.freq * FREQ_UNIT) / 1e6 });
	}
	r.split = 0;
	const inp = get("input_mhz") || "";
	if (pyStrip(inp)) {
		const v = pyFloat(inp);
		const d = Number.isFinite(v) ? pyRound(v * 1e6) - outHz : 0;
		const s = pyRound(d / SPLIT_UNIT);
		if (!(s >= -0x7FFF && s <= 0x7FFF)) {
			r.split = SPLIT_NONE;
			count(report, "input not stored (too far)");
			logLine(report, where, "input_far", { text: inp });
		} else {
			r.split = s;
			if (s * SPLIT_UNIT !== d) {
				count(report, "input rounded");
				logLine(report, where, "input_rounded", { text: inp });
			}
		}
	}
	r.modes = 0;
	for (let m of (get("modes") || "").toLowerCase().replaceAll(",", "+").split("+")) {
		m = pyStrip(m);
		if (m) r.modes |= MODE_BIT[m] ?? MODE_BIT.other;
	}
	if (!r.modes) return bad("no mode", "no_mode", { text: get("modes") ?? "" });
	[r.tone, r.flags] = toneIndex(pyStrip(get("tone_mode") || "").toLowerCase(), pyStrip(get("tone") || ""));
	if (get("tone") && !r.tone) {
		count(report, "tone not standard");
		logLine(report, where, "tone", { kind: get("tone_mode") ?? "", text: get("tone") });
	}
	if (r.exact) r.flags |= F_EXACT;
	if (["0", "no", "false", "off"].includes(pyStrip(String(get("on_air") ?? "None")).toLowerCase())) r.flags |= F_OFF_AIR;
	let code = 0, ccKnown = false;
	for (const [col, lo, hi, shift] of [["dmr_cc", 0, 15, 0], ["m17_can", 0, 15, 0], ["p25_nac", 0, 0xFFF, 4]]) {
		const v = pyStrip(get(col) || "");
		if (!v) continue;
		const n = pyInt(v, col === "p25_nac" ? 16 : 10);
		if (n === null) continue;
		if (!(n >= lo && n <= hi) || (shift === 0 && ccKnown)) continue;
		code |= n << shift;
		ccKnown = ccKnown || shift === 0;
	}
	r.code = code;
	if (ccKnown) r.flags |= F_CC;
	const raw = get("name") || "";
	r.name = radioText(raw, NAME_MAX);
	const plain = pyStrip(raw).split(/\s+/).filter(Boolean).join(" ");
	if (plain && textOf(r.name) !== plain) logLine(report, where, "name", { text: raw, stored: textOf(r.name), limit: NAME_MAX });
	return r;
}

// The repeaters of a common CSV file's text (rptlist.py read_csv): lines starting with '#' skipped, the first line left
// the header, a blank line no row. Each kept row is logged as kept only in the counts (report.read)
export function readCsv(text, report = newReport(), file = "") {
	// the file's lines as Python reads them with newline="" (any of \r\n, \r, \n ends one, kept), '#' lines dropped
	const s = String(text).replace(/^﻿/, "");
	const lines = s.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? [];
	const keep = [], from = [];
	lines.forEach((ln, i) => {
		if (!ln.startsWith("#")) {
			keep.push(ln);
			from.push(i + 1);
		}
	});
	// line numbers in csvRows count the kept text's lines: back to the file's
	const lineOf = (n) => from[Math.min(n, from.length) - 1] ?? n;
	const rows = csvRows(keep.join(""));
	const out = [];
	let names = null;
	for (const row of rows) {
		if (names === null) {
			names = row;		// csv.DictReader's field names: the first row, even an empty one
			continue;
		}
		if (!row.length) continue;
		const d = {};
		names.forEach((k, i) => {
			if (i < row.length) d[k] = row[i];
			else if (!(k in d)) d[k] = null;
		});
		const r = recFromRow(d, report, { file, line: lineOf(row.line) });
		if (r) out.push(r);
	}
	if (names !== null && !COLUMNS.slice(0, 8).some((k) => names.includes(k))) logLine(report, { file, line: lineOf(1) }, "header", { first: names.slice(0, 4).join(",") });
	return out;
}

// One list from several (rptlist.py merge): the first row of a call sign (or, with none, name) and output frequency
// kept, the modes of the others joined to it and their missing fields taken. The repeaters given are not changed
export function merge(lists, report = newReport()) {
	const seen = new Map(), out = [];
	for (const recs of lists) {
		for (const r of recs) {
			const k = (r.call ? `c${r.call}` : `n${textOf(r.name)}`) + `\0${r.freq}`;
			if (!seen.has(k)) {
				const own = { ...r };
				seen.set(k, own);
				out.push(own);
				continue;
			}
			count(report, "duplicate merged");
			const first = seen.get(k);
			logLine(report, r, "merged", { call: r.call || textOf(r.name), first_file: first.file, first_line: first.line });
			first.modes |= r.modes;
			if (!first.name.length) first.name = r.name;
			if (!(first.flags & F_EXACT) && r.flags & F_EXACT) {
				first.lat = r.lat;
				first.lon = r.lon;
				first.flags |= F_EXACT;
			}
			if (!first.tone && r.tone) {
				first.tone = r.tone;
				first.flags |= r.flags & ((3 << TONE_SHIFT) | F_DCS_INV);
			}
			if (!first.code && !(first.flags & F_CC)) {
				first.code = r.code;
				first.flags |= r.flags & F_CC;
			}
			if (!first.split) first.split = r.split;
		}
	}
	return out;
}

// --- The filters (rptlist.py main build: --modes, --bands, --near and --km) ---

// A mode list ("dstar,dmr" or ["fm", "d-star"]) as bits; throws RptError for a mode the list doesn't have
export function parseModes(text) {
	let m = 0;
	for (let part of Array.isArray(text) ? text : String(text ?? "").split(",")) {
		part = pyStrip(String(part)).toLowerCase().replaceAll("-", "");
		if (!part) continue;
		if (!(part in MODE_BIT)) throw new RptError("rpt_mode", { mode: part });
		m |= MODE_BIT[part];
	}
	return m;
}

// MHz ranges ("144-148,420-450"; one number is a range of one): [[lo, hi]]. Throws RptError for one that isn't
export function parseBands(text) {
	const out = [];
	for (const part of String(text ?? "").split(",")) {
		if (!pyStrip(part)) continue;
		const at = part.indexOf("-");
		const a = at < 0 ? part : part.slice(0, at), b = at < 0 ? "" : part.slice(at + 1);
		const lo = pyFloat(a), hi = pyFloat(b || a);
		if (failed(lo) || failed(hi)) throw new RptError("rpt_bands", { text: pyStrip(part) });
		out.push([lo, hi]);
	}
	return out;
}

// "LAT,LON" as [lat, lon]; throws RptError for anything else
export function parsePoint(text) {
	const parts = String(text ?? "").split(",");
	const p = parts.map(pyFloat);
	if (p.length !== 2 || p.some(failed)) throw new RptError("rpt_point", { text: String(text ?? "") });
	return p;
}

const rad = (x) => x * (Math.PI / 180);

// [km, initial bearing in degrees] on a sphere (rptlist.py distance)
export function distance(lat1, lon1, lat2, lon2) {
	const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lon2 - lon1);
	const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
	const d = 2 * 6371.0 * Math.asin(Math.min(1.0, Math.sqrt(a)));
	const y = Math.sin(dl) * Math.cos(p2);
	const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
	return [d, ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360];
}

// The repeaters the filters keep, as build keeps them: modes bits (0 all), bands [[lo, hi]] MHz ([] all), near [lat,
// lon] with km (null all). A repeater kept for some of its modes keeps only those. New objects: recs are not changed
export function applyFilters(recs, { modes = 0, bands = [], near = null, km = 300 } = {}) {
	const kept = [];
	for (const r0 of recs) {
		const r = { ...r0 };
		if (modes) {
			r.modes &= modes;
			if (!r.modes) continue;
		}
		if (bands.length && !bands.some(([lo, hi]) => lo <= (r.freq * FREQ_UNIT) / 1e6 && (r.freq * FREQ_UNIT) / 1e6 <= hi)) continue;
		if (near && distance(near[0], near[1], r.lat / LAT_SCALE, r.lon / LON_SCALE)[0] > km) continue;
		kept.push(r);
	}
	return kept;
}

// --- The file (rptlist.py encode) ---

const le16 = (v) => [v & 0xFF, (v >> 8) & 0xFF];
const le24 = (v) => [v & 0xFF, (v >> 8) & 0xFF, (v >> 16) & 0xFF];
const le32 = (v) => [v & 0xFF, (v >>> 8) & 0xFF, (v >>> 16) & 0xFF, (v >>> 24) & 0xFF];
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// The file's bytes: records by latitude band, then longitude; a call sign index; each name stored once. built: seconds
// since 1970. Throws RptError past 65,535 repeaters or names (the size is checked by fileFor, as net_write.py does)
export function encode(recs, source = "", built = Math.floor(Date.now() / 1000)) {
	if (recs.length > REC_MAX) throw new RptError("rpt_too_many", { n: recs.length, max: REC_MAX });
	recs = [...recs].sort((a, b) => cmp(bandOf(a.lat), bandOf(b.lat)) || cmp(a.lon, b.lon) || cmp(a.lat, b.lat) || cmp(a.call, b.call) || cmp(a.freq, b.freq));
	const names = new Map(), pool = [], nameOff = [];
	for (const r of recs) {
		const k = textOf(r.name);
		if (!names.has(k)) {
			names.set(k, nameOff.length);
			nameOff.push(pool.length);
			pool.push(r.name.length, ...r.name);
		}
	}
	if (nameOff.length > NAMES_MAX) throw new RptError("rpt_too_many_names", { n: nameOff.length, max: NAMES_MAX });
	const band = new Array(BANDS + 1).fill(0);
	for (const r of recs) band[bandOf(r.lat) + 1]++;
	for (let b = 0; b < BANDS; b++) band[b + 1] += band[b];
	const data = [];
	const align = () => {
		while (data.length % 4) data.push(0);
	};
	for (const v of band) data.push(...le16(v));
	align();
	const offRecs = HEAD + data.length;
	for (const r of recs) {
		data.push(...le24(r.lat), ...le24(r.lon), ...le24(r.freq), ...le16(r.split), ...callPack(r.call), r.modes, r.tone,
			...le16(r.code), r.flags, ...le16(names.get(textOf(r.name))));
	}
	align();
	const offCalls = HEAD + data.length;
	const values = recs.map((r) => callValue(r.call));
	const calls = recs.map((_, i) => i).sort((a, b) => cmp(values[a], values[b]) || cmp(recs[a].freq, recs[b].freq));
	for (const i of calls) data.push(...le16(i));
	align();
	const offNames = HEAD + data.length;
	for (const o of nameOff) data.push(...le24(o));
	align();
	const offPool = HEAD + data.length;
	for (const x of pool) data.push(x);
	align();
	const body = Uint8Array.from(data);
	const size = HEAD + body.length;
	const src = [...String(source)].map((c) => (c.codePointAt(0) < 0x80 ? c.charCodeAt(0) : 0x3F)).slice(0, SOURCE_LEN);
	while (src.length < SOURCE_LEN) src.push(0);
	const head = [0x52, 0x4C, 0x73, 0x74, VERSION, HEAD, 0, 0, ...le32(recs.length), ...le32(built >>> 0), ...le32(HEAD),
		...le32(offRecs), ...le32(offCalls), ...le32(offNames), ...le32(offPool), ...le16(nameOff.length), 0, 0,
		...le32(size), ...le32(crc32(body)), ...src];
	const out = new Uint8Array(size);
	out.set(head);
	out.set(body, HEAD);
	return out;
}

// --- Reading a file (rptlist.py ListFile, net_write.py rpt_check and show) ---

const u16 = (d, p) => d[p] | (d[p + 1] << 8);
const u32 = (d, p) => (d[p] | (d[p + 1] << 8) | (d[p + 2] << 16) | (d[p + 3] << 24)) >>> 0;

// What a file's header says, or null when data doesn't start one (no RLst): {count, built, names, size, source, ok}.
// ok: the version and header size are this editor's and the size fits the area (its CRC is checkFile's)
export function readHeader(data) {
	if (!data || data.length < HEAD || data[0] !== 0x52 || data[1] !== 0x4C || data[2] !== 0x73 || data[3] !== 0x74) return null;
	const size = u32(data, 40);
	const source = textOf(data.subarray(48, 64)).split("\0")[0].replace(/[^\x20-\x7E]/g, "?");
	return { count: u32(data, 8), built: u32(data, 12), names: u16(data, 36), size, source,
		ok: data[4] === VERSION && data[5] === HEAD && size >= HEAD && size <= RPT_SIZE };
}

// data, when it is a whole file the radio reads: its header, its size and its CRC as rpt_list.c checks them; throws
// RptError otherwise (net_write.py rpt_check)
export function checkFile(data) {
	const h = readHeader(data);
	if (!h || data[4] !== VERSION || data[5] !== HEAD) throw new RptError("rpt_not_list");
	if (h.size !== data.length || crc32(data.subarray(HEAD)) !== u32(data, 44)) throw new RptError("rpt_damaged");
	if (h.size > RPT_SIZE) throw new RptError("rpt_too_big", { bytes: h.size, max: RPT_SIZE });
	return data;
}

// A file's repeaters as plain values (rptlist.py ListFile.rec), for the tests and the preview
export function decodeFile(data) {
	checkFile(data);
	const offRecs = u32(data, 20), offNames = u32(data, 28), offPool = u32(data, 32);
	const i24 = (p) => (((data[p] | (data[p + 1] << 8) | (data[p + 2] << 16)) << 8) >> 8);
	const out = [];
	for (let i = 0, n = u32(data, 8); i < n; i++) {
		const p = offRecs + REC * i;
		const ni = u16(data, p + 22), o = offPool + (data[offNames + 3 * ni] | (data[offNames + 3 * ni + 1] << 8) | (data[offNames + 3 * ni + 2] << 16));
		const split = (u16(data, p + 9) << 16) >> 16, flags = data[p + 21];
		out.push({ call: callUnpack(data.subarray(p + 11, p + 17)), freq: i24(p + 6) & 0xFFFFFF, split, lat: i24(p), lon: i24(p + 3),
			modes: data[p + 17], tone: data[p + 18], code: u16(data, p + 19), flags, name: textOf(data.subarray(o + 1, o + 1 + data[o])) });
	}
	return out;
}

// The file for the radio from merged repeaters, the filters and a label: {file, kept, left} (left: repeaters the
// filters left out). Throws RptError when it doesn't fit the area or the counts
export function fileFor(recs, filters = {}, source = "", built = Math.floor(Date.now() / 1000)) {
	const kept = applyFilters(recs, filters);
	const file = encode(kept, source, built);
	if (file.length > RPT_SIZE) throw new RptError("rpt_too_big", { bytes: file.length, max: RPT_SIZE, n: kept.length });
	return { file, kept: kept.length, left: recs.length - kept.length };
}

// The modes a file's repeaters have: {mode: count} (net_write.py and rptlist.py show)
export function modeCounts(recs) {
	const out = {};
	for (const r of recs) for (const m of MODES) if (r.modes & MODE_BIT[m]) out[m] = (out[m] ?? 0) + 1;
	return out;
}
