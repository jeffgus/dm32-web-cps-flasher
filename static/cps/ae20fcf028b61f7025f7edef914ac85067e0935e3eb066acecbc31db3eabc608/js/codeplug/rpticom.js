// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Icom's repeater list (the CSV in the "Repeater List, GPS Data" download for an Icom D-STAR radio) as rows of the common
// form rptlist.js reads (DM32-nxdn-p25 tools/repeaters/icom.py, rule for rule: columns found by name, the same rows
// left out, the same fields). The file is the user's own download: the editor never fetches it.
//
//   Group No, Group Name, Name, Sub Name, Repeater Call Sign, Gateway Call Sign, Frequency, Dup, Offset, Mode, TONE,
//   Repeater Tone, RPT1USE, Position, Latitude, Longitude, UTC Offset

import { unzip } from "../flasher/zip.js?v=c16ffd9bbf";
import { csvRows, pyStrip } from "./netdir.js";
import { callClean, pyFloat, recFromRow, readCsv, COLUMNS } from "./rptlist.js";

// A header's name compared without case, spaces or signs (icom.py norm)
export const norm = (h) => [...String(h ?? "").toLowerCase()].filter((c) => /[\p{L}\p{N}]/u.test(c)).join("");

const ALIASES = {
	group_no: ["groupno", "group"],
	group: ["groupname"],
	name: ["name"],
	sub: ["subname"],
	call: ["repeatercallsign", "callsign", "rpt1", "repeatercall"],
	gw: ["gatewaycallsign", "gwcallsign"],
	freq: ["frequency", "freq"],
	dup: ["dup", "duplex"],
	offset: ["offset", "offsetfreq"],
	mode: ["mode"],
	tone_mode: ["tone"],
	tone: ["repeatertone", "rtone"],
	position: ["position"],
	lat: ["latitude", "lat"],
	lon: ["longitude", "lon", "long"],
};

// {our name: column number} of a header row; null when it isn't Icom's repeater list (no frequency, latitude and
// longitude columns)
export function columns(header) {
	const have = new Map();
	(header ?? []).forEach((h, i) => have.set(norm(h), i));	// a later column of the same name wins, as in a dict
	const out = {};
	for (const [key, names] of Object.entries(ALIASES)) {
		const n = names.find((x) => have.has(x));
		if (n !== undefined) out[key] = have.get(n);
	}
	return ["freq", "lat", "lon"].every((k) => k in out) ? out : null;
}

// A file's bytes as text (icom.py decode): UTF-8 (a byte order mark dropped), else Windows-1252, else Shift JIS, else
// Latin-1. Windows-1252 as Python has it: five bytes it leaves undefined make it fail
const CP1252_HOLES = new Set([0x81, 0x8D, 0x8F, 0x90, 0x9D]);
export function decodeText(bytes) {
	const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	try {
		return new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(b);
	} catch {
		// not UTF-8
	}
	if (!b.some((x) => CP1252_HOLES.has(x))) return new TextDecoder("windows-1252").decode(b);
	try {
		return new TextDecoder("shift_jis", { fatal: true }).decode(b);
	} catch {
		return String.fromCharCode(...b);
	}
}

// Whether a CSV text is Icom's repeater list (its header has the columns)
export const isIcom = (text) => columns(csvRows(text)[0]) !== null;

// [{name, text}] of a file's CSV tables: a zip's CSV files, or the file itself
export async function tablesOf(name, bytes) {
	const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
	if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4B && b[2] === 3 && b[3] === 4) {
		const out = [];
		for (const [n, data] of await unzip(b)) if (n.toLowerCase().endsWith(".csv")) out.push({ name: `${name}/${n}`, text: decodeText(data) });
		return out;
	}
	return [{ name, text: decodeText(b) }];
}

// A frequency as the common CSV has it (rptlist.py mhz): MHz, up to 6 decimals, no trailing zeros
export function mhz(v) {
	if (Number.isNaN(v)) return "nan";
	if (!Number.isFinite(v)) return v > 0 ? "inf" : "-inf";
	return v.toFixed(6).replace(/0+$/, "").replace(/\.$/, "");
}

// The groups of a list (Group No, Group Name, how many rows), in the list's order
export function groupsOf(text) {
	const rows = csvRows(text);
	const col = columns(rows[0]);
	if (!col) return [];
	const out = new Map();
	for (const row of rows.slice(1)) {
		if (!row.some((c) => pyStrip(c))) continue;
		const get = (k) => (col[k] !== undefined && col[k] < row.length ? pyStrip(row[col[k]]) : "");
		const g = get("group");
		if (!out.has(g)) out.set(g, { no: get("group_no"), name: g, rows: 0 });
		out.get(g).rows++;
	}
	return [...out.values()];
}

// Common rows ({column: text, line}) of one list's text (icom.py parse); null when the text is not Icom's list.
// groups: keep the groups whose name holds one of these (case ignored); match: instead, a test of the group's name.
// simplex: keep simplex rows. report (rptlist.js newReport) gains icom.py's counts under icom, and a log line a row
// left out
export function parseIcom(text, { groups = [], match = null, simplex = false, report = null, file = "" } = {}) {
	const rows = csvRows(text);
	if (!rows.length) return null;
	const col = columns(rows[0]);
	if (!col) return null;
	const counts = report ? (report.icom ??= {}) : {};
	const left = (row, why, code, params = {}) => {
		counts[why] = (counts[why] ?? 0) + 1;
		report?.log.push({ file, line: row.line, code, params });
	};
	const keep = match ?? (groups.length ? (g) => groups.some((x) => g.toLowerCase().includes(String(x).toLowerCase())) : null);
	const out = [];
	for (const row of rows.slice(1)) {
		if (!row.some((c) => pyStrip(c))) continue;
		const get = (k) => (col[k] !== undefined && col[k] < row.length ? pyStrip(row[col[k]]) : "");
		const group = get("group");
		if (keep && !keep(group)) continue;
		const f = pyFloat(get("freq"));
		if (f === null) {
			left(row, "no frequency", "icom_no_frequency", { text: get("freq") });
			continue;
		}
		const call = get("call");
		const dup = get("dup").toUpperCase();
		const off = pyFloat(get("offset") || "0") ?? 0;
		let inp;
		if (dup === "DUP-" || dup === "-") inp = f - off;
		else if (dup === "DUP+" || dup === "+") inp = f + off;
		else {
			inp = f;
			if (!simplex && !call) {
				left(row, "simplex left out", "icom_simplex", { name: get("name") });
				continue;
			}
		}
		const pos = get("position").toLowerCase();
		const lat = get("lat"), lon = get("lon");
		if (pos === "none" || !lat || !lon) {
			left(row, "no position", "icom_no_position", { call: call || get("name") });
			continue;
		}
		const mode = get("mode").toUpperCase();
		const modes = ["DV", "D-STAR", "DSTAR"].includes(mode) || (!mode && call) ? "dstar" : ["FM", "FM-N", "NFM"].includes(mode) ? "fm" : "other";
		const tm = { TONE: "tone", TSQL: "tsql", DTCS: "dcs" }[get("tone_mode").toUpperCase()] ?? "";
		let name = get("name");
		let sub = get("sub");
		// Sub Name is sometimes the frequency again; otherwise it says where (a state, a country)
		if (pyFloat(sub) !== null) sub = "";
		if (sub && !name.toLowerCase().includes(sub.toLowerCase())) name = name ? `${name}, ${sub}` : sub;
		const r = Object.fromEntries(COLUMNS.map((k) => [k, ""]));
		Object.assign(r, {
			call: callClean(call),
			name,
			lat,
			lon,
			exact: pos === "exact" ? "1" : "0",
			freq_mhz: mhz(f),
			input_mhz: mhz(inp),
			modes,
			tone_mode: modes === "fm" ? tm : "",
			tone: tm && modes === "fm" ? get("tone").toLowerCase().replaceAll("hz", "") : "",
			source: "icom:" + get("group_no"),
		});
		Object.defineProperty(r, "line", { value: row.line });
		out.push(r);
	}
	return out;
}

// The repeaters of one table ({name, text}): Icom's list when its header says so (the options: parseIcom's), else the
// common CSV. {kind: "icom" | "common", recs}
export function readTable({ name, text }, { groups = [], match = null, simplex = false } = {}, report) {
	if (isIcom(text)) {
		const rows = parseIcom(text, { groups, match, simplex, report, file: name });
		const recs = [];
		for (const row of rows) {
			const r = recFromRow(row, report, { file: name, line: row.line });
			if (r) recs.push(r);
		}
		return { kind: "icom", recs };
	}
	return { kind: "common", recs: readCsv(text, report, name) };
}
