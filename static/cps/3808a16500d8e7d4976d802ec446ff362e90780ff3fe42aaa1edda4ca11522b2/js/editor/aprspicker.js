// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// The APRS symbol picker of Settings > APRS details: the symbols by name, each with its emoji or its icon
// (codeplug/aprssymbols.js), grouped and searchable. The row's two one-character boxes (table or overlay, and code)
// stay the stored value: a pick writes them and fires their change, and typing in them updates the picker. A symbol
// the list lacks (a reserved code) shows as "Other symbol".

import { APRS_GROUPS, APRS_SYMBOLS, findSymbol, isOverlay, symbolSvg } from "../codeplug/aprssymbols.js";

// A symbol's picture: its icon as an image (no markup is inserted), or its emoji, with the overlay character on top
function picture(h, sym, overlay, size) {
	const svg = symbolSvg(sym, size);
	const pic = svg ? h("img", { src: `data:image/svg+xml,${encodeURIComponent(svg)}`, width: size, height: size, alt: "" })
		: h("span", { class: "aprs-emoji", style: `font-size:${Math.round(size * 0.8)}px` }, sym ? sym.emoji : "?");
	return h("span", { class: "aprs-pic", style: `width:${size}px;height:${size}px` }, pic,
		overlay ? h("span", { class: "aprs-ovl" }, overlay) : null);
}

export function aprsSymbolPicker(ctx, id, table, code) {
	const { t, h } = ctx;
	const name = (s) => t(`editor.aprs.sym.${s.id}`);
	const current = h("span", { class: "aprs-current" });
	const button = h("button", { type: "button", id: `${id}-pick`, class: "aprs-pick", "aria-expanded": "false", "aria-controls": `${id}-list` }, current);
	const search = h("input", { type: "search", id: `${id}-find`, placeholder: t("editor.aprs.search"), spellcheck: "false", "aria-label": t("editor.aprs.search") });
	const list = h("div", { class: "aprs-list", id: `${id}-list`, role: "listbox" });
	const panel = h("div", { class: "aprs-panel", hidden: true }, search, list);

	const show = () => {
		const tab = table.value, sym = findSymbol(tab, code.value);
		const overlay = sym && isOverlay(tab) ? tab : null;
		// (replaceChildren would write a null out as text)
		current.replaceChildren(...[picture(h, sym, overlay, 22), " ",
			sym ? name(sym) : t("editor.aprs.other", { table: tab || "?", code: code.value || "?" }),
			overlay ? h("span", { class: "small muted" }, ` · ${t("editor.aprs.overlay", { c: overlay })}`) : null].filter(Boolean));
	};
	const choose = (sym) => {
		// An alternate symbol keeps an overlay already typed; a primary one has none
		table.value = sym.table === "\\" && isOverlay(table.value) ? table.value : sym.table;
		code.value = sym.code;
		show();
		close();
		code.dispatchEvent(new Event("change"));
		button.focus();
	};
	const fill = () => {
		const want = search.value.trim().toLowerCase();
		const hit = (s) => !want || name(s).toLowerCase().includes(want) || `${s.table}${s.code}` === want || s.code === want;
		const groups = APRS_GROUPS.map((g) => {
			const items = APRS_SYMBOLS.filter((s) => s.group === g && hit(s));
			if (!items.length) return null;
			return h("div", { class: "aprs-group" }, h("div", { class: "aprs-group-name small muted" }, t(`editor.aprs.group.${g}`)),
				h("div", { class: "aprs-grid" }, ...items.map((s) => h("button", {
					type: "button", class: "aprs-item", role: "option", title: `${name(s)} (${s.table}${s.code})`,
					"aria-selected": String(findSymbol(table.value, code.value) === s), onclick: () => choose(s),
				}, picture(h, s, null, 24), h("span", { class: "aprs-item-name" }, name(s)), h("code", { class: "small muted" }, `${s.table}${s.code}`)))));
		}).filter(Boolean);
		list.replaceChildren(...(groups.length ? groups : [h("div", { class: "small muted" }, t("editor.aprs.none_found"))]));
	};
	function open() {
		fill();
		panel.hidden = false;
		button.setAttribute("aria-expanded", "true");
		search.focus();
	}
	function close() {
		panel.hidden = true;
		button.setAttribute("aria-expanded", "false");
	}
	button.addEventListener("click", () => (panel.hidden ? open() : close()));
	search.addEventListener("input", fill);
	panel.addEventListener("keydown", (e) => {
		if (e.key === "Escape") {
			close();
			button.focus();
		}
	});
	for (const box of [table, code]) box.addEventListener("input", show);
	show();
	return { el: h("span", { class: "aprs-picker" }, button, panel), inputs: [button, search], show };
}
