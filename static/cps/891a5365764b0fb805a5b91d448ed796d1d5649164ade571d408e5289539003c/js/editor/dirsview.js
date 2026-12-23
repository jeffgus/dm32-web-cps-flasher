// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// The codeplug editor's network directories (DM32-nxdn-p25 docs/spec/dmr-networks.md 4): on the Networks tab, each
// directory tag's talkgroup or reflector list (imported from a list file, as tools/net_write.py reads it); on the ID
// databases tab, the NXDN ID list (4.1) from radioid.net's nxdn.csv. Both live in the model's dirs (netdir.js) and go
// to the radio with a write; a codeplug file doesn't carry them.

import { readList, readCalls, readNxdnIds, newReport, withDirectory, findDir, dirsUse, textOf, moduleText, DirError, KINDS, NXDN_ID_TAG, DIR_MAX, PAGE, dirPages } from "../codeplug/netdir.js";
import { BUNDLED, bundledText, bundledIndex, bundledRecords, bundledPlan } from "../codeplug/bundled.js";
import { RadioIdApi, NXDN_CSV } from "../codeplug/sources/radioid.js?v=c16ffd9bbf";
import { LIST_TYPES, TYPE_NAMES, detectList, attribution, gathered, countries, readReflectors, readForeign, listNetwork, bundleIndex, bundleText } from "../codeplug/reflists.js";
import { NET_MAX, NAME_MAX as NET_NAME_MAX, tagValid } from "../codeplug/networks.js";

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
			h("td", { class: "small" }, d ? preview(d) : "", zoneNote(t, h, d), ...(d?.attribution ?? []).map((a) => h("div", { class: "muted" }, a))),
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
		...status(api),
		reflectorsPanel(api));
}

// A list file for tag: read as net_write.py reads it, shown, then put in place of the tag's directory
export function importList(api, tag, kind) {
	pickFile(".txt,.csv,.tsv,*", (fileName, text) => {
		// a reflector list (tools/reflectors.py's): its description as the second line, its countries to choose from. Not
		// for a call list (a D-STAR call list's "QNET20 C" reads as a module)
		const found = kind === KINDS.calls ? null : detectList(fileName, text);
		if (found) return reflectorDialog(api, { fileName, text, found, tag, kind });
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

// --- Reflector lists (reflists.js): a mode's list loaded as a named network and its directory ---

const kindLabel = (t, kind) => t(`editor.net.kind.${KIND_NAMES[kind] ?? "talkgroups"}`);

// The section under the directories: the lists that come with the editor, a list file of the user's, and what the radio
// can't take yet
export function reflectorsPanel(api) {
	const { t, h, button } = api;
	const row = h("div", { class: "rid-row" });
	const about = h("p", { class: "small muted" });
	const fill = (index) => {
		if (!index) {
			row.replaceChildren(button(t("editor.refl.import"), () => pickReflectors(api)));
			about.replaceChildren();
			return;
		}
		row.replaceChildren(h("span", { class: "small" }, t("editor.refl.bundled")),
			...index.lists.map((l) => button(t(`editor.refl.type.${l.type}`), () => loadReflectors(api, l))),
			index.xlx?.length ? button(t("editor.refl.xlx_pick"), () => pickXlx(api, index)) : null,
			button(t("editor.refl.import"), () => pickReflectors(api), { quiet: true }));
		about.replaceChildren(t("editor.refl.bundled_about", { date: index.gathered || "?" }), ...(index.attribution ? [h("br"), index.attribution] : []));
	};
	fill(null);
	bundleIndex().then(fill);
	return h("section", { class: "ed-refl" },
		h("h4", {}, t("editor.refl.title")),
		h("p", { class: "small" }, t("editor.refl.lead")),
		row, about,
		h("p", { class: "small muted" }, t("editor.refl.no_firmware_note")));
}

function pickReflectors(api) {
	pickFile(".txt,.csv,.tsv,*", (fileName, text) => {
		const found = detectList(fileName, text);
		const { t, h, dialog } = api;
		if (!found) return dialog(t("editor.refl.title"), [h("p", { class: "notice bad" }, t("editor.refl.unknown", { file: fileName }))], null, () => {}, () => {}, { cancel: t("editor.close") });
		reflectorDialog(api, { fileName, text, found });
	});
}

async function loadReflectors(api, l, found = null) {
	let text;
	try {
		text = await bundleText(l.file);
	} catch (e) {
		return api.say(api.t("editor.refl.bundled_failed", { file: l.file, error: e.message }), "bad");
	}
	reflectorDialog(api, { fileName: l.file, text, found: found ?? detectList(l.file, text) ?? { type: l.type } });
}

// The XLX reflectors that come with the editor: one picked (searched by number or module name) and loaded
function pickXlx(api, index) {
	const { t, h, dialog } = api;
	const all = index.xlx;
	const sel = h("select", { size: 12, class: "ed-refl-pick" });
	const fillSel = (q) => {
		q = q.trim().toUpperCase().replace(/^XLX/, "");
		sel.replaceChildren(...all.filter((x) => !q || x.xlx.includes(q) || (x.names ?? "").toUpperCase().includes(q))
			.map((x) => h("option", { value: x.file }, `XLX${x.xlx} · ${t("editor.refl.modules", { n: x.entries })}${x.names ? ` · ${x.names}` : ""}`)));
		if (sel.options.length) sel.selectedIndex = 0;
	};
	const search = h("input", { type: "search", placeholder: t("editor.refl.xlx_search"), oninput: (e) => fillSel(e.target.value) });
	fillSel("");
	dialog(t("editor.refl.xlx_pick"), [h("p", { class: "small" }, t("editor.refl.xlx_help")), search, sel], t("editor.refl.next"), (close) => {
		const x = all.find((e) => e.file === sel.value);
		if (!x) return;
		close();
		loadReflectors(api, { type: "xlx", file: x.file });
	});
}

// What a list puts on the radio, shown and adjusted before it is taken: the network it goes into (a new one named
// here, or the one with its tag), the second line, the countries kept, the room it takes, the line by line log and
// the data's credit. tag and kind: a directory row's own import (the list goes into that tag, no network is added)
export function reflectorDialog(api, { fileName, text, found, tag = null, kind = null }) {
	const { t, h, dialog, say, change, model: m } = api;
	const info = LIST_TYPES[found.type];
	const credit = attribution(text);
	const creditBox = credit.length ? h("p", { class: "small muted ed-refl-credit" }, ...credit.flatMap((c, i) => (i ? [h("br"), c] : [c]))) : null;
	const when = gathered(text);
	const head = h("p", {}, t("editor.refl.summary", { file: fileName, type: TYPE_NAMES[found.type] + (found.xlx ? ` (XLX${found.xlx})` : "") }),
		when ? h("span", { class: "small muted" }, ` ${t("editor.refl.gathered", { date: when })}`) : null);
	if (!info.writable) {
		// M17 and YSF: read and shown, never written
		const { rows, unread } = readForeign(text, found.type);
		const body = [head,
			h("p", { class: "notice warn" }, t(`editor.refl.needs_firmware.${found.type}`)),
			h("p", {}, t("editor.refl.foreign_count", { n: rows.length })),
			h("p", { class: "small" }, rows.slice(0, 5).map((r) => `${r.key} ${r.name}`).join(", ") + (rows.length > 5 ? ", …" : "")),
			unread.length ? h("p", { class: "small muted" }, t("editor.refl.foreign_unread", { n: unread.length, lines: unread.slice(0, 10).join(", ") })) : null,
			creditBox];
		return dialog(t("editor.refl.title_file", { file: fileName }), body.filter(Boolean), null, () => {}, () => {}, { cancel: t("editor.close") });
	}
	if (tag && !!info.modules !== (kind === KINDS.modules)) {
		return dialog(t("editor.dirs.import_title", { tag }), [head, h("p", { class: "notice bad" }, t("editor.refl.wrong_kind", { type: TYPE_NAMES[found.type], tag, kind: kindLabel(t, kind) }))],
			null, () => {}, () => {}, { cancel: t("editor.close") });
	}
	const fixed = tag != null;
	const preset = listNetwork(found, []);
	const nameIn = h("input", { type: "text", value: preset.name, maxlength: NET_NAME_MAX, "aria-label": t("editor.col.name") });
	const tagIn = h("input", { type: "text", value: tag ?? preset.tag, maxlength: 8, size: 9, "aria-label": t("editor.net.col.tag") });
	const lineBox = h("input", { type: "checkbox", checked: true });
	const codes = countries(text, found.type);
	const order = Object.keys(codes).sort((a, b) => codes[b] - codes[a] || a.localeCompare(b));
	const boxes = new Map(order.map((c) => [c, h("input", { type: "checkbox", checked: true, value: c })]));
	const live = h("div", {});
	let current = null;
	// Read again with the options as they are now
	const update = () => {
		const keep = boxes.size && [...boxes.values()].some((b) => !b.checked) ? new Set([...boxes].filter(([, b]) => b.checked).map(([c]) => c)) : null;
		const { records, report, strings } = readReflectors(text, found.type, { line: lineBox.checked, keep });
		const theTag = fixed ? tag : tagIn.value.trim().toUpperCase();
		const have = (m.networks ?? []).find((n) => n.tag === theTag);
		const name = nameIn.value.trim();
		const net = fixed ? null : have ?? listNetwork(found, records, name);
		const problems = [];
		if (!fixed) {
			if (!tagValid(theTag)) problems.push(t("editor.net.err_tag"));
			else if (theTag === NXDN_ID_TAG) problems.push(t("editor.dirs.tag_reserved"));
			else if (have && have.kind !== info.kind) problems.push(t("editor.refl.tag_kind", { tag: theTag, name: have.name, kind: kindLabel(t, have.kind) }));
			if (!have) {
				if (!name) problems.push(t("editor.err.no_name"));
				else if ((m.networks ?? []).some((n) => n.name === name)) problems.push(t("editor.refl.name_taken", { name }));
				if ((m.networks ?? []).length >= NET_MAX) problems.push(t("editor.refl.no_room_net", { max: NET_MAX }));
			}
		}
		const d = { kind: fixed ? kind : info.kind, strings, records, attribution: credit, source: fileName };
		let next = null, err = null;
		if (records.length && !problems.length) {
			try {
				next = withDirectory(m.dirs, theTag, d);
			} catch (e) {
				if (!(e instanceof DirError)) throw e;
				err = e;
			}
		}
		const own = records.length ? dirPages(d) * PAGE : 0;
		const use = next ? dirsUse(next) : null;
		current = next && !problems.length ? { tag: theTag, net, add: !fixed && !have, next } : null;
		live.replaceChildren(...[
			records.length ? h("p", {}, t("editor.dirs.import_summary", { file: fileName, n: records.length, tag: theTag, kind: kindLabel(t, d.kind) })) : h("p", { class: "notice bad" }, t("editor.dirs.import_none", { file: fileName })),
			records.length ? h("p", { class: "small" }, preview({ kind: d.kind, records }, 5)) : null,
			fixed ? null : h("p", { class: "small" }, have ? t("editor.refl.into", { name: have.name, tag: theTag }) : t("editor.refl.adds", { name: name || "?", tag: theTag, modes: found.type === "xlx" ? "DMR" : TYPE_NAMES[found.type] })),
			!fixed && !have && found.type === "xlx" ? h("p", { class: "small muted" }, t("editor.refl.xlx_note", { tg: net.gateway, base: found.base ?? 64000 })) : null,
			records.length ? h("p", { class: `small ${err ? "notice bad" : ""}` }, err ? t("editor.refl.too_big", { kb: Math.ceil(own / 1024), max: err.params.max / 1024 })
				: t("editor.refl.room", { kb: Math.ceil(own / 1024), used: Math.ceil((use?.bytes ?? 0) / 1024), max: (use?.max ?? 0) / 1024 })) : null,
			...problems.map((p) => h("p", { class: "notice bad small" }, p)),
			...warnings(t, report).map((w) => h("p", { class: "notice warn small" }, w)),
			logView(api, fileName, report),
			fixed && findDir(m.dirs, tag) ? h("p", { class: "small muted" }, t("editor.dirs.replace", { n: findDir(m.dirs, tag).records.length })) : null,
			m.dirs ? null : h("p", { class: "notice warn small" }, t("editor.dirs.unknown")),
		].filter(Boolean));
	};
	for (const el of [nameIn, tagIn]) el.addEventListener("input", update);
	lineBox.addEventListener("change", update);
	for (const b of boxes.values()) b.addEventListener("change", update);
	const setAll = (on) => {
		for (const b of boxes.values()) b.checked = on;
		update();
	};
	const countryPick = order.length > 1 || (order.length === 1 && order[0]) ? h("details", { class: "ed-refl-countries" },
		h("summary", {}, t("editor.refl.countries", { n: order.filter(Boolean).length })),
		h("p", { class: "small muted" }, t("editor.refl.countries_help")),
		h("div", { class: "rid-row" }, api.button(t("editor.refl.all"), () => setAll(true), { quiet: true }), api.button(t("editor.refl.none"), () => setAll(false), { quiet: true })),
		h("div", { class: "ed-refl-codes small" }, ...order.map((c) => h("label", {}, boxes.get(c), ` ${c || t("editor.refl.no_country")} (${codes[c]})`)))) : null;
	const body = [head,
		fixed ? null : h("div", { class: "rid-row" }, h("label", {}, t("editor.refl.network_name"), " ", nameIn), h("label", {}, t("editor.net.col.tag"), " ", tagIn)),
		h("label", { class: "small" }, lineBox, ` ${t("editor.refl.second_line")}`),
		countryPick, live, creditBox].filter(Boolean);
	update();
	// A list too big for the room left with its second lines: start without them
	if (!current && lineBox.checked && readReflectors(text, found.type, { line: true }).records.length) {
		lineBox.checked = false;
		update();
		if (!current) {
			lineBox.checked = true;
			update();
		}
	}
	dialog(fixed ? t("editor.dirs.import_title", { tag }) : t("editor.refl.title_file", { file: fileName }), body, t("editor.refl.load"), (close) => {
		update();
		if (!current) return;
		const { tag: theTag, net, add, next } = current;
		close();
		change(t("editor.dirs.undo_import"), () => {
			if (add) {
				m.networks.push(net);
				api.numberAll(m);
			}
			m.dirs = next;
		});
		if (add) say(t("editor.refl.added", { name: net.name, tag: theTag }), "ok");
	});
}
