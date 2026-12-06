// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// The codeplug editor's network directories (DM32-nxdn-p25 docs/spec/dmr-networks.md 4): on the Networks tab, each
// directory tag's talkgroup or reflector list (imported from a list file, as tools/net_write.py reads it); on the ID
// databases tab, the NXDN ID list (4.1) from radioid.net's nxdn.csv. Both live in the model's dirs (netdir.js) and go
// to the radio with a write; a codeplug file doesn't carry them.

import { readList, readNxdnIds, newReport, withDirectory, findDir, dirsUse, textOf, moduleText, DirError, KINDS, NXDN_ID_TAG, DIR_MAX } from "../codeplug/netdir.js";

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
	const one = ([num, name]) => {
		const label = d.kind === KINDS.modules ? moduleText(num) || String(num) : String(num);
		const text = textOf(name);
		return text === label ? label : `${label} ${text}`;
	};
	return d.records.slice(0, n).map(one).join(", ") + (d.records.length > n ? ", …" : "");
}

// The warnings of a list's report, worded
function warnings(t, r) {
	return [
		r.skipped && t("editor.dirs.warn_skipped", { n: r.skipped }),
		r.unread && t("editor.dirs.warn_unread", { n: r.unread }),
		r.cut && t("editor.dirs.warn_cut", { n: r.cut }),
		r.replaced && t("editor.dirs.warn_replaced", { n: r.replaced }),
	].filter(Boolean);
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
			h("td", { class: "small" }, d ? preview(d) : ""),
			h("td", {},
				u.unused ? null : button(t("editor.dirs.import"), () => importList(api, tag, u.kind), { quiet: true }),
				d ? button(t("editor.dirs.remove"), () => apply(api, t("editor.dirs.undo_remove"), tag, null), { quiet: true, danger: true }) : null));
	});
	const head = ["editor.dirs.col.tag", "editor.dirs.col.networks", "editor.net.col.kind", "editor.dirs.col.entries", "editor.dirs.col.preview", ""];
	return h("section", { class: "ed-dirs" },
		h("h3", {}, t("editor.dirs.title")),
		h("p", { class: "small" }, t("editor.dirs.lead")),
		rows.length ? h("div", { class: "table-wrap" }, h("table", { class: "data" },
			h("thead", {}, h("tr", {}, ...head.map((k) => h("th", {}, k ? t(k) : "")))),
			h("tbody", {}, ...rows))) : h("p", { class: "small muted" }, t("editor.dirs.none_tagged")),
		...status(api));
}

// A list file for tag: read as net_write.py reads it, shown, then put in place of the tag's directory
export function importList(api, tag, kind) {
	const { t, h, dialog, model: m } = api;
	pickFile(".txt,.csv,.tsv,*", (fileName, text) => {
		const report = newReport();
		const modules = kind === KINDS.modules;
		const records = readList(text, { modules, report });
		const kindName = t(`editor.net.kind.${KIND_NAMES[kind] ?? "talkgroups"}`);
		if (!records.length) {
			return dialog(t("editor.dirs.import_title", { tag }), [h("p", { class: "notice bad" }, t("editor.dirs.import_none", { file: fileName })),
				h("p", { class: "small muted" }, t("editor.dirs.import_help"))], t("editor.close"), (close) => close());
		}
		const had = findDir(m.dirs, tag);
		const body = [
			h("p", {}, t("editor.dirs.import_summary", { file: fileName, n: records.length, tag, kind: kindName })),
			h("p", { class: "small" }, preview({ kind, records }, 5)),
			...warnings(t, report).map((w) => h("p", { class: "notice warn small" }, w)),
			had ? h("p", { class: "small muted" }, t("editor.dirs.replace", { n: had.records.length })) : null,
			m.dirs ? null : h("p", { class: "notice warn small" }, t("editor.dirs.unknown")),
		];
		dialog(t("editor.dirs.import_title", { tag }), body.filter(Boolean), t("editor.net.import"), (close) => {
			close();
			apply(api, t("editor.dirs.undo_import"), tag, { kind, strings: 1, records });
		});
	});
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
	const pick = () => pickFile(".csv,.txt", (fileName, text) => {
		const report = newReport();
		const records = readNxdnIds(text, { report });
		if (!records.length) {
			return dialog(t("editor.nxdn.title"), [h("p", { class: "notice bad" }, t("editor.nxdn.no_ids", { file: fileName }))], t("editor.close"), (close) => close());
		}
		const body = [
			h("p", {}, t("editor.nxdn.summary", { file: fileName, n: records.length })),
			h("p", { class: "small" }, preview({ kind: 0, records }, 5)),
			...warnings(t, { ...report, unread: 0 }).map((w) => h("p", { class: "notice warn small" }, w)),
			report.unread ? h("p", { class: "notice warn small" }, t("editor.nxdn.unread", { n: report.unread })) : null,
			d ? h("p", { class: "small muted" }, t("editor.dirs.replace", { n: d.records.length })) : null,
			m.dirs ? null : h("p", { class: "notice warn small" }, t("editor.dirs.unknown")),
		];
		dialog(t("editor.nxdn.title"), body.filter(Boolean), t("editor.net.import"), (close) => {
			close();
			apply(api, t("editor.nxdn.undo_import"), NXDN_ID_TAG, { kind: 0, strings: 1, records });
		});
	});
	return h("section", { class: "ed-nxdn" },
		h("h3", {}, t("editor.nxdn.title")),
		h("p", { class: "small" }, t("editor.nxdn.lead")),
		h("p", {}, d ? t("editor.nxdn.count", { n: d.records.length }) : h("span", { class: "muted" }, t("editor.nxdn.none")),
			d ? h("span", { class: "small muted" }, ` · ${preview(d)}`) : null),
		h("div", { class: "rid-row" },
			button(t("editor.nxdn.choose"), pick),
			d ? button(t("editor.dirs.remove"), () => apply(api, t("editor.nxdn.undo_remove"), NXDN_ID_TAG, null), { quiet: true, danger: true }) : null),
		...status(api));
}
