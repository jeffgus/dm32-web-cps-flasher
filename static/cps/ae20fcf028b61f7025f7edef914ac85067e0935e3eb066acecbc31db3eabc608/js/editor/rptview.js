// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The codeplug editor's repeater list (DM32-nxdn-p25 docs/spec/repeater-list.md): on the ID databases tab, the list the
// radio's nearby repeaters and call sign search read, made from CSV files the user picks (Icom's repeater list, or the
// common form), as tools/repeaters/rptlist.py build and icom.py make it (rptlist.js, rpticom.js). The file lives in the
// model's rpt and goes to the radio with Write to Radio, into its own 128 KB; a codeplug file doesn't carry it. Nothing
// is fetched: lists come only from the user's own files.

import { num as fmtNum, date as fmtDate } from "../flasher/dom.js?v=c16ffd9bbf";
import { MODES, MODE_NAMES, RPT_SIZE, SOURCE_LEN, RptError, newReport, merge, fileFor, readHeader, decodeFile, modeCounts,
	parseModes, parseBands, parsePoint } from "../codeplug/rptlist.js";
import { tablesOf, isIcom, groupsOf, readTable } from "../codeplug/rpticom.js";
import { csvRows } from "../codeplug/netdir.js";

const LOG_SHOWN = 2000;
const kb = (n) => fmtNum(Math.ceil(n / 1024));

// pick one or more files: then([{name, bytes}])
function pickFiles(accept, then) {
	const input = document.createElement("input");
	input.type = "file";
	input.accept = accept;
	input.multiple = true;
	input.addEventListener("change", async () => {
		const files = [...(input.files ?? [])];
		if (files.length) then(await Promise.all(files.map(async (f) => ({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))));
	});
	input.click();
}

// A file's summary line: "1,234 repeaters (FM 900, DMR 300, …), 52 KB of 128 KB, label, made 1 Dec 2026"
export function fileLine(t, file) {
	const head = readHeader(file);
	if (!head) return "";
	let modes = "";
	try {
		const c = modeCounts(decodeFile(file));
		modes = MODES.filter((m) => c[m]).map((m) => `${m === "other" ? t("editor.rpt.mode_other") : MODE_NAMES[m]} ${fmtNum(c[m])}`).join(", ");
	} catch {
		// a damaged file: its header's numbers only
	}
	return t("editor.rpt.file_line", { n: fmtNum(head.count), modes: modes ? ` (${modes})` : "", used: kb(head.size), max: kb(RPT_SIZE),
		source: head.source || "–", date: fmtDate(new Date(head.built * 1000), { dateStyle: "medium" }) });
}

const sameBytes = (a, b) => !!a && !!b && a.length === b.length && a.every((x, i) => x === b[i]);

// One log entry in words
export function logText(t, { code, params: p }) {
	return t(`editor.rpt.log.${code}`, p);
}

function logView(api, report) {
	const { t, h, button } = api;
	if (!report.log.length) return null;
	const lines = report.log.map((e) => t("editor.rpt.log.at", { file: e.file, line: e.line, text: logText(t, e) }));
	const copy = button(t("editor.dirs.log.copy"), async () => {
		try {
			await navigator.clipboard.writeText(lines.join("\n") + "\n");
			copy.textContent = t("editor.dirs.log.copied");
		} catch {
			copy.textContent = t("editor.dirs.log.copy_failed");
		}
	}, { quiet: true });
	const more = lines.length - LOG_SHOWN;
	return h("details", { class: "ed-log" },
		h("summary", {}, t("editor.dirs.log.title", { n: fmtNum(lines.length) })),
		h("ol", { class: "ed-log-lines small" }, ...lines.slice(0, LOG_SHOWN).map((r) => h("li", {}, r))),
		more > 0 ? h("p", { class: "small muted" }, t("editor.rpt.log_more", { n: fmtNum(more) })) : null,
		copy);
}

// The counts of a report as warnings: the tool's reasons and Icom's, each with its number
function warnings(t, report) {
	const one = (prefix, counts) => Object.entries(counts ?? {}).sort(([a], [b]) => (a < b ? -1 : 1))
		.map(([why, n]) => t(`editor.rpt.${prefix}.${why.replace(/[^a-z]+/g, "_").replace(/_$/, "")}`, { n: fmtNum(n) }));
	return [...one("icom_count", report.icom), ...one("count", report.counts)];
}

const errText = (t, e) => t(`editor.rpt.err.${e.code}`, { ...e.params, bytes: e.params.bytes && kb(e.params.bytes),
	n: e.params.n && fmtNum(e.params.n), max: e.code === "rpt_too_big" ? kb(e.params.max) : e.params.max && fmtNum(e.params.max) });

// --- The import dialog ---

// The files picked: their tables, Icom's and the common form's; a zip's other CSV files left out
async function tablesFrom(files) {
	const out = [], skipped = [];
	for (const f of files) {
		let tables;
		try {
			tables = await tablesOf(f.name, f.bytes);
		} catch {
			skipped.push(f.name);
			continue;
		}
		const zip = tables.length !== 1 || tables[0].name !== f.name;
		for (const tb of tables) {
			const icom = isIcom(tb.text);
			// in a zip, only the repeater list: Icom's, or one with the common form's header
			if (zip && !icom && !(csvRows(tb.text.replace(/^(#[^\n]*\n)+/, ""))[0] ?? []).includes("freq_mhz")) continue;
			out.push({ ...tb, icom });
		}
		if (zip && !tables.some((tb) => out.some((x) => x.name === tb.name))) skipped.push(f.name);
	}
	return { tables: out, skipped };
}

export function importDialog(api) {
	const { t, h, dialog, say, change, model: m } = api;
	pickFiles(".csv,.zip,.txt", async (files) => {
		const { tables, skipped } = await tablesFrom(files);
		if (!tables.length) return say(t("editor.rpt.no_tables", { files: files.map((f) => f.name).join(", ") }), "bad");
		// the groups of Icom's lists, by name: none ticked keeps every group
		const groups = new Map();
		for (const tb of tables.filter((x) => x.icom)) for (const g of groupsOf(tb.text)) groups.set(g.name, (groups.get(g.name) ?? 0) + g.rows);
		const o = { groups: new Set(), simplex: false, near: "", km: "300", modes: new Set(), bands: "", source: "" };
		let result = null;
		const live = h("div", { "aria-live": "polite" });
		const compute = () => {
			const report = newReport();
			const opts = { match: o.groups.size ? (g) => o.groups.has(g) : null, simplex: o.simplex };
			const merged = merge(tables.map((tb) => readTable(tb, opts, report).recs), report);
			const errors = [];
			const filters = {};
			const field = (fn) => {
				try {
					return fn();
				} catch (e) {
					if (!(e instanceof RptError)) throw e;
					errors.push(errText(t, e));
					return undefined;
				}
			};
			filters.modes = field(() => parseModes([...o.modes]));
			filters.bands = field(() => parseBands(o.bands));
			filters.near = o.near.trim() ? field(() => parsePoint(o.near)) : null;
			filters.km = Number(o.km);
			if (filters.near && !(filters.km > 0)) errors.push(t("editor.rpt.err.rpt_km"));
			result = null;
			let problem = null;
			if (!errors.length) {
				try {
					result = fileFor(merged, filters, o.source);
				} catch (e) {
					if (!(e instanceof RptError)) throw e;
					problem = errText(t, e);
				}
			}
			const counts = h("p", {}, t("editor.rpt.read_summary", { n: fmtNum(merged.length), files: fmtNum(tables.length) }),
				result ? ` ${t("editor.rpt.kept_summary", { kept: fmtNum(result.kept), left: fmtNum(result.left), used: kb(result.file.length), max: kb(RPT_SIZE) })}` : "");
			live.replaceChildren(...[counts,
				...errors.map((e) => h("p", { class: "notice bad small" }, e)),
				problem ? h("p", { class: "notice bad small" }, problem) : null,
				result && !result.kept ? h("p", { class: "notice warn small" }, t("editor.rpt.none_kept")) : null,
				...warnings(t, report).map((w) => h("p", { class: "notice warn small" }, w)),
				logView(api, report)].filter(Boolean));
		};
		let timer = null;
		const soon = () => {
			clearTimeout(timer);
			timer = setTimeout(compute, 150);
		};
		const field = (label, input, help) => h("label", { class: "rid-field" }, h("span", {}, label), input, help ? h("span", { class: "small muted" }, help) : null);
		const text = (k, attrs = {}) => h("input", { type: "text", value: o[k], ...attrs, oninput: (e) => {
			o[k] = e.target.value;
			soon();
		} });
		const box = (label, on, set) => h("label", { class: "small" }, h("input", { type: "checkbox", ...(on ? { checked: true } : {}), onchange: (e) => {
			set(e.target.checked);
			soon();
		} }), ` ${label}`);
		const setOf = (s, v) => (on) => (on ? s.add(v) : s.delete(v));
		const icomPart = groups.size ? [
			h("h3", {}, t("editor.rpt.icom_title")),
			h("p", { class: "small muted" }, t("editor.rpt.groups_help")),
			h("div", { class: "rid-row" }, ...[...groups].map(([g, n]) => box(`${g || t("editor.rpt.no_group")} (${fmtNum(n)})`, false, setOf(o.groups, g)))),
			h("div", { class: "rid-row" }, box(t("editor.rpt.simplex"), false, (on) => (o.simplex = on))),
		] : [];
		const body = [
			h("p", { class: "small" }, t("editor.rpt.files", { files: tables.map((tb) => `${tb.name} (${t(tb.icom ? "editor.rpt.kind_icom" : "editor.rpt.kind_common")})`).join(", ") })),
			skipped.length ? h("p", { class: "notice warn small" }, t("editor.rpt.skipped", { files: skipped.join(", ") })) : null,
			...icomPart,
			h("h3", {}, t("editor.rpt.filters")),
			h("div", { class: "rid-row" },
				field(t("editor.rpt.near"), text("near", { placeholder: "40.50, -105.00", size: 18 }), t("editor.rpt.near_help")),
				field(t("editor.rpt.km"), text("km", { inputmode: "decimal", size: 6 })),
				field(t("editor.rpt.bands"), text("bands", { placeholder: "144-148, 420-450", size: 18 }), t("editor.rpt.bands_help"))),
			field(t("editor.rpt.modes"), h("div", { class: "rid-row" }, ...MODES.map((md) => box(md === "other" ? t("editor.rpt.mode_other") : MODE_NAMES[md], false, setOf(o.modes, md)))),
				t("editor.rpt.modes_help")),
			field(t("editor.rpt.label"), text("source", { maxlength: SOURCE_LEN, size: 18 }), t("editor.rpt.label_help")),
			live,
			m.rpt ? null : h("p", { class: "notice warn small" }, t("editor.rpt.unknown")),
		];
		compute();
		dialog(t("editor.rpt.import_title"), body.filter(Boolean), t("editor.rpt.use"), (close) => {
			clearTimeout(timer);
			compute();
			if (!result) return say(t("editor.rpt.cant_use"), "bad");
			close();
			const file = result.file;
			change(t("editor.rpt.undo_import"), () => {
				m.rpt = { file };
			});
		});
	});
}

// --- The section on the ID databases tab ---

export function rptSection(api) {
	const { t, h, button, change, model: m } = api;
	const radio = api.rptRadio;		// what the radio held at the last read or write: undefined when not known
	const lines = [];
	if (!m.rpt) lines.push(h("p", { class: "small muted" }, t("editor.rpt.unknown")));
	else if (!m.rpt.file) lines.push(h("p", {}, t("editor.rpt.none")));
	else lines.push(h("p", {}, fileLine(t, m.rpt.file)));
	if (radio) {
		const held = radio.other ? t("editor.rpt.radio_other", { n: fmtNum(radio.other.count) })
			: radio.file ? t("editor.rpt.radio_has", { line: fileLine(t, radio.file) }) : t("editor.rpt.radio_none");
		lines.push(h("p", { class: "small muted" }, held));
		const pending = m.rpt && !(m.rpt.file ? sameBytes(m.rpt.file, radio.file) : !radio.file && !radio.other);
		if (pending) lines.push(h("p", { class: "notice info small" }, t(m.rpt.file ? "editor.rpt.pending" : "editor.rpt.pending_erase")));
	} else if (m.rpt) lines.push(h("p", { class: "small muted" }, t("editor.rpt.with_write")));
	const canErase = !m.rpt || m.rpt.file || radio?.file || radio?.other;
	return h("section", { class: "ed-rpt" },
		h("h3", {}, t("editor.rpt.title")),
		h("p", { class: "small" }, t("editor.rpt.lead")),
		...lines,
		h("div", { class: "rid-row" },
			button(t("editor.rpt.import"), () => importDialog(api)),
			canErase ? button(t("editor.rpt.erase"), () => change(t("editor.rpt.undo_erase"), () => {
				m.rpt = { file: null };
			}), { quiet: true, danger: true }) : null),
		h("details", { class: "small" },
			h("summary", {}, t("editor.rpt.formats_title")),
			h("p", {}, t("editor.rpt.formats_icom")),
			h("p", {}, h("code", {}, t("editor.rpt.formats_icom_columns"))),
			h("p", {}, t("editor.rpt.formats_icom_where")),
			h("p", {}, t("editor.rpt.formats_common")),
			h("p", {}, h("code", {}, t("editor.rpt.formats_common_columns")))));
}
