// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// The codeplug editor's network directories (DM32-nxdn-p25 docs/spec/dmr-networks.md 4): on the Networks tab, each
// directory tag's talkgroup or reflector list (imported from a list file, as tools/net_write.py reads it); on the ID
// databases tab, the NXDN ID list (4.1) from radioid.net's nxdn.csv. Both live in the model's dirs (netdir.js) and go
// to the radio with a write; a codeplug file doesn't carry them.

import { readList, readCalls, readNxdnIds, newReport, withDirectory, findDir, dirsUse, textOf, moduleText, DirError, KINDS, NXDN_ID_TAG, DIR_MAX } from "../codeplug/netdir.js";
import { BUNDLED, bundledText, bundledIndex, bundledRecords, bundledPlan } from "../codeplug/bundled.js";
import { RadioIdApi, NXDN_CSV } from "../codeplug/sources/radioid.js?v=c16ffd9bbf";

const KIND_NAMES = Object.keys(KINDS);
const PREVIEW = 3;

function pickFile(accept, then) {
	const input = document.createElement("input");
	input.type = "file";
	input.accept = accept;
	input.addEventListener("change", async () => {
		const f = input.files?.[0];
		if (f) then(f.name, await f.text());
	});
	input.click();
}

// A directory's first entries as the radio shows them: "91 Worldwide, 93 North America, …"
export function preview(d, n = PREVIEW) {
	const one = ([num, name, line]) => {
		if (d.kind === KINDS.calls) return `${textOf(name)} (${textOf(line ?? []).slice(0, 8).trim()})`;
		const label = d.kind === KINDS.modules ? moduleText(num) || String(num) : String(num);
		const text = textOf(name);
		return text === label ? label : `${label} ${text}`;
	};
	return d.records.slice(0, n).map(one).join(", ") + (d.records.length > n ? ", …" : "");
}

// A D-STAR call list's entries that route to a whole repeater ('/' and its call sign): allowed, but discouraged
export function zoneCount(d) {
	return d?.kind === KINDS.calls ? d.records.filter(([, , line]) => line?.[0] === 0x2F).length : 0;
}
function zoneNote(t, h, d) {
	const n = zoneCount(d);
	return n ? h("p", { class: "notice warn small" }, t("editor.dirs.warn_zone", { n })) : null;
}

// The warnings of a list's report, worded
function warnings(t, r) {
	return [
		r.skipped && t("editor.dirs.warn_skipped", { n: r.skipped }),
		r.unread && t("editor.dirs.warn_unread", { n: r.unread }),
		r.zone && t("editor.dirs.warn_zone", { n: r.zone }),
		r.dup && t("editor.dirs.warn_dup", { n: r.dup }),
		r.cut && t("editor.dirs.warn_cut", { n: r.cut }),
		r.replaced && t("editor.dirs.warn_replaced", { n: r.replaced }),
	].filter(Boolean);
}

// One log entry (netdir.js newReport) in words, as net_write.py's log_text has it
export function logText(t, { code, params: p }) {
	const what = t(p.modules ? "editor.dirs.log.what_module" : "editor.dirs.log.what_number");
	const field = p.what === "line" ? t("editor.dirs.log.field_line") : t("editor.dirs.log.field_name");
	const sepName = (x) => (x === "a tab" ? t("editor.dirs.log.tab") : x);
	const hint = p.second ? t("editor.dirs.log.second", { second: p.second }) : "";
	switch (code) {
	case "heading": return t("editor.dirs.log.heading", { first: p.first, what }) + hint;
	case "not_entry": return t("editor.dirs.log.not_entry", { first: p.first, what }) + hint;
	case "sep": return t("editor.dirs.log.sep", { sep: sepName(p.sep), file_sep: sepName(p.file_sep) });
	case "range": return t("editor.dirs.log.range", { number: p.number, max: p.max });
	case "dup": return t("editor.dirs.log.dup", { number: p.number, line: p.first_line });
	case "replaced": return p.stored ? t("editor.dirs.log.replaced", { field, text: p.text, stored: p.stored })
		: t("editor.dirs.log.blank", { field, text: p.text });
	case "cut": return t("editor.dirs.log.cut", { field, text: p.text, stored: p.stored, limit: p.limit });
	case "split": return t("editor.dirs.log.split");
	default: return code;
	}
}

// The report's log, a line each ("Line 4: left out: ..."), in a box that scrolls, with a button that copies it all
// (to fix the file, or to send to whoever made it). Nothing when the log is empty
function logView(api, fileName, report) {
	const { t, h, button } = api;
	if (!report.log?.length) return null;
	const rows = report.log.map((e) => t("editor.dirs.log.line", { line: e.line, text: logText(t, e) }));
	const copy = button(t("editor.dirs.log.copy"), async () => {
		try {
			await navigator.clipboard.writeText([fileName, ...rows].join("\n") + "\n");
			copy.textContent = t("editor.dirs.log.copied");
		} catch {
			copy.textContent = t("editor.dirs.log.copy_failed");
		}
	}, { quiet: true });
	return h("details", { class: "ed-log", open: true },
		h("summary", {}, t("editor.dirs.log.title", { n: rows.length })),
		h("ol", { class: "ed-log-lines small" }, ...rows.map((r) => h("li", {}, r))),
		copy);
}

const dirError = (t, e) => t(`editor.dirs.err.${e.code}`, { ...e.params, max: e.params.max ?? DIR_MAX });

// Put (or with d null, take out) the directory of tag as one undoable change; false when it doesn't fit
function apply(api, label, tag, d) {
	const { t, change, say, model: m } = api;
	let next;
	try {
		next = withDirectory(m.dirs, tag, d);
	} catch (e) {
		if (!(e instanceof DirError)) throw e;
		say(dirError(t, e), "bad");
		return false;
	}
	return change(label, () => {
		m.dirs = next;
	});
}

// The room line and, for directories the radio wasn't read for, what a write will do
function status(api) {
	const { t, h, model: m } = api;
	const use = dirsUse(m.dirs);
	return [
		h("p", { class: "small muted" }, t("editor.dirs.use", { used: Math.ceil(use.bytes / 1024), max: use.max / 1024 })),
		m.dirs ? null : h("p", { class: "notice warn small" }, t("editor.dirs.unknown")),
	];
}

// --- The Networks tab ---

// The Directories section under the networks: one row a tag the networks use, then the file's other directories
export function directoriesPanel(api) {
	const { t, h, button, model: m } = api;
	const tags = new Map();
	for (const n of m.networks ?? []) {
		if (!n.tag || n.tag === NXDN_ID_TAG) continue;
		if (!tags.has(n.tag)) tags.set(n.tag, { kind: n.kind, names: [] });
		tags.get(n.tag).names.push(n.name);
	}
	for (const d of m.dirs?.list ?? []) if (d.tag !== NXDN_ID_TAG && !tags.has(d.tag)) tags.set(d.tag, { kind: d.kind, names: [], unused: true });
	const rows = [...tags.entries()].map(([tag, u]) => {
		const d = findDir(m.dirs, tag);
		return h("tr", {},
			h("td", {}, h("strong", {}, tag)),
			h("td", {}, u.unused ? h("span", { class: "muted" }, t("editor.dirs.unused")) : u.names.join(", ")),
			h("td", {}, t(`editor.net.kind.${KIND_NAMES[d?.kind ?? u.kind] ?? "talkgroups"}`)),
			h("td", { class: "num" }, d ? String(d.records.length) : h("span", { class: "muted" }, t("editor.dirs.empty"))),
			h("td", { class: "small" }, d ? preview(d) : "", zoneNote(t, h, d)),
			h("td", {},
				u.unused ? null : button(t("editor.dirs.import"), () => importList(api, tag, u.kind), { quiet: true }),
				d ? button(t("editor.dirs.remove"), () => apply(api, t("editor.dirs.undo_remove"), tag, null), { quiet: true, danger: true }) : null));
	});
	const head = ["editor.dirs.col.tag", "editor.dirs.col.networks", "editor.net.col.kind", "editor.dirs.col.entries", "editor.dirs.col.preview", ""];
	return h("section", { class: "ed-dirs" },
		h("h3", {}, t("editor.dirs.title")),
		h("p", { class: "small" }, t("editor.dirs.lead")),
		h("div", { class: "rid-row" }, h("span", { class: "small" }, t("editor.dirs.bundled")),
			...BUNDLED.map((item) => button(t("editor.dirs.load", { name: item.name }), () => loadBundled(api, item)))),
		rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "data" },
			h("thead", {}, h("tr", {}, ...head.map((k) => h("th", {}, k ? t(k) : "")))),
			h("tbody", {}, ...rows))) : h("p", { class: "small muted" }, t("editor.dirs.none_tagged")),
		...status(api));
}

// A list file for tag: read as net_write.py reads it, shown, then put in place of the tag's directory
export function importList(api, tag, kind) {
	pickFile(".txt,.csv,.tsv,*", (fileName, text) => {
		const report = newReport();
		const records = kind === KINDS.calls ? readCalls(text, { report }) : readList(text, { modules: kind === KINDS.modules, report });
		listDialog(api, tag, kind, fileName, records, report);
	});
}

// What a list puts in tag's place, shown before it is taken; onTake: instead of the plain replace (the bundled lists add
// their network with it)
function listDialog(api, tag, kind, fileName, records, report, { lead = null, onTake = null } = {}) {
	const { t, h, dialog, model: m } = api;
	{
		const kindName = t(`editor.net.kind.${KIND_NAMES[kind] ?? "talkgroups"}`);
		if (!records.length) {
			return dialog(t("editor.dirs.import_title", { tag }), [h("p", { class: "notice bad" }, t("editor.dirs.import_none", { file: fileName })),
				h("p", { class: "small muted" }, t("editor.dirs.import_help")), logView(api, fileName, report)].filter(Boolean),
				t("editor.close"), (close) => close());
		}
		const had = findDir(m.dirs, tag);
		const body = [
			h("p", {}, t("editor.dirs.import_summary", { file: fileName, n: records.length, tag, kind: kindName })),
			h("p", { class: "small" }, preview({ kind, records }, 5)),
			...warnings(t, report).map((w) => h("p", { class: "notice warn small" }, w)),
			logView(api, fileName, report),
			had ? h("p", { class: "small muted" }, t("editor.dirs.replace", { n: had.records.length })) : null,
			m.dirs ? null : h("p", { class: "notice warn small" }, t("editor.dirs.unknown")),
		];
		if (lead) body.unshift(h("p", {}, lead));
		dialog(t("editor.dirs.import_title", { tag }), body.filter(Boolean), t("editor.net.import"), (close) => {
			close();
			if (onTake) onTake(records);
			else apply(api, t("editor.dirs.undo_import"), tag, { kind, strings: kind === KINDS.calls ? 2 : 1, records });
		});
	}
}

// A list that comes with the editor: fetched, shown, then put in place, with its network when the codeplug has none
async function loadBundled(api, item) {
	const { t, say, change, model: m } = api;
	const plan = bundledPlan(m, item);
	if (!plan) return say(t("editor.dirs.bundled_no_room", { name: item.name }), "bad");
	let text, index;
	try {
		[text, index] = await Promise.all([bundledText(item), bundledIndex()]);
	} catch (e) {
		return say(t("editor.dirs.bundled_failed", { name: item.name, error: e.message }), "bad");
	}
	const { records, report } = bundledRecords(item, text);
	const info = index[item.id] ?? item.about ?? {};
	const lead = [t("editor.dirs.bundled_about", { name: item.name, updated: info.updated ?? "?", source: info.source ?? "" }),
		plan.add ? t("editor.dirs.bundled_adds", { name: item.network.name, tag: item.tag }) : t("editor.dirs.bundled_into", { name: plan.network.name, tag: item.tag })].join(" ");
	listDialog(api, item.tag, item.network.kind, item.file, records, report, { lead, onTake: (recs) => {
		let next;
		try {
			next = withDirectory(m.dirs, item.tag, { kind: item.network.kind, strings: item.calls ? 2 : 1, records: recs });
		} catch (e) {
			if (!(e instanceof DirError)) throw e;
			return say(dirError(t, e), "bad");
		}
		change(t("editor.dirs.undo_import"), () => {
			if (plan.add) {
				m.networks.push(plan.network);
				api.numberAll(m);
			}
			m.dirs = next;
		});
	} });
}

// The networks table's Directory column: the entries of the network's tag
export function directoryColumn(m, t) {
	return { key: "dirEntries", label: t("editor.dirs.col"), type: "text", readOnly: true, numeric: true,
		get: (r) => (r.tag ? findDir(m.dirs, r.tag)?.records.length ?? null : null),
		format: (v, r) => (v != null ? String(v) : r.tag ? t("editor.dirs.empty") : "") };
}

// --- The ID databases tab ---

// The NXDN ID list's section: what the codeplug holds, an import of radioid.net's nxdn.csv, and taking it out
export function nxdnSection(api) {
	const { t, h, button, dialog, model: m } = api;
	const d = findDir(m.dirs, NXDN_ID_TAG);
	const pick = () => pickFile(".csv,.txt", (fileName, text) => nxdnDialog(api, d, fileName, text));
	const download = async () => {
		api.say(t("editor.nxdn.downloading"), "info");
		try {
			const text = await new RadioIdApi().text(NXDN_CSV);
			nxdnDialog(api, d, "radioid.net nxdn.csv", text);
		} catch (e) {
			api.say(t("editor.nxdn.download_failed", { error: e.params?.error ?? e.message }), "bad");
		}
	};
	return h("section", { class: "ed-nxdn" },
		h("h3", {}, t("editor.nxdn.title")),
		h("p", { class: "small" }, t("editor.nxdn.lead")),
		h("p", {}, d ? t("editor.nxdn.count", { n: d.records.length }) : h("span", { class: "muted" }, t("editor.nxdn.none")),
			d ? h("span", { class: "small muted" }, ` · ${preview(d)}`) : null),
		h("div", { class: "rid-row" },
			button(t("editor.nxdn.download"), download, { primary: true }),
			button(t("editor.nxdn.choose"), pick),
			h("a", { href: NXDN_CSV, target: "_blank", rel: "noopener", class: "small" }, t("editor.nxdn.csv_link")),
			d ? button(t("editor.dirs.remove"), () => apply(api, t("editor.nxdn.undo_remove"), NXDN_ID_TAG, null), { quiet: true, danger: true }) : null),
		h("p", { class: "small muted" }, t("editor.nxdn.download_help")),
		...status(api));
}

// The NXDN ID list a file holds, shown before it is taken
function nxdnDialog(api, d, fileName, text) {
	const { t, h, dialog, model: m } = api;
	{
		const report = newReport();
		const records = readNxdnIds(text, { report });
		if (!records.length) {
			return dialog(t("editor.nxdn.title"), [h("p", { class: "notice bad" }, t("editor.nxdn.no_ids", { file: fileName })),
				logView(api, fileName, report)].filter(Boolean), t("editor.close"), (close) => close());
		}
		const body = [
			h("p", {}, t("editor.nxdn.summary", { file: fileName, n: records.length })),
			h("p", { class: "small" }, preview({ kind: 0, records }, 5)),
			...warnings(t, { ...report, unread: 0 }).map((w) => h("p", { class: "notice warn small" }, w)),
			report.unread ? h("p", { class: "notice warn small" }, t("editor.nxdn.unread", { n: report.unread })) : null,
			logView(api, fileName, report),
			d ? h("p", { class: "small muted" }, t("editor.dirs.replace", { n: d.records.length })) : null,
			m.dirs ? null : h("p", { class: "notice warn small" }, t("editor.dirs.unknown")),
		];
		dialog(t("editor.nxdn.title"), body.filter(Boolean), t("editor.net.import"), (close) => {
			close();
			apply(api, t("editor.nxdn.undo_import"), NXDN_ID_TAG, { kind: 0, strings: 1, records });
		});
	}
}
