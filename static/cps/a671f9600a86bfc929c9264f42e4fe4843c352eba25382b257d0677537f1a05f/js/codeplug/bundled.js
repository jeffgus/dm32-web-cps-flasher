// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// Talkgroup lists that come with the editor (DM32-nxdn-p25 docs/data/dmr, packaged into ./lists/ by
// tools/package_cps.py and refreshed there by a monthly job): one click puts a network's list in place, adding the
// network's definition when the codeplug has none (as docs/channel-networks.md's example defines it).

import { readList, readCalls, newReport, KINDS } from "./netdir.js";
import { newNetwork, NET_MAX } from "./networks.js";

// network: the definition added when no network has the tag (networks.js fields)
export const BUNDLED = [
	{ id: "brandmeister", name: "BrandMeister", tag: "BM", file: "brandmeister-talkgroups.txt", nameCol: 2,
		network: { name: "BrandMeister", tag: "BM", kind: KINDS.talkgroups, modes: 1, disconnect: 4000, echo: 9990, echoPrivate: true } },
	{ id: "tgif", name: "TGIF", tag: "TGIF", file: "TGList_TGIF.txt", nameCol: 1,
		network: { name: "TGIF", tag: "TGIF", kind: KINDS.talkgroups, modes: 1 } },
	// QuadNet's Smart Groups, a starter D-STAR call list (subscribe call sign; name; leave call sign), from openquad.net's
	// list of 2026-12-08: groups come and go, so the about line says when (about: in place of lists.json's entry)
	{ id: "quadnet", name: "QuadNet Smart Groups", tag: "DSCALL", file: "dstar-calls-quadnet.txt", calls: true,
		about: { updated: "2026-12-08", source: "openquad.net" },
		network: { name: "D-STAR calls", tag: "DSCALL", kind: KINDS.calls, modes: 8 } },
];

// The list file's text and the lists' index ({id: {updated, count, source}}); fetchImpl for tests
export async function bundledText(item, fetchImpl = (u) => fetch(u)) {
	const r = await fetchImpl(new URL(`./lists/${item.file}`, import.meta.url).href);
	if (!r.ok) throw new Error(`HTTP ${r.status}`);
	return r.text();
}
export async function bundledIndex(fetchImpl = (u) => fetch(u)) {
	try {
		const r = await fetchImpl(new URL("./lists/lists.json", import.meta.url).href);
		return r.ok ? await r.json() : {};
	} catch {
		return {};
	}
}

// A list's records, as net_write.py reads it with the definition's columns
export function bundledRecords(item, text) {
	const report = newReport();
	return { records: item.calls ? readCalls(text, { report }) : readList(text, { nameCol: item.nameCol, report }), report };
}

// What loading item does to model m: the network that gets the list (an existing one with the tag, else a new one), and
// whether it is added. null when a new network wouldn't fit (32 at most) or its name is taken by another tag
export function bundledPlan(m, item) {
	const have = (m.networks ?? []).find((n) => n.tag === item.tag);
	if (have) return { network: have, add: false };
	if ((m.networks ?? []).length >= NET_MAX) return null;
	if ((m.networks ?? []).some((n) => n.name === item.network.name)) return null;
	return { network: newNetwork({ ...item.network }), add: true };
}
