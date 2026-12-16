// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// Reflector lists, one per mode, as DM32-nxdn-p25's tools/reflectors.py writes them: a reflector (or module), a name and
// the server's description a line. The lists the radio can use become a network's directory (docs/spec/dmr-networks.md
// 4) read as tools/net_write.py reads them with columns = { line = 2 } (the description is the entry's second line):
//
//   dstar  REF001C<TAB>name<TAB>description     kind 2, reflectors with modules (9.3), for D-STAR channels
//   xlx    64002;B name;description             an XLX reflector's modules through a hotspot's XLX network: a dialed
//                                               DMR network, as net_write.py --from-dmrgateway defines it (6)
//   p25    number;name;description              kind 1, for conventional P25 channels (8)
//   nxdn   number;name;description              kind 1, for conventional NXDN channels (8)
//
// M17 (M17-950 B;name;description) and YSF (nnnnn;name;description, nnnnn:DG;letter name;description) are read and
// shown only: the radio has no directory for either mode yet, so nothing of theirs is written.
// A description begins with the reflector's country, as an ISO code ("US · ..."): a list can be cut to some countries
// before it is read, so a big one fits the radio's room. The lines left out are blanked, not removed, so the import log's
// line numbers are still the file's.

import { readList, newReport, moduleNumber, pyStrip, listSep, radioText, textOf, KINDS, NAME_MAX as DIR_NAME_MAX } from "./netdir.js";
import { newNetwork, MODES, NAME_MAX } from "./networks.js";
import { bundledText } from "./bundled.js";

// type: what the list's definition is (kind, modes), whether the radio can use it (writable), its default name and tag
export const LIST_TYPES = {
	dstar: { kind: KINDS.modules, modes: MODES.dstar, modules: true, writable: true, name: "D-STAR reflector", tag: "DSTAR" },
	xlx: { kind: KINDS.reflectors, modes: MODES.dmr, writable: true },
	p25: { kind: KINDS.reflectors, modes: MODES.p25, writable: true, name: "P25 reflectors", tag: "P25REF" },
	nxdn: { kind: KINDS.reflectors, modes: MODES.nxdn, writable: true, name: "NXDN reflectors", tag: "NXDNREF" },
	m17: { writable: false },
	ysf: { writable: false },
};
export const TYPE_NAMES = { dstar: "D-STAR", xlx: "DMR XLX", p25: "P25", nxdn: "NXDN", m17: "M17", ysf: "YSF" };
export const XLX_BASE = 64000;		// DMRGateway's usual Base: a private call to Base + n picks module n
export const XLX_TG = 6;			// and its usual TG, PTT's talkgroup (net_write.py xlx_from_dmrgateway's defaults)
export const P25_NXDN_DISCONNECT = 9999;	// the usual unlink and echo numbers of a P25 or NXDN gateway (spec 8)
export const P25_NXDN_ECHO = 10;

const DIGITS = /^[0-9]+$/;
const M17_DEST = /^(M17-[A-Z0-9]{3}|URF[A-Z0-9]{3}) ([A-Z])$/;
const YSF_ENTRY = /^([0-9]{5})(?::([0-9]{1,2}))?$/;
const COUNTRY = /^([A-Z]{2})(?: ·|$)/;

// The file's lines as netdir.js reads them (universal newlines, the byte order mark dropped)
function lines(text) {
	const out = String(text).replace(/^﻿/, "").split(/\r\n|\r|\n/);
	if (out.length && out[out.length - 1] === "") out.pop();
	return out;
}

// A line's columns, by its own separator, each without the spaces around it; null for a blank or comment line
function columns(raw) {
	const row = pyStrip(raw);
	if (!row || row.startsWith("#")) return null;
	return row.split(listSep(row)).map((c) => pyStrip(c));
}

// The comment lines at the top of a file, without the "#"
export function headerLines(text) {
	const out = [];
	for (const raw of lines(text)) {
		const row = pyStrip(raw);
		if (!row) continue;
		if (!row.startsWith("#")) break;
		out.push(pyStrip(row.slice(1)));
	}
	return out;
}

// The header's attribution lines (DVRef's data is CC BY 4.0: its credit goes wherever the list is shown)
export function attribution(text) {
	return headerLines(text).filter((l) => /DVRef|CC[- ]BY/i.test(l));
}

// The day the list was gathered ("gathered 2026-12-15"), or ""
export function gathered(text) {
	return headerLines(text).join(" ").match(/gathered (\d{4}-\d{2}-\d{2})/)?.[1] ?? "";
}

// What a list file is: {type, xlx (the reflector's three characters), base} or null when it is none of the lists above.
// By its entries' form first (a D-STAR or M17 module, a YSF DG-ID), then its header's first line, then its name
export function detectList(fileName, text) {
	const data = [];
	for (const raw of lines(text)) {
		const cols = columns(raw);
		if (cols) data.push(cols);
		if (data.length >= 200) break;
	}
	const firsts = data.map((c) => c[0].toUpperCase());
	const head = headerLines(text)[0] ?? "";
	const name = String(fileName || "").toLowerCase();
	const xlxNum = head.match(/\bXLX([0-9A-Z]{3}) modules\b/i)?.[1] ?? name.match(/xlx([0-9a-z]{3})/)?.[1];
	const base = Number(head.match(/\bBase (\d+)/)?.[1] ?? XLX_BASE);
	const xlx = (n) => ({ type: "xlx", xlx: n.toUpperCase(), base });
	if (firsts.some((f) => moduleNumber(f) !== null)) return { type: "dstar" };
	if (firsts.some((f) => M17_DEST.test(f))) return { type: "m17" };
	if (firsts.some((f) => /^[0-9]{5}:[0-9]{1,2}$/.test(f))) return { type: "ysf" };
	if (/\bXLX[0-9A-Z]{3} modules\b/i.test(head) && xlxNum) return xlx(xlxNum);
	for (const [type, word] of [["ysf", /\bYSF\b/i], ["p25", /\bP25\b/i], ["nxdn", /\bNXDN\b/i], ["m17", /\bM17\b/i], ["dstar", /\bD-?STAR\b/i]])
		if (word.test(head)) return { type };
	if (xlxNum && firsts.length && firsts.every((f) => DIGITS.test(f) && Number(f) > base && Number(f) <= base + 26)) return xlx(xlxNum);
	for (const type of ["ysf", "p25", "nxdn", "m17", "dstar"]) if (name.includes(type)) return { type };
	return null;
}

// The country of a data line: the ISO code its description (third column) begins with, "" for none; null for a line
// that is no entry (a comment, a heading)
function lineCountry(raw, modules) {
	const cols = columns(raw);
	if (!cols) return null;
	const entry = modules ? moduleNumber(cols[0]) !== null : DIGITS.test(cols[0]);
	if (!entry) return null;
	return (cols[2] ?? "").match(COUNTRY)?.[1] ?? "";
}

// {code: entries} of a list's lines, "" for those without a country
export function countries(text, type) {
	const out = {};
	const modules = !!LIST_TYPES[type]?.modules;
	for (const raw of lines(text)) {
		const c = lineCountry(raw, modules);
		if (c !== null) out[c] = (out[c] ?? 0) + 1;
	}
	return out;
}

// The list with only the entries of the countries in keep (a Set of codes, "" for none): the others' lines blanked
export function onlyCountries(text, type, keep) {
	const modules = !!LIST_TYPES[type]?.modules;
	return lines(text).map((raw) => {
		const c = lineCountry(raw, modules);
		return c === null || keep.has(c) ? raw : "";
	}).join("\n") + "\n";
}

// {records, report, strings} of a list the radio can use, as net_write.py reads it: with line (the default) the third
// column is the second line (columns = { line = 2 }); keep: the countries to keep (null: all)
export function readReflectors(text, type, { line = true, keep = null } = {}) {
	const info = LIST_TYPES[type];
	if (!info?.writable) throw new Error(`${type}: no directory on the radio`);
	const report = newReport();
	const src = keep ? onlyCountries(text, type, keep) : text;
	const records = readList(src, { modules: !!info.modules, lineCol: line ? 2 : null, report });
	return { records, report, strings: line ? 2 : 1 };
}

// The entries of an M17 or YSF list, for showing: [{key, name, line, at (the file's line)}], and the lines that are no
// entry. M17: the destination (M17-950 B); YSF: the reflector, and the DG-ID a module of it is reached by (12345:10)
export function readForeign(text, type) {
	const rows = [], unread = [];
	let n = 0;
	for (const raw of lines(text)) {
		n++;
		const cols = columns(raw);
		if (!cols) continue;
		const key = cols[0].toUpperCase();
		const ok = type === "m17" ? M17_DEST.test(key) : type === "ysf" ? YSF_ENTRY.test(key) : false;
		if (!ok) {
			unread.push(n);
			continue;
		}
		rows.push({ key, name: textOf(radioText(cols[1] ?? "", DIR_NAME_MAX)), line: textOf(radioText(cols[2] ?? "", 40)), at: n });
	}
	return { rows, unread };
}

// Whether a module's name says it is the reflector's echo: "Echo Test", "EchoTest", "Parrot"; not "EchoLink 73010" (a live
// EchoLink conference) nor a name that says no (net_write.py xlx_from_dmrgateway)
export function isEcho(name) {
	return /(?<![a-z])(echo(?!\s*-?\s*link)|parrot)/iu.test(name) && !/(?<![\p{L}\p{N}_])(no|not|nao|não|non|sin|sans|kein|ohne)(?![\p{L}\p{N}_])/iu.test(name);
}

// The network definition a list loads into (networks.js fields), named name (the type's default when not given).
// XLX: net_write.py --from-dmrgateway's [XLX Network] definition with the usual Base and TG: dialed, a private call to
// Base + n links module n, one to Base unlinks, status a private call to 65000 (Base 64000 only), echo the first module
// named so, PTT on TG with the timeslot locked
export function listNetwork(found, records, name = null) {
	const info = LIST_TYPES[found.type];
	if (!info?.writable) return null;
	if (found.type === "xlx") {
		const base = found.base ?? XLX_BASE;
		const echo = records.find(([num, nb]) => num > base && num <= base + 26 && isEcho(textOf(nb).replace(/^[A-Z](?: |$)/, "")));
		return newNetwork({ name: (name ?? `XLX${found.xlx} hotspot`).slice(0, NAME_MAX), tag: `XLX${found.xlx}`, kind: info.kind, modes: info.modes,
			dialed: true, connectPrivate: true, gateway: XLX_TG, slotLocked: true, disconnect: base, disconnectPrivate: true,
			status: base === XLX_BASE ? 65000 : 0, statusPrivate: base === XLX_BASE, echo: echo ? echo[0] : 0, echoPrivate: !!echo });
	}
	const commands = found.type === "p25" || found.type === "nxdn" ? { disconnect: P25_NXDN_DISCONNECT, echo: P25_NXDN_ECHO } : {};
	return newNetwork({ name: (name ?? info.name).slice(0, NAME_MAX), tag: info.tag, kind: info.kind, modes: info.modes, ...commands });
}

// --- The lists that come with the editor (DM32-nxdn-p25 docs/data/reflectors, packaged into ./lists/reflectors/ by
// tools/package_cps.py with an index.json: {gathered, lists: [{type, file, entries}], xlx: [{xlx, file, entries}]}).
// D-STAR, DMR XLX, P25 and NXDN only: M17 and YSF wait for the firmware. Fetched as the talkgroup lists are
// (bundled.js), from their folder ---

const BUNDLE = "reflectors/";

// The index, or null when the editor was packaged without the lists
export async function bundleIndex(fetchImpl = (u) => fetch(u)) {
	try {
		return JSON.parse(await bundledText({ file: `${BUNDLE}index.json` }, fetchImpl));
	} catch {
		return null;
	}
}

export const bundleText = (file, fetchImpl = (u) => fetch(u)) => bundledText({ file: BUNDLE + file }, fetchImpl);
