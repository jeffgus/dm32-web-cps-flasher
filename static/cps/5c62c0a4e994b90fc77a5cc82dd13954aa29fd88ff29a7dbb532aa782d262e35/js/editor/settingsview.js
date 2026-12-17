// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Jeff Gustafson
// The Settings area of the Codeplug Editor: every radio-wide setting the codeplug carries, in sub-tabs that follow the
// radio's own groups (DM32-nxdn-p25 docs/settings-inventory.md 5). A setting kept as a key of the codeplug settings
// area (kv.js) has three states and one control pattern: a "Radio's setting" box (the key absent: the radio keeps its
// own value) and, with the box cleared, the value this codeplug sets. Fields of the codeplug's own records (DMR ID,
// boot text, hang times, side keys) have no such box: the codeplug always holds them.

import { KEYS, FIELD_RECORDS, RAW_KEYS, keyValid } from "../codeplug/kv.js?v=0b03c0496e";
import { DM32_KEYS, KEY_FNS, keyFnAllowed, defaultMeaning } from "../codeplug/quickkeys.js";
import { dstarMessageOk, DSTAR_MESSAGE_CHARS } from "../codeplug/mode_dstar.js";
import { parseAreaKey } from "./views.js?v=023abcf07e";
import { aprsSymbolPicker } from "./aprspicker.js";

// The sub-tabs in order, each a list of sections: a heading and its rows. A row is a setting's name (a KEYS,
// FIELD_RECORDS or RAW_KEYS row) or "@part", a part the page draws (app.js settingsTab)
export const SETTINGS_TABS = [
	{ id: "identity", sections: [["radio", "@dmrId", "@radioName"], ["boot", "@boot"], ["modes", "@modeIds"]] },
	{ id: "sound", sections: [
		["beeps", "keyBeep", "beepLevel", "talkPermit", "scanStopTone", "emergencyTone", "messageTone"],
		["events", "callEndTone", "totWarnTone", "batteryTone", "txDenyTone"],
		["fm", "fmRoger", "fmMdcId"],
		["digital", "dmrReleaseBeep", "digitalRxLevel", "digitalBass", "digitalTreble"],
		["signaling", "@signaling"]] },
	{ id: "display", sections: [
		["screen", "brightness", "backlight", "theme", "highlight", "homeTextColor", "statusBar", "batteryStyle", "largeText", "hintRow"],
		["home", "visualStyle", "largeChannelName", "zoneNameHome", "tgNameFirst", "hideSecondPane", "scanNumber"],
		["general", "statusLeds", "units", "language"]] },
	{ id: "talk", sections: [
		["transmit", "txTimeout", "totWarning", "busyLockout", "txInhibit"],
		["calls", "replyWindow", "@hangTimes", "hearAllDefault", "showTalkerAlias"],
		["receive", "defaultSquelch"],
		["mic", "micGain", "micAgc", "micNoiseReduction", "dstarTxTone"],
		["vox", "vox", "voxLevel", "voxDelay"],
		["dual", "dualTalkBack", "dualDelay"]] },
	{ id: "vfo", sections: [["vfo", "vfoStep", "broadcastStep"]] },
	{ id: "scan", sections: [
		["zone_scan", "zoneDwell", "resumeAfterCall", "scanResume", "scanHold"],
		["vfo_scan", "scanLimits", "vfoScanDwell"],
		["priority", "scanPriority"]] },
	{ id: "buttons", sections: [["timing", "longPress", "keyRepeat", "upDownHome"], ["assign", "@keyAssign"], ["lock", "autoLock", "pttLocked"]] },
	{ id: "privacy", sections: [["privacy", "defaultPrivacy"], ["keyring", "@keyring"]] },
	{ id: "location", sections: [
		["position", "gps", "positionFormat", "positionSource", "fixedPosition", "positionInCalls", "answerLocation", "@dstarMessage"],
		["aprs", "aprsBeacons", "aprsFrequency", "aprsPower", "aprsInterval", "aprsSmartBeaconing", "aprsSmart", "aprsSendVia", "aprsKiss", "aprsMore"]] },
	{ id: "data", sections: [["services", "answerRadioCheck", "answerCallAlert", "messageFormat"], ["servers", "arsServer", "ipGateway"]] },
	{ id: "power", sections: [["power", "batterySaver", "batterySaverIdle", "autoPowerOff", "lowBatteryWarning", "batteryOff"]] },
	{ id: "roaming", sections: [
		["roaming", "roamSurvey", "roamBeaconInterval", "roamBeaconLength", "roamProbe", "roamRssi", "roamHysteresis", "roamCheck", "rptBeacon"],
		["roam_zones", "roamZones"],
		["sfr", "sfrReceive", "sfrCwId"]] },
	{ id: "advanced", sections: [["advanced", "crashReport", "rxPastBands"], ["connected", "@connected"]] },
];

// The sub-tab a setting (or a problem's field) is on
const FIELD_TAB = new Map();
for (const tab of SETTINGS_TABS) for (const [, ...rows] of tab.sections) for (const r of rows) FIELD_TAB.set(r.replace(/^@/, ""), tab.id);
for (const [f, tab] of [["groupHang", "talk"], ["privateHang", "talk"], ["bootImage", "identity"], ["bootLine1", "identity"],
	["bootLine2", "identity"], ["sigBegin", "sound"], ["sigEnd", "sound"], ["sigIdle", "sound"], ["key", "privacy"], ["id", "privacy"],
	["message", "location"], ["unitId", "identity"], ["src", "identity"], ["down", "identity"], ["up", "identity"]]) FIELD_TAB.set(f, tab);
export const tabOfField = (field) => FIELD_TAB.get(field) ?? "identity";

// Rows whose final layout the firmware settles later (settings-keys.json "the agent ..."): shown generically, as a
// plain number or the stored bytes in hex, with a note. Fill in a row's layout here (and its kv.js row) when the
// firmware's spec gives it
export const PROVISIONAL = {
	roamZones: "zones",		// bit z of the bitmask: zone slot z
};

// The VERSION feature (build_info.c) a setting needs: hidden when a connected radio's build lacks it, unless the
// codeplug sets it
export const SETTING_FEATURE = {
	scanStopTone: "SCAN", dmrReleaseBeep: "DMR", micAgc: "DMR", micNoiseReduction: "DMR", hearAllDefault: "DMR",
	showTalkerAlias: "DMR_TALKER_ALIAS", vox: "VOX", voxLevel: "VOX", voxDelay: "VOX", dstarTxTone: "DSTAR",
	vfoStep: "VFO", broadcastStep: "BCAST_FM", zoneDwell: "SCAN", resumeAfterCall: "SCAN", scanResume: "SCAN", scanHold: "SCAN",
	scanLimits: "SCAN", vfoScanDwell: "SCAN", scanPriority: "SCAN", defaultPrivacy: "DMR_PRIVACY", gps: "GPS", positionFormat: "GPS",
	answerLocation: "DMR_LRRP", aprsBeacons: "APRS", aprsFrequency: "APRS", aprsPower: "APRS", aprsInterval: "APRS",
	aprsSmartBeaconing: "APRS", aprsSmart: "APRS", aprsSendVia: "APRS", aprsKiss: "APRS", aprsMore: "APRS", messageFormat: "DMR_SMS",
	arsServer: "DMR_ARS", ipGateway: "DMR_IP_GATEWAY", batterySaver: "BATTERY_SAVE", batterySaverIdle: "BATTERY_SAVE",
	roamSurvey: "DMR_ROAMING", roamBeaconInterval: "DMR_ROAMING", roamBeaconLength: "DMR_ROAMING", roamProbe: "DMR_ROAMING",
	roamRssi: "DMR_ROAMING", roamHysteresis: "DMR_ROAMING", roamCheck: "DMR_ROAMING", rptBeacon: "DMR_ROAMING",
	roamZones: "DMR_ROAMING", sfrReceive: "SFR", sfrCwId: "SFR", crashReport: "CRASH_LOG", dstarMessage: "DSTAR",
};
// The language choices' packs (Display > Language): one the build's off= names is marked
const LANG_PACK = { 1: "LANG_ES", 2: "LANG_IT", 3: "LANG_FR", 4: "LANG_ZH" };

// What the editor can tell about the connected radio's build: null without a radio, or with a list too old to say
// (every current build ends its list with HOSTLINK)
export function buildFeatures(probe) {
	if (!probe) return null;
	const have = String(probe.features ?? "").split(",").filter(Boolean);
	if (!have.includes("HOSTLINK")) return null;
	return { have: new Set(have), off: new Set(String(probe.version?.off ?? "").split(",").filter(Boolean)) };
}

// The roamZones value's length when the editor starts one (settings_t roam_zones: 80 zones)
export const ROAM_BYTES = 10;

const ROWS = new Map([...KEYS.map((r) => [r.name, { kind: "key", row: r }]), ...FIELD_RECORDS.map((r) => [r.name, { kind: "record", row: r }]),
	...RAW_KEYS.map((r) => [r.name, { kind: "raw", row: r }])]);
// The four first keys keep the labels they had on the Radio tab
const OLD_LABELS = {
	arsServer: ["editor.general.ars_server", "editor.general.ars_server_help"],
	ipGateway: ["editor.general.ip_gateway", "editor.general.ip_gateway_help"],
	callEndTone: ["editor.general.call_end_tone"], totWarnTone: ["editor.general.tot_warn_tone"],
	batteryTone: ["editor.general.battery_tone"], txDenyTone: ["editor.general.tx_deny_tone"],
};
// A setting's label, and its help (null without)
function labels(t, name) {
	const [label, help] = OLD_LABELS[name] ?? [`editor.set.${name}`, `editor.set.${name}.help`];
	const helpText = help ? t(help) : null;
	return [t(label), helpText && helpText !== help ? helpText : null];
}
// Controls whose choices the editor words differently from the row's values
const VIEW_VALUES = {
	replyWindow: [255, ...Array.from({ length: 31 }, (_, i) => i)],
	batterySaver: [0, 1, 2, 3],
	aprsPower: Array.from({ length: 16 }, (_, i) => i),
};
// A choice's words: the row's own option, else one the view makes
function optionText(t, name, v) {
	if (name === "replyWindow") return v === 255 ? t("editor.set.replyWindow.o255") : t("editor.set.seconds", { n: v });
	if (name === "batterySaver") return v ? t("editor.set.level", { n: v }) : t("editor.general.off");
	if (name === "aprsPower") return v ? t("editor.set.level", { n: v }) : t("editor.set.aprsPower.o0");
	if (name === "roamBeaconInterval") return v ? t("editor.set.seconds", { n: v }) : t("editor.none");
	const k = `editor.set.${name}.o${v}`, s = t(k);
	return s === k ? t("editor.set.value_n", { n: v }) : s;
}

// --- The parts of a row ---

let uid = 0;

// A three-state row: the "Radio's setting" box, the control, help and the row's error. ctrl: {el, id, read() ->
// {value} | {error}, enable(on)}. g holds the current value (null: absent)
function stateRow(ctx, name, ctrl, value, { note = null } = {}) {
	const { api, t, h } = ctx;
	const [label, help] = labels(t, name);
	const absent = value == null;
	const err = h("span", { class: "small ed-err", "aria-live": "polite" });
	const box = h("input", { type: "checkbox", id: `${ctrl.id}-radio`, checked: absent });
	const row = h("div", { class: `form-row set-row${absent ? " set-radio" : ""}`, "data-setting": name });
	const put = (v) => api.change(t("editor.undo.edit"), () => (api.model.general = { ...api.model.general, [name]: v }));
	const commit = () => {
		const r = ctrl.read();
		err.textContent = r.error ?? "";
		if (r.error) return;
		put(r.value);
	};
	box.addEventListener("change", () => {
		if (box.checked) return put(null);
		ctrl.enable(true);
		row.classList.remove("set-radio");
		commit();
	});
	ctrl.onCommit(commit);
	ctrl.enable(!absent);
	row.append(...[h("label", { for: ctrl.id }, label),
		h("div", { class: "set-line" },
			h("label", { class: "set-src", for: box.id }, box, " ", t("editor.set.radios")),
			ctrl.el),
		help ? h("span", { class: "small muted" }, help) : null,
		note ? h("span", { class: "small muted set-note" }, note) : null,
		err].filter(Boolean));
	return row;
}

// A control made of inputs: enable/disable them all; commit on change of any
function control(id, el, inputs, read) {
	return {
		id, el, read,
		enable: (on) => inputs.forEach((x) => (x.disabled = !on)),
		onCommit: (fn) => inputs.forEach((x) => x.addEventListener("change", fn)),
	};
}

function selectOf(h, id, choices, value) {
	const sel = h("select", { id }, ...choices.map(([v, text]) => h("option", { value: String(v) }, text)));
	sel.value = String(value);
	return sel;
}

// A scalar key's control, holding value (or a starting value when the key is absent)
function keyControl(ctx, name, row, value) {
	const { t, h } = ctx;
	const id = `set-${name}-${++uid}`;
	const start = value ?? (row.type === "bool" ? false : row.values ? row.values[0] : VIEW_VALUES[name]?.[0] ?? Math.max(row.min, Math.min(row.max, 0)));
	if (row.type === "bool") {
		const sel = selectOf(h, id, [[1, t("editor.general.on")], [0, t("editor.general.off")]], start ? 1 : 0);
		return control(id, sel, [sel], () => ({ value: sel.value === "1" }));
	}
	if (row.type === "id") {
		const input = h("input", { type: "text", id, value: String(start), inputmode: "numeric", size: 9, spellcheck: "false" });
		return control(id, input, [input], () => {
			const r = parseAreaKey(row, input.value, t);
			return r.value === null ? { error: t("editor.err.range", { min: row.min, max: row.max }) } : r;
		});
	}
	const values = row.values ?? VIEW_VALUES[name];
	if (values && PROVISIONAL[name] !== "number") {
		const choices = values.map((v) => [v, optionText(t, name, v)]);
		if (!values.includes(start)) choices.push([start, t("editor.set.value_n", { n: start })]);
		if (name === "language") {
			const off = ctx.build?.off;
			for (const c of choices) if (off?.has(LANG_PACK[c[0]])) c[1] = t("editor.set.lang_missing", { name: c[1] });
		}
		const sel = selectOf(h, id, choices, start);
		return control(id, sel, [sel], () => ({ value: Number(sel.value) }));
	}
	const step = row.step ?? 1;
	const check = (n) => Number.isInteger(n) && keyValid(row, n) && (n - row.min) % step === 0 ? { value: n }
		: { error: step > 1 ? t("editor.set.err_step", { min: row.min, max: row.max, step }) : t("editor.err.range", { min: row.min, max: row.max }) };
	if ((row.max - row.min) / step <= 30) {
		// a slider and the number it stands at
		const range = h("input", { type: "range", id, min: row.min, max: row.max, step, value: String(start) });
		const out = h("output", { for: id, class: "set-out" }, String(start));
		range.addEventListener("input", () => (out.textContent = range.value));
		return control(id, h("span", { class: "set-range" }, range, out), [range], () => check(Number(range.value)));
	}
	const input = h("input", { type: "number", id, min: row.min, max: row.max, step, value: String(start), inputmode: "numeric" });
	return control(id, input, [input], () => check(Number(input.value)));
}

// SmartBeaconing's starting values when the codeplug has no 0xD970: Kenwood's (TM-D710, TH-D72), as the firmware's
const SMART_DEFAULTS = { lowMph: 5, highMph: 70, slowS: 1800, fastS: 120, turnDeg: 28, slope10DegMph: 26, turnS: 30 };

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0").toUpperCase()).join(" ");

// A field record's control
function recordControl(ctx, name, row, value) {
	const { t, h, api } = ctx;
	const id = `set-${name}-${++uid}`;
	const v = value ?? Object.fromEntries(row.fields.map((f) => [f.name, 0]));
	const sub = (key) => t(`editor.set.${name}.${key}`);
	const wrap = (...parts) => h("span", { class: "set-fields" }, ...parts);
	const lab = (forId, text) => h("label", { for: forId, class: "small" }, text);
	const range = (f) => t("editor.err.range", { min: row.fields.find((x) => x.name === f).min, max: row.fields.find((x) => x.name === f).max });
	const whole = (r) => (r.error ? r : row.check && !row.check(r.value) ? { error: t(`editor.set.${name}.err`) } : r);
	switch (name) {
	case "fmMdcId": {
		const when = selectOf(h, id, [0, 1, 2, 3].map((n) => [n, sub(`when.o${n}`)]), v.when);
		const unit = h("input", { type: "text", id: `${id}-id`, value: v.id.toString(16).toUpperCase().padStart(4, "0"), size: 5, maxlength: 4, spellcheck: "false" });
		return control(id, wrap(when, lab(unit.id, sub("id")), unit), [when, unit], () => {
			const n = /^[0-9a-f]{1,4}$/i.test(unit.value.trim()) ? parseInt(unit.value.trim(), 16) : NaN;
			return Number.isInteger(n) ? { value: { when: Number(when.value), id: n } } : { error: t("editor.set.fmMdcId.err") };
		});
	}
	case "defaultPrivacy": {
		const type = selectOf(h, id, [0, 1, 2].map((n) => [n, sub(`type.o${n}`)]), v.type);
		const key = h("input", { type: "password", id: `${id}-key`, value: String(v.key), size: 7, inputmode: "numeric", autocomplete: "off", spellcheck: "false" });
		return control(id, wrap(type, lab(key.id, sub("key")), key), [type, key], () => {
			const n = Number(key.value.trim());
			if (!Number.isInteger(n) || n < 0 || n > 0xFFFF) return { error: range("key") };
			return whole({ value: { type: Number(type.value), key: n } });
		});
	}
	case "fixedPosition": {
		const deg = (n) => (n / 1e7).toFixed(7).replace(/\.?0+$/, "");
		const lat = h("input", { type: "text", id, value: deg(v.lat), size: 11, inputmode: "decimal", spellcheck: "false", autocomplete: "off" });
		const lon = h("input", { type: "text", id: `${id}-lon`, value: deg(v.lon), size: 12, inputmode: "decimal", spellcheck: "false", autocomplete: "off" });
		const grid = h("output", { class: "small muted" }, value ? t("editor.set.fixedPosition.grid", { grid: maidenhead(v.lat / 1e7, v.lon / 1e7) }) : "");
		return control(id, wrap(lab(id, sub("lat")), lat, lab(lon.id, sub("lon")), lon, grid), [lat, lon], () => {
			const a = Number(lat.value.trim()), b = Number(lon.value.trim());
			if (!(lat.value.trim() && lon.value.trim() && Math.abs(a) <= 90 && Math.abs(b) <= 180)) return { error: t("editor.set.fixedPosition.err") };
			return { value: { lat: Math.round(a * 1e7), lon: Math.round(b * 1e7) } };
		});
	}
	case "scanLimits": {
		const mhz = (hz) => (hz ? (hz / 1e6).toFixed(5).replace(/\.?0+$/, "") : "");
		const lo = h("input", { type: "text", id, value: mhz(v.lo), size: 10, inputmode: "decimal", placeholder: sub("edge"), spellcheck: "false" });
		const hi = h("input", { type: "text", id: `${id}-hi`, value: mhz(v.hi), size: 10, inputmode: "decimal", placeholder: sub("edge"), spellcheck: "false" });
		const hz = (s) => (s.trim() === "" ? 0 : /^\d+(\.\d+)?$/.test(s.trim()) ? Math.round(Number(s.trim()) * 1e6) : NaN);
		return control(id, wrap(lab(id, sub("lo")), lo, lab(hi.id, sub("hi")), hi), [lo, hi], () => {
			const a = hz(lo.value), b = hz(hi.value);
			if (!Number.isInteger(a) || !Number.isInteger(b) || a > 0xFFFFFFFF || b > 0xFFFFFFFF) return { error: t("editor.err.bad_freq") };
			return whole({ value: { lo: a, hi: b } });
		});
	}
	case "aprsMore": {
		const bits = [0, 1, 2, 3, 4, 5, 6, 7].map((b) => {
			const box = h("input", { type: "checkbox", id: `${id}-b${b}` });
			box.checked = !!(v.flags & (1 << b));
			return [box, h("label", { for: box.id, class: "small set-check" }, box, " ", sub(`f${b}`))];
		});
		const num = (key, val, size) => h("input", { type: "text", id: `${id}-${key}`, value: String(val), size, inputmode: "numeric", spellcheck: "false" });
		const chr = (key, c) => h("input", { type: "text", id: `${id}-${key}`, value: c >= 33 && c <= 126 ? String.fromCharCode(c) : "", size: 2, maxlength: 1, spellcheck: "false" });
		const dest = num("dest", v.dest, 9), dist = num("dist", v.distance, 6), afsk = num("afsk", v.afsk, 4);
		const delay = num("delay", v.txDelay * 10, 5);
		const table = chr("tab", v.symTable || 47), code = chr("code", v.symCode || 62);
		const picker = aprsSymbolPicker(ctx, id, table, code);
		const amb = selectOf(h, `${id}-amb`, [0, 1, 2, 3, 4].map((n) => [n, sub(`amb.o${n}`)]), v.ambiguity);
		const alt = h("input", { type: "text", id: `${id}-alt`, value: v.altitude === -32768 ? "" : String(v.altitude), size: 7, inputmode: "numeric", placeholder: sub("alt_none"), spellcheck: "false" });
		const freq = h("input", { type: "text", id: `${id}-freq`, value: v.freq ? (v.freq / 1e6).toFixed(5).replace(/\.?0+$/, "") : "", size: 10, inputmode: "decimal", spellcheck: "false" });
		const box = h("span", { class: "set-fields set-aprs" }, ...bits.map((b) => b[1]),
			lab(dest.id, sub("dest")), dest, lab(dist.id, sub("distance")), dist, lab(picker.inputs[0].id, sub("symbol")), picker.el,
			h("span", { class: "aprs-codes", title: t("editor.aprs.table_code.help") }, lab(table.id, t("editor.aprs.table_code")), table, code),
			lab(afsk.id, sub("afsk")), afsk, lab(delay.id, sub("delay")), delay, lab(amb.id, sub("ambiguity")), amb,
			lab(alt.id, sub("alt")), alt, lab(freq.id, sub("freq")), freq);
		const int = (el, lo, hi) => { const n = Number(el.value.trim() || 0); return Number.isInteger(n) && n >= lo && n <= hi ? n : NaN; };
		return control(id, box, [...bits.map((b) => b[0]), dest, dist, table, code, ...picker.inputs, afsk, delay, amb, alt, freq], () => {
			const r = {
				flags: bits.reduce((f, [b], i) => f | (b.checked ? 1 << i : 0), 0),
				dest: int(dest, 0, row.fields[1].max), distance: int(dist, 0, 0xFFFF),
				symTable: table.value.length === 1 ? table.value.charCodeAt(0) : NaN, symCode: code.value.length === 1 ? code.value.charCodeAt(0) : NaN,
				afsk: int(afsk, 0, 100), txDelay: Math.round(int(delay, 0, 2550) / 10), ambiguity: Number(amb.value),
				altitude: alt.value.trim() === "" ? -32768 : int(alt, -32767, 32767),
				freq: freq.value.trim() === "" ? 0 : /^\d+(\.\d+)?$/.test(freq.value.trim()) ? Math.round(Number(freq.value.trim()) * 1e6) : NaN,
			};
			const bad = Object.entries(r).find(([k, x]) => !Number.isInteger(x) || x < row.fields.find((f) => f.name === k).min || x > row.fields.find((f) => f.name === k).max);
			return bad ? { error: t("editor.set.aprsMore.err") } : { value: r };
		});
	}
	case "aprsSmart": {
		// Kenwood's units throughout: whole mph (the km/h beside it is only shown), minutes for the slow rate, seconds
		const kmh = (mph) => t("editor.set.aprsSmart.kmh", { n: Math.round(mph * 1.609344) });
		const sb = value ?? SMART_DEFAULTS;
		const num = (key, val, size) => h("input", { type: "text", id: `${id}-${key}`, value: String(val), size, inputmode: "numeric", spellcheck: "false" });
		const low = num("low", sb.lowMph, 3), high = num("high", sb.highMph, 3);
		const slow = num("slow", +(sb.slowS / 60).toFixed(2), 5), fast = num("fast", sb.fastS, 4);
		const angle = num("angle", sb.turnDeg, 3), slope = num("slope", sb.slope10DegMph, 4), turn = num("turn", sb.turnS, 4);
		const lowKmh = h("output", { for: low.id, class: "small muted" }, kmh(sb.lowMph));
		const highKmh = h("output", { for: high.id, class: "small muted" }, kmh(sb.highMph));
		for (const [box, out] of [[low, lowKmh], [high, highKmh]]) {
			box.addEventListener("input", () => {
				const n = Number(box.value.trim());
				out.textContent = Number.isFinite(n) && n > 0 ? kmh(n) : "";
			});
		}
		const box = h("span", { class: "set-fields set-aprs" },
			lab(low.id, sub("low")), low, lowKmh, lab(high.id, sub("high")), high, highKmh,
			lab(slow.id, sub("slow")), slow, lab(fast.id, sub("fast")), fast,
			lab(angle.id, sub("angle")), angle, lab(slope.id, sub("slope")), slope, lab(turn.id, sub("turn")), turn);
		const int = (el) => { const n = Number(el.value.trim()); return el.value.trim() && Number.isInteger(n) ? n : NaN; };
		return control(id, box, [low, high, slow, fast, angle, slope, turn], () => {
			const minutes = Number(slow.value.trim());
			const r = {
				lowMph: int(low), highMph: int(high), slowS: slow.value.trim() && Number.isFinite(minutes) ? Math.round(minutes * 60) : NaN,
				fastS: int(fast), turnDeg: int(angle), slope10DegMph: int(slope), turnS: int(turn),
			};
			const bad = Object.entries(r).find(([k, x]) => !Number.isInteger(x) || x < row.fields.find((f) => f.name === k).min || x > row.fields.find((f) => f.name === k).max);
			return bad ? { error: t("editor.set.aprsSmart.err") } : whole({ value: r });
		});
	}
	case "crashReport": {
		const mode = selectOf(h, id, [0, 1, 2].map((n) => [n, sub(`mode.o${n}`)]), v.mode);
		const list = [[0, sub("none")], ...[...api.model.contacts].sort((a, b) => a.number - b.number).map((c) => [c.number, `${c.number} · ${c.name}`])];
		if (!list.some(([n]) => n === v.contact)) list.push([v.contact, `#${v.contact}`]);
		const contact = selectOf(h, `${id}-c`, list, v.contact);
		return control(id, wrap(mode, lab(contact.id, sub("contact")), contact), [mode, contact],
			() => ({ value: { mode: Number(mode.value), contact: Number(contact.value) } }));
	}
	}
	return null;
}

// The stored bytes of a record whose layout the firmware settles later, in hex
function rawControl(ctx, name, row, value) {
	const { t, h } = ctx;
	const id = `set-${name}-${++uid}`;
	const area = h("textarea", { id, rows: 2, cols: 48, spellcheck: "false", class: "set-hex" }, value ? hex(value) : "");
	return control(id, area, [area], () => {
		const s = area.value.replace(/[\s:-]/g, "");
		if (!/^([0-9a-f]{2})*$/i.test(s) || s.length / 2 > row.maxLen) return { error: t("editor.set.err_hex", { n: row.maxLen }) };
		return { value: Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16)) };
	});
}

// Roaming zones: a box per zone, by the slot it is written to. The key's three states as every row's; the zones' boxes
// edit the zones (zone.roam), which the settings area's bitmask follows
function roamZonesRow(ctx, value) {
	const { t, h, api } = ctx;
	const id = `set-roamZones-${++uid}`;
	const zones = api.model.zones;
	const boxes = zones.map((z, i) => {
		const b = h("input", { type: "checkbox", id: `${id}-${i}`, checked: !!z.roam });
		b.addEventListener("change", () => api.change(t("editor.undo.edit"), () => (z.roam = b.checked)));
		return h("label", { for: b.id, class: "set-zone" }, b, " ", z.name);
	});
	const el = zones.length ? h("div", { class: "set-zones" }, ...boxes) : h("span", { class: "small muted" }, t("editor.set.roamZones.no_zones"));
	const inputs = boxes.map((l) => l.querySelector("input"));
	return stateRow(ctx, "roamZones", {
		id: inputs[0]?.id ?? id, el,
		read: () => ({ value: value ?? new Uint8Array(ROAM_BYTES) }),
		enable: (on) => inputs.forEach((x) => (x.disabled = !on)),
		onCommit: () => {},
	}, value);
}

// A setting's row: its control in the three-state pattern; null when the radio's build lacks it and the codeplug
// doesn't set it
export function settingRow(ctx, name) {
	const { t } = ctx;
	const r = ROWS.get(name);
	if (!r) return null;
	const value = ctx.model.general[name] ?? null;
	const feature = SETTING_FEATURE[name];
	const missing = ctx.build && feature && !ctx.build.have.has(feature);
	if (missing && value == null) return null;
	const notes = [];
	if (missing) notes.push(t("editor.set.not_in_radio"));
	if (PROVISIONAL[name]) notes.push(t("editor.set.provisional"));
	const note = notes.join(" ") || null;
	if (name === "roamZones") return roamZonesRow(ctx, value);
	const ctrl = r.kind === "key" ? keyControl(ctx, name, r.row, value) : r.kind === "record" ? recordControl(ctx, name, r.row, value) : rawControl(ctx, name, r.row, value);
	return stateRow(ctx, name, ctrl, value, { note });
}

// The Maidenhead locator of a position (6 characters), worked out here: the position never leaves the page
export function maidenhead(lat, lon) {
	const x = Math.min(Math.max(lon + 180, 0), 359.999999), y = Math.min(Math.max(lat + 90, 0), 179.999999);
	const A = (n) => String.fromCharCode(65 + n), a = (n) => String.fromCharCode(97 + n);
	return A(Math.floor(x / 20)) + A(Math.floor(y / 10)) + Math.floor((x % 20) / 2) + Math.floor(y % 10)
		+ a(Math.floor((x % 2) * 12)) + a(Math.floor((y % 1) * 24));
}

// --- Parts that aren't settings keys ---

// Group and private call hang times (the general record, 0.5 s units), in seconds
export function hangTimeRows(ctx) {
	const { t, h, api } = ctx;
	return ["groupHang", "privateHang"].map((key) => {
		const id = `set-${key}`;
		const g = api.model.general;
		const input = h("input", { type: "number", id, min: 0, max: 127.5, step: 0.5, value: String((g[key] ?? 0) / 2), inputmode: "decimal" });
		const err = h("span", { class: "small ed-err" });
		input.addEventListener("change", () => {
			const n = Number(input.value) * 2;
			if (!Number.isInteger(n) || n < 0 || n > 255) {
				err.textContent = t("editor.set.hang_err");
				return;
			}
			err.textContent = "";
			api.change(t("editor.undo.edit"), () => (api.model.general = { ...api.model.general, [key]: n }));
		});
		return h("div", { class: "form-row" }, h("label", { for: id }, t(`editor.general.${key === "groupHang" ? "group_hang" : "private_hang"}`)),
			h("span", { class: "set-range" }, input, " ", t("editor.set.seconds_unit")), h("span", { class: "small muted" }, t("editor.set.hang_help")), err);
	});
}

// The side keys: a press and a long press list for each DM-32UV key, Default spelled out as what it does there
export function keyAssignPart(ctx) {
	const { t, h, api } = ctx;
	const assign = api.model.general.keyAssign ?? {};
	const have = ctx.build?.have;
	const rows = DM32_KEYS.map((k) => {
		const cur = assign[k.token] ?? { press: 0, hold: 0 };
		const cell = (hold) => {
			const now = cur[hold ? "hold" : "press"];
			const fns = KEY_FNS.filter((f) => f.fn === now || (keyFnAllowed(f.fn, hold, k.home) && (!f.feature || !have || have.has(f.feature))));
			const id = `keys-${k.token}-${hold ? "hold" : "press"}`;
			const sel = h("select", { id, "aria-label": `${t(`editor.keys_hw.${k.token}`)} · ${t(hold ? "editor.keys_hw.hold" : "editor.keys_hw.press")}` },
				...fns.map((f) => h("option", { value: String(f.fn) }, f.fn === 0
					? t("editor.keys_fn.default", { what: t(`editor.keys_fn.means.${defaultMeaning(k, hold, cur.press)}`) })
					: t(`editor.keys_fn.${f.token}`))));
			sel.value = String(now);
			sel.addEventListener("change", () => api.change(t("editor.undo.edit"), () => {
				const g = api.model.general;
				const was = g.keyAssign ?? {};
				api.model.general = { ...g, keyAssign: { ...was, [k.token]: { ...(was[k.token] ?? { press: 0, hold: 0 }), [hold ? "hold" : "press"]: Number(sel.value) } } };
			}));
			return h("td", {}, sel);
		};
		return h("tr", {}, h("th", { scope: "row" }, t(`editor.keys_hw.${k.token}`)), cell(false), cell(true));
	});
	return [
		h("p", { class: "small muted form-note" }, t("editor.keys_hw.help")),
		h("div", { class: "table-wrap form-note set-keys" }, h("table", { class: "data" },
			h("thead", {}, h("tr", {}, h("th", { scope: "col" }, t("editor.keys_hw.key")), h("th", { scope: "col" }, t("editor.keys_hw.press")),
				h("th", { scope: "col" }, t("editor.keys_hw.hold")))),
			h("tbody", {}, ...rows))),
	];
}

// The D-STAR TX message (key 0x0A00 + 9): the radio's own setting is the key, so empty sends none
export function dstarMessageRow(ctx) {
	const { t, h, api } = ctx;
	if (ctx.build && !ctx.build.have.has("DSTAR") && !api.model.modeSettings?.[9]?.message) return null;
	const now = api.model.modeSettings?.[9]?.message ?? "";
	const id = "set-dstarMessage";
	const input = h("input", { type: "text", id, value: now, maxlength: DSTAR_MESSAGE_CHARS, size: DSTAR_MESSAGE_CHARS + 2, spellcheck: "false" });
	const err = h("span", { class: "small ed-err" });
	input.addEventListener("change", () => {
		const v = input.value.replace(/\s+$/, "");
		if (!dstarMessageOk(v)) {
			err.textContent = t("editor.problem.dstar_message");
			return;
		}
		err.textContent = "";
		api.change(t("editor.undo.edit"), () => (api.model.modeSettings = { ...api.model.modeSettings, 9: { ...(api.model.modeSettings?.[9] ?? {}), message: v } }));
	});
	return h("div", { class: "form-row" }, h("label", { for: id }, t("editor.dstar.message")), input,
		h("span", { class: "small muted" }, t("editor.dstar.message_help")), err);
}

// --- The area ---

// The Settings area: the sub-tab bar and the current sub-tab. ctx: {api, t, h, model, build, tab, setTab, parts: {name:
// () => node or [nodes]}}
export function settingsArea(ctx) {
	const { t, h } = ctx;
	const current = SETTINGS_TABS.find((x) => x.id === ctx.tab) ?? SETTINGS_TABS[0];
	const bar = h("nav", { class: "ed-subtabs", role: "tablist", "aria-label": t("editor.tab.settings") },
		...SETTINGS_TABS.map((x) => h("button", { type: "button", role: "tab", "aria-selected": String(x === current), onclick: () => ctx.setTab(x.id) },
			t(`editor.set.tab.${x.id}`))));
	const part = (name) => {
		if (name === "@hangTimes") return hangTimeRows(ctx);
		if (name === "@keyAssign") return keyAssignPart(ctx);
		if (name === "@dstarMessage") return dstarMessageRow(ctx);
		const p = ctx.parts[name.slice(1)];
		return p ? p() : null;
	};
	const sections = current.sections.map(([id, ...rows]) => {
		const items = rows.flatMap((r) => [r.startsWith("@") ? part(r) : settingRow(ctx, r)].flat()).filter(Boolean);
		if (!items.length) return null;
		// a part that brings its own layout (the signaling tones, the keyring, the radio's details) stands alone
		// (the first two with their own heading)
		const own = rows.length === 1 && ["@signaling", "@keyring", "@connected"].includes(rows[0]);
		return h("section", { class: "set-section" }, rows[0] === "@signaling" || rows[0] === "@keyring" ? null : h("h3", {}, t(`editor.set.sec.${id}`)),
			own ? h("div", {}, ...items) : h("div", { class: "form-grid set-grid" }, ...items));
	}).filter(Boolean);
	return h("div", { class: "ed-radio-form set-area" }, bar,
		h("p", { class: "small muted" }, t("editor.set.intro")),
		...(sections.length ? sections : [h("p", { class: "muted" }, t("editor.set.none_here"))]));
}
