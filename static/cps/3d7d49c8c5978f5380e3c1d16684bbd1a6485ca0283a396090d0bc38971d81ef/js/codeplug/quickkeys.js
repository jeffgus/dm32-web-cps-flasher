// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// The side key assignment (RadioFoundry core/input/keyassign.h, docs/spec/ui.md 3.1): what the DM-32UV's
// reassignable keys do on a press and on a long press, kept in the open-firmware codeplug's ten quick-key slots
// (EEPROM 0x7524, 10 x 2 bytes little endian). Slot 0 holds the marker 0x4B03; slot 1 + role then holds the role's
// press in its low byte and its long press in its high byte, in the upstream fork's numbers (layout 3). Marker 0x4B02
// is the same layout with this branch's earlier numbers: 23 is read as Link (27) and 24 as Timeslot (28). Marker 0x4B01
// is the first layout (slot 1 + 2 role the press, 2 + 2 role the long press, three roles), read as it is. Both are
// rewritten as layout 3 by the first change; slots without a marker are another firmware's and read as Default
// everywhere. The roles are the board's side keys top to
// bottom, then its home keys (boards/dm32/board.c: SK1, SK2, then P1 and P2, the arrows left and right of the 4-way key).

import { EE } from "./image.js?v=c16ffd9bbf";

export const QUICK_KEYS = EE + 0x7524;
export const QUICK_SLOTS = 10;
export const KEY_MARKER = 0x4B03, KEY_MARKER_V2 = 0x4B02, KEY_MARKER_V1 = 0x4B01;
const ROLES = 9, V1_ROLES = 3;
// Layout 2's numbers that moved: this branch's earlier Link and Timeslot
const V2_FN = new Map([[23, 27], [24, 28]]);

// The functions (keyfn_t: stored numbers, never renumbered). press / hold: where one may go; home: allowed on a home key
// (an arrow: nothing held for as long as the key is, no Emergency); feature: the VERSION switch it needs, where one says
export const KEY_FNS = [
	{ fn: 0, token: "default" },
	{ fn: 1, token: "none" },
	{ fn: 2, token: "monitor", hold: false, home: false },
	{ fn: 3, token: "talk_target" },
	{ fn: 4, token: "power" },
	{ fn: 5, token: "zone_up" },
	{ fn: 6, token: "zone_down" },
	{ fn: 7, token: "scan", feature: "SCAN" },
	{ fn: 8, token: "emergency", press: false, home: false },
	// 9 and 10 are retired: they read as Default
	{ fn: 11, token: "key_lock" },
	{ fn: 12, token: "call_back" },
	{ fn: 13, token: "home_zone" },
	{ fn: 14, token: "copy_vfo", feature: "VFO" },
	{ fn: 15, token: "dual_watch" },
	{ fn: 16, token: "ab" },
	{ fn: 17, token: "vfo_toggle", feature: "VFO" },
	{ fn: 18, token: "tone_burst", hold: false, home: false, feature: "FM_TX_TONES" },
	{ fn: 19, token: "talk_label", feature: "DMR" },
	{ fn: 20, token: "replay" },
	{ fn: 21, token: "scan_skip", feature: "SCAN" },
	{ fn: 22, token: "monitor_toggle" },
	{ fn: 23, token: "dgid_up", feature: "YSF" },
	{ fn: 24, token: "dgid_down", feature: "YSF" },
	{ fn: 25, token: "talkaround", feature: "TALKAROUND" },
	{ fn: 26, token: "bcast_fm", feature: "BCAST_FM" },
	{ fn: 27, token: "link", feature: "DMR_NETWORKS" },
	{ fn: 28, token: "timeslot", feature: "DMR_NETWORKS" },
];
const FN = new Map(KEY_FNS.map((f) => [f.fn, f]));

// The DM-32UV's keys: role, a home key or not, and what Default does there (press, then hold; the token of a function
// or a phrase of its own). SK1's hold follows its press: a key whose press is changed from Monitor has no long press
export const DM32_KEYS = [
	{ token: "sk1", role: 0, home: false, press: "monitor", hold: "monitor_held" },
	{ token: "sk2", role: 1, home: false, press: "ab", hold: "dual_watch" },
	{ token: "p1", role: 2, home: true, press: "zone_down", hold: "zone_down" },
	{ token: "p2", role: 3, home: true, press: "zone_up", hold: "zone_up" },
];

// Whether fn may go in a press (hold false) or long press slot of a key (home: one of the home keys)
export function keyFnAllowed(fn, hold, home = false) {
	const f = FN.get(fn);
	if (!f) return false;
	if (home && f.home === false) return false;
	return hold ? f.hold !== false : f.press !== false;
}

const slotsOf = (b) => Array.from({ length: QUICK_SLOTS }, (_, i) => b[QUICK_KEYS + 2 * i] | (b[QUICK_KEYS + 2 * i + 1] << 8));

// The function in a role's press or long press slot, as the firmware reads it: Default without a marker, or for a value
// not allowed there
function getFn(slots, role, hold, home) {
	let v;
	if ((slots[0] === KEY_MARKER || slots[0] === KEY_MARKER_V2) && role < ROLES) {
		v = hold ? slots[1 + role] >> 8 : slots[1 + role] & 0xFF;
		if (slots[0] === KEY_MARKER_V2) v = V2_FN.get(v) ?? v;
	}
	else if (slots[0] === KEY_MARKER_V1 && role < V1_ROLES) v = slots[1 + 2 * role + (hold ? 1 : 0)];
	else return 0;
	return keyFnAllowed(v, hold, home) ? v : 0;
}

// The DM-32 keys' assignment in an image: {sk1: {press, hold}, ...}
export function decodeKeyAssign(b) {
	const slots = slotsOf(b);
	return Object.fromEntries(DM32_KEYS.map((k) => [k.token, { press: getFn(slots, k.role, false, k.home), hold: getFn(slots, k.role, true, k.home) }]));
}

// keyassign_set: a role's slot set, the slots converted to layout 3 first (another firmware's: cleared)
function setFn(slots, role, hold, fn, home) {
	if (slots[0] !== KEY_MARKER) {
		const now = Array(QUICK_SLOTS).fill(0);
		now[0] = KEY_MARKER;
		const roles = slots[0] === KEY_MARKER_V2 ? ROLES : V1_ROLES;
		for (let r = 0; r < roles; r++) now[1 + r] = getFn(slots, r, false, false) | (getFn(slots, r, true, false) << 8);
		slots.splice(0, QUICK_SLOTS, ...now);
	}
	const v = keyFnAllowed(fn, hold, home) ? fn : 0;
	slots[1 + role] = hold ? (slots[1 + role] & 0xFF) | (v << 8) : (slots[1 + role] & 0xFF00) | v;
}

// The assignment written into an image's bytes: only the slots of keys that changed, so an unedited image keeps its
// bytes (another firmware's slots too)
export function encodeKeyAssign(assign, b) {
	if (!assign) return;
	const was = decodeKeyAssign(b);
	const slots = slotsOf(b);
	let changed = false;
	for (const k of DM32_KEYS) {
		for (const hold of [false, true]) {
			const want = assign[k.token]?.[hold ? "hold" : "press"] ?? 0;
			if (want === was[k.token][hold ? "hold" : "press"]) continue;
			setFn(slots, k.role, hold, want, k.home);
			changed = true;
		}
	}
	if (!changed) return;
	slots.forEach((v, i) => {
		b[QUICK_KEYS + 2 * i] = v & 0xFF;
		b[QUICK_KEYS + 2 * i + 1] = v >> 8;
	});
}

// What Default does on key k with the press it has: the token of a phrase (editor.keys_fn.default_<token>). SK1's
// long press is Monitor while held only while its press is Default or Monitor; otherwise it does nothing
export function defaultMeaning(k, hold, press) {
	if (!hold) return k.press;
	if (k.hold === "monitor_held" && press !== 0 && press !== 2) return "none";
	return k.hold;
}
