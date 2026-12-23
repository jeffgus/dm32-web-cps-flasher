// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The RadioFoundry Authors
// The codeplug settings area (docs/spec/codeplug-settings.md): keyed values in one 4 KB sector of the EEPROM image,
// for settings the open-firmware layout has no field for. Entries are {key, value: Uint8Array}, in the area's order.
// A writer keeps the keys it doesn't know byte for byte and never writes over an area of a version it doesn't know.

import { EE } from "./image.js?v=c16ffd9bbf";
import { crc32 } from "../flasher/bytes.js?v=c16ffd9bbf";

export const KV_ADDR = EE + 0x0E000;
export const KV_SIZE = 0x1000;
export const KV_VERSION = 1;
export const KV_HDR = 16;	// the header length this version writes
const MAGIC = [0x52, 0x46, 0x4B, 0x56];	// "RFKV"

// The highest DMR ID a key may hold (CODEPLUG_DMR_ID_MAX); above it the key reads as absent
export const ID_MAX = 16776415;

// The scalar keys the editor knows (3), one row each: the codeplug model's field, the key, its type (3.1: uint, int,
// bool, enum or id), the bytes a writer stores and the setting's range. A key's meaning never changes. A new key is
// a row here, a row in the spec's table and a field in Settings; decoding, encoding and validation follow the row
export const KEYS = [
	{ name: "arsServer", key: 0x0001, type: "id", size: 4, min: 0, max: ID_MAX },
	{ name: "ipGateway", key: 0x0002, type: "id", size: 4, min: 0, max: ID_MAX },
	{ name: "callEndTone", key: 0x0003, type: "bool", size: 1, min: 0, max: 1 },
	{ name: "totWarnTone", key: 0x0004, type: "bool", size: 1, min: 0, max: 1 },
	{ name: "batteryTone", key: 0x0005, type: "bool", size: 1, min: 0, max: 1 },
	{ name: "txDenyTone", key: 0x0006, type: "bool", size: 1, min: 0, max: 1 },
	// The radio's own settings (DM32-nxdn-p25 docs/plans/settings-keys.json; private range 0xD900-0xD9FF): each key
	// overrides the radio's copy while present, and the radio's menu writes it back. values: an enum's choices (a stored
	// value in range but not among them is kept and shown as it is); step: what the editor offers between min and max
	...[
		["keyBeep", 0xD900, "bool"],
		["beepLevel", 0xD901, "uint", 1, 0, 10],
		["talkPermit", 0xD902, "enum", 1, 0, 3, [0, 1, 2, 3]],
		["scanStopTone", 0xD903, "bool"],
		["emergencyTone", 0xD904, "bool"],
		["messageTone", 0xD905, "bool"],
		["fmRoger", 0xD906, "enum", 1, 0, 2, [0, 1, 2]],
		["dmrReleaseBeep", 0xD908, "bool"],
		["digitalRxLevel", 0xD909, "enum", 1, 0, 7, [0, 1, 2, 3, 4, 5, 6, 7]],
		["digitalBass", 0xD90A, "int", 1, -12, 12, null, 3],
		["digitalTreble", 0xD90B, "int", 1, -12, 12, null, 3],
		["brightness", 0xD910, "uint", 1, 10, 100, null, 10],
		["backlight", 0xD911, "enum", 1, 0, 9, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]],
		["theme", 0xD912, "enum", 1, 0, 4, [0, 1, 2, 3, 4]],
		["highlight", 0xD913, "enum", 1, 0, 7, [0, 1, 2, 3, 4, 5, 6, 7]],
		["statusBar", 0xD914, "enum", 1, 0, 1, [0, 1]],
		["largeText", 0xD915, "bool"],
		["hintRow", 0xD916, "bool"],
		["tgNameFirst", 0xD917, "bool"],
		["visualStyle", 0xD918, "enum", 1, 0, 3, [0, 1, 2, 3]],
		["largeChannelName", 0xD919, "bool"],
		["statusLeds", 0xD91A, "enum", 1, 0, 2, [0, 1, 2]],
		["zoneNameHome", 0xD91B, "bool"],
		["homeTextColor", 0xD91C, "enum", 1, 0, 7, [0, 1, 2, 3, 4, 5, 6, 7]],
		["hideSecondPane", 0xD91D, "bool"],
		["scanNumber", 0xD91E, "bool"],
		["units", 0xD91F, "enum", 1, 0, 1, [0, 1]],
		["language", 0xD920, "enum", 1, 0, 4, [0, 1, 2, 3, 4]],
		["batteryStyle", 0xD921, "enum", 1, 0, 2, [0, 1, 2]],
		// 0-30 s, or 255: the codeplug's hang time
		["replyWindow", 0xD930, "uint", 1, 0, 255],
		["txTimeout", 0xD931, "enum", 2, 0, 600, [0, 30, 60, 120, 180, 300, 600]],
		["defaultSquelch", 0xD932, "uint", 1, 0, 9],
		["vfoStep", 0xD933, "enum", 4, 0, 100000, [0, 2500, 5000, 6250, 8330, 10000, 12500, 20000, 25000, 50000, 100000]],
		["broadcastStep", 0xD934, "enum", 1, 0, 1, [0, 1]],
		["micGain", 0xD935, "uint", 1, 0, 10],
		["micAgc", 0xD936, "bool"],
		["micNoiseReduction", 0xD937, "bool"],
		["hearAllDefault", 0xD938, "bool"],
		["showTalkerAlias", 0xD939, "bool"],
		["dualTalkBack", 0xD93A, "bool"],
		["dualDelay", 0xD93B, "enum", 2, 500, 5000, [500, 1000, 1500, 2000, 3000, 5000]],
		["sfrReceive", 0xD93C, "enum", 1, 0, 2, [0, 1, 2]],
		["sfrCwId", 0xD93D, "enum", 1, 0, 30, [0, 5, 10, 15, 30]],
		["voxLevel", 0xD93E, "uint", 1, 1, 10],
		["voxDelay", 0xD93F, "uint", 2, 0, 5000, null, 100],
		["vox", 0xD940, "enum", 1, 0, 2, [0, 1, 2]],
		["dstarTxTone", 0xD941, "enum", 1, 0, 2, [0, 1, 2]],
		["totWarning", 0xD942, "uint", 1, 0, 60],
		// 0 off, 1 a carrier, 2 a carrier without the channel's RX tone (radio_bcl_t)
		["busyLockout", 0xD943, "enum", 1, 0, 2, [0, 1, 2]],
		["txInhibit", 0xD944, "bool"],
		["gps", 0xD960, "bool"],
		["positionFormat", 0xD961, "enum", 1, 0, 4, [0, 1, 2, 3, 4]],
		["answerLocation", 0xD962, "bool"],
		["positionSource", 0xD963, "enum", 1, 0, 3, [0, 1, 2, 3]],
		["positionInCalls", 0xD965, "bool"],
		["aprsBeacons", 0xD968, "bool"],
		["aprsFrequency", 0xD969, "enum", 1, 0, 7, [0, 1, 2, 3, 4, 5, 6, 7]],
		["aprsPower", 0xD96A, "uint", 1, 0, 15],
		["aprsInterval", 0xD96B, "enum", 1, 0, 30, [0, 1, 2, 5, 10, 30]],
		["aprsSmartBeaconing", 0xD96C, "bool"],
		["aprsSendVia", 0xD96D, "enum", 1, 0, 2, [0, 1, 2]],
		["aprsKiss", 0xD96E, "bool"],
		["answerRadioCheck", 0xD980, "bool"],
		["answerCallAlert", 0xD981, "bool"],
		["messageFormat", 0xD982, "enum", 1, 0, 2, [0, 1, 2]],
		["batterySaver", 0xD990, "uint", 1, 0, 3],
		["batterySaverIdle", 0xD991, "uint", 2, 0, 3600],
		["autoPowerOff", 0xD992, "enum", 1, 0, 120, [0, 30, 60, 120]],
		["lowBatteryWarning", 0xD993, "uint", 1, 5, 30, null, 5],
		["batteryOff", 0xD994, "uint", 2, 0, 3600],
		["longPress", 0xD9A0, "uint", 2, 400, 1200, null, 100],
		["keyRepeat", 0xD9A1, "uint", 2, 60, 300, null, 20],
		["upDownHome", 0xD9A2, "enum", 1, 0, 2, [0, 1, 2]],
		["autoLock", 0xD9A3, "enum", 2, 0, 300, [0, 30, 60, 300]],
		["pttLocked", 0xD9A4, "bool"],
		["zoneDwell", 0xD9B1, "enum", 2, 25, 500, [25, 50, 75, 100, 150, 250, 500]],
		["resumeAfterCall", 0xD9B2, "enum", 2, 0, 10000, [0, 500, 1000, 2000, 3000, 5000, 10000]],
		// provisional: the firmware lists its values
		// scan_resume_t: after the hold time, when the signal ends, stop on a signal
		["scanResume", 0xD9B3, "enum", 1, 0, 2, [0, 1, 2]],
		["scanHold", 0xD9B4, "uint", 1, 0, 255],
		["vfoScanDwell", 0xD9B5, "uint", 2, 0, 5000],
		// provisional: the firmware defines it
		// a bool on the radio: zone scan revisits the start channel between the others
		["scanPriority", 0xD9B6, "uint", 1, 0, 1, [0, 1]],
		["roamSurvey", 0xD9C0, "enum", 1, 0, 2, [0, 1, 2]],
		// provisional: the radio's list
		// seconds, 0 none; Tools > Roaming's list (the radio takes 10-600, raising 1-9 to 10)
		["roamBeaconInterval", 0xD9C1, "uint", 2, 0, 600, [0, 10, 15, 20, 30, 60, 120, 300, 600]],
		["roamBeaconLength", 0xD9C2, "uint", 1, 1, 10],
		["roamProbe", 0xD9C3, "bool"],
		["roamRssi", 0xD9C4, "int", 1, -128, 0],
		["roamHysteresis", 0xD9C5, "uint", 1, 0, 30],
		["roamCheck", 0xD9C6, "uint", 2, 0, 3600],
		["rptBeacon", 0xD9C7, "bool"],
		["rxPastBands", 0xD9D1, "bool"],
	].map(([name, key, type, size = 1, min = 0, max = 1, values = null, step = null]) =>
		({ name, key, type, size, min, max, ...(values ? { values } : {}), ...(step ? { step } : {}) })),
];
export const KEY = Object.fromEntries(KEYS.map((k) => [k.name, k.key]));

// The record keys the editor knows (3.2): one per signaling tone event (Settings > Signaling tones), 32 bytes each: the
// outputs for DMR and FM (0 the radio's own sound, 1 off, 2 speaker, 3 on air, 4 both), then ten frequencies (u16) and ten
// lengths in 10 ms units; the first five of each come first, as the first version's 17 byte record had them, and the
// other five follow. In the model a record is {dmr, fm, hz: [10], ms: [10]}, the lengths in ms (0 ends the chain);
// null is an absent key. air: the event has an on-air copy (the end of a reception has none); fmAir: and FM sends it
export const SIG_STEPS = 10;
export const SIG_BASE = 5;	// the steps laid out as the first version's record had them
export const SIG_HZ_MAX = 3400;
export const SIG_HZ_UNIT = 10;	// frequencies are multiples of this
export const SIG_MS_MAX = 900;	// a step's length, and the chain's total: the radio cuts it to this
export const SIG_REC_LEN = 2 + 3 * SIG_STEPS;
// Byte offsets of step i's frequency and length in a record
const recHz = (i) => i < SIG_BASE ? 2 + 2 * i : 2 + 3 * SIG_BASE + 2 * (i - SIG_BASE);
const recMs = (i) => i < SIG_BASE ? 2 + 2 * SIG_BASE + i : 2 + 3 * SIG_BASE + 2 * (SIG_STEPS - SIG_BASE) + (i - SIG_BASE);
export const RECORD_KEYS = [
	{ name: "sigBegin", key: 0x0007, type: "record", air: true, fmAir: true },
	{ name: "sigEnd", key: 0x0008, type: "record", air: true, fmAir: true },
	{ name: "sigIdle", key: 0x0009, type: "record", air: false, fmAir: false },
];
const SCALAR_MAX = 8;	// a scalar's widest value

// The settings records with a layout of fields (settings-keys.json "record" rows): each field an integer of size
// bytes, little endian, at offset; signed fields two's complement. In the model a record is {field: value}; null is an
// absent key. A shorter stored value reads with the missing fields zero, a longer one (a later version's) from the
// front, and a writer keeps the bytes after the layout. check: what the fields must hold together. secret: left out of
// an export without keys; private: the export offers to leave it out
export const FIELD_RECORDS = [
	{ name: "fmMdcId", key: 0xD907, size: 3, fields: [
		{ name: "when", offset: 0, size: 1, min: 0, max: 3 },
		{ name: "id", offset: 1, size: 2, min: 0, max: 0xFFFF }] },
	// Basic Privacy: 1 Motorola (keys 1-255), 2 Anytone (16-bit); 0 off
	{ name: "defaultPrivacy", key: 0xD950, size: 3, secret: true, fields: [
		{ name: "type", offset: 0, size: 1, min: 0, max: 2 },
		{ name: "key", offset: 1, size: 2, min: 0, max: 0xFFFF }],
	check: (r) => r.type !== 1 || (r.key >= 1 && r.key <= 255) },
	// 1e-7 degree units
	{ name: "fixedPosition", key: 0xD964, size: 8, private: true, fields: [
		{ name: "lat", offset: 0, size: 4, signed: true, min: -900000000, max: 900000000 },
		{ name: "lon", offset: 4, size: 4, signed: true, min: -1800000000, max: 1800000000 }] },
	// Hz, 0 the band edge
	{ name: "scanLimits", key: 0xD9B0, size: 8, fields: [
		{ name: "lo", offset: 0, size: 4, min: 0, max: 0xFFFFFFFF },
		{ name: "hi", offset: 4, size: 4, min: 0, max: 0xFFFFFFFF }],
	check: (r) => !r.lo || !r.hi || r.lo < r.hi },
	// The APRS settings with no radio row (settings-keys.md): taken only whole
	{ name: "aprsMore", key: 0xD96F, size: 18, fields: [
		{ name: "flags", offset: 0, size: 1, min: 0, max: 255 },
		{ name: "dest", offset: 1, size: 4, min: 0, max: ID_MAX },
		{ name: "distance", offset: 5, size: 2, min: 0, max: 0xFFFF },
		{ name: "symTable", offset: 7, size: 1, min: 33, max: 126 },
		{ name: "symCode", offset: 8, size: 1, min: 33, max: 126 },
		{ name: "afsk", offset: 9, size: 1, min: 0, max: 100 },
		{ name: "txDelay", offset: 10, size: 1, min: 0, max: 255 },
		{ name: "ambiguity", offset: 11, size: 1, min: 0, max: 4 },
		{ name: "altitude", offset: 12, size: 2, signed: true, min: -32768, max: 32767 },
		{ name: "freq", offset: 14, size: 4, min: 0, max: 0xFFFFFFFF }] },
	// SmartBeaconing in Kenwood's units (settings-keys.md 0xD970): speeds in mph, the turn slope in 10 degree x mph, times
	// in seconds; taken only whole, the high speed above the low
	{ name: "aprsSmart", key: 0xD970, size: 8, fields: [
		{ name: "lowMph", offset: 0, size: 1, min: 1, max: 30 },
		{ name: "highMph", offset: 1, size: 1, min: 2, max: 90 },
		{ name: "slowS", offset: 2, size: 2, min: 60, max: 6000 },
		{ name: "fastS", offset: 4, size: 1, min: 10, max: 180 },
		{ name: "turnDeg", offset: 5, size: 1, min: 5, max: 90 },
		{ name: "slope10DegMph", offset: 6, size: 1, min: 1, max: 255 },
		{ name: "turnS", offset: 7, size: 1, min: 5, max: 180 }],
	check: (r) => r.highMph > r.lowMph },
	// contact: a contact's number, 0 none
	{ name: "crashReport", key: 0xD9D0, size: 3, fields: [
		{ name: "mode", offset: 0, size: 1, min: 0, max: 2 },
		{ name: "contact", offset: 1, size: 2, min: 0, max: 0xFFFF }] },
];

// Records whose layout the firmware settles later (settings-keys.json): the model holds their bytes (a Uint8Array, null
// absent) and the editor shows them raw; roamZones is a bitmask by zone slot, bit z % 8 of byte z / 8 (settings_t
// roam_zones)
export const RAW_KEYS = [
	{ name: "roamZones", key: 0xD9C8, maxLen: 32 },
];
// Every key of the settings area that only the editor's settings keep (for a check that each round-trips)
export const SETTING_NAMES = () => [...KEYS, ...FIELD_RECORDS, ...RAW_KEYS].map((r) => r.name);

const intAt = (b, o, n, signed) => {
	let v = 0;
	for (let i = 0; i < n; i++) v += b[o + i] * 2 ** (8 * i);
	return signed && v >= 2 ** (8 * n - 1) ? v - 2 ** (8 * n) : v;
};

// Whether rec is what a field record's row takes
export function fieldRecordValid(row, rec) {
	return rec != null && typeof rec === "object" && row.fields.every((f) => Number.isInteger(rec[f.name]) && rec[f.name] >= f.min && rec[f.name] <= f.max)
		&& (!row.check || row.check(rec));
}

// A field record's setting: null when absent, or holding what the setting can't take (reads as absent, 3.1)
export function getFieldRecord(entries, row) {
	const v = getValue(entries, row.key);
	if (!v || v.length === 0) return null;
	const b = new Uint8Array(row.size);
	b.set(v.subarray(0, row.size));
	const rec = Object.fromEntries(row.fields.map((f) => [f.name, intAt(b, f.offset, f.size, f.signed)]));
	return fieldRecordValid(row, rec) ? rec : null;
}

// The value a writer stores for a field record: its bytes, after them what a longer stored value had (4)
export function fieldRecordValue(row, rec, old = null) {
	const b = new Uint8Array(Math.max(row.size, old ? old.length : 0));
	if (old) b.set(old);
	for (const f of row.fields) {
		const n = rec[f.name] < 0 ? rec[f.name] + 2 ** (8 * f.size) : rec[f.name];
		for (let i = 0; i < f.size; i++) b[f.offset + i] = Math.floor(n / 2 ** (8 * i)) & 0xFF;
	}
	return b;
}

export const sameFieldRecord = (row, a, b) => a === b || (a != null && b != null && row.fields.every((f) => a[f.name] === b[f.name]));

// A zone's roaming bit in a roamZones value
export const roamBit = (v, slot) => v != null && slot >> 3 < v.length && (v[slot >> 3] & (1 << (slot & 7))) !== 0;

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

// The area in an image's bytes: {state, entries}. state: "valid"; "empty" (an erased sector); "bad" (anything else
// that isn't a valid area, version 0 too); "newer" (our magic with a later version). Only a valid area has entries
export function decodeArea(bytes) {
	const s = bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE);
	if (s.length < KV_SIZE) return { state: "empty", entries: [] };
	if (!MAGIC.every((x, i) => s[i] === x)) return { state: s.every((x) => x === 0xFF) ? "empty" : "bad", entries: [] };
	// no version 0 was ever written: a damaged byte, not a later version's area that must be left alone
	if (s[4] !== KV_VERSION) return { state: s[4] > KV_VERSION ? "newer" : "bad", entries: [] };
	const hdr = s[5], len = u16(s, 6);
	if (hdr < KV_HDR || hdr + len > KV_SIZE) return { state: "bad", entries: [] };
	const data = s.subarray(hdr, hdr + len);
	if (crc32(data) !== u32(s, 8)) return { state: "bad", entries: [] };
	const entries = [];
	for (let o = 0; o < len;) {
		if (o + 4 > len) return { state: "bad", entries: [] };
		const key = u16(data, o), n = u16(data, o + 2);
		if (o + 4 + n > len) return { state: "bad", entries: [] };
		entries.push({ key, value: data.slice(o + 4, o + 4 + n) });
		o += 4 + n;
	}
	return { state: "valid", entries };
}

// A key's value: the first entry's (4, "one entry per key"), or null when absent
export function getValue(entries, key) {
	return entries.find((e) => e.key === key)?.value ?? null;
}

// Entries with key set to value: replaced in place, appended when new; later entries of the key dropped
export function setValue(entries, key, value) {
	const out = [];
	let done = false;
	for (const e of entries) {
		if (e.key !== key) out.push(e);
		else if (!done) {
			out.push({ key, value: Uint8Array.from(value) });
			done = true;
		}
	}
	if (!done) out.push({ key, value: Uint8Array.from(value) });
	return out;
}

// Entries without key (every entry of it)
export function deleteValue(entries, key) {
	return entries.filter((e) => e.key !== key);
}

// Entries as a writer keeps them: the first of each key, in order
export function dedupe(entries) {
	const seen = new Set();
	return entries.filter((e) => !seen.has(e.key) && seen.add(e.key));
}

// Whether v is a value row's setting takes: a bool is true or false, the others an integer in the row's range
export function keyValid(row, v) {
	return row.type === "bool" ? typeof v === "boolean" : Number.isInteger(v) && v >= row.min && v <= row.max;
}

// A scalar key's setting as row describes it: a number, or true or false for a bool; null when the key is absent or
// holds a value the setting can't take (empty, longer than a scalar, past 32 bits, outside the range), which reads as
// absent (3.1). A shorter value zero-extends, an int sign-extends from its stored length
export function getKey(entries, row) {
	const v = getValue(entries, row.key);
	if (!v || v.length === 0 || v.length > SCALAR_MAX) return null;
	if (row.type === "bool") return v.some((x) => x !== 0);
	const fill = row.type === "int" && (v[v.length - 1] & 0x80) ? 0xFF : 0;
	let n = 0;
	for (let i = 0; i < 4; i++) n += (i < v.length ? v[i] : fill) * 2 ** (8 * i);
	for (let i = 4; i < v.length; i++) if (v[i] !== fill) return null;
	if (row.type === "int") {
		if (v.length > 4 && (n >= 2 ** 31) !== (fill !== 0)) return null;
		if (n >= 2 ** 31) n -= 2 ** 32;
	}
	return keyValid(row, n) ? n : null;
}

// The value a writer stores for a scalar: row.size bytes, little endian. A scalar is written whole (4)
export function keyValue(row, v) {
	const n = row.type === "bool" ? (v ? 1 : 0) : v;
	return Uint8Array.from({ length: row.size }, (_, i) => Math.floor(n / 2 ** (8 * i)) & 0xFF);
}

export function idValue(id) {
	return Uint8Array.of(id & 0xFF, (id >>> 8) & 0xFF, (id >>> 16) & 0xFF, (id >>> 24) & 0xFF);
}

// Whether rec is a record row's setting takes: the outputs the event has, a frequency up to 3400 Hz in steps of 10, each
// length a multiple of 10 ms up to 900
export function recordValid(row, rec) {
	if (!rec || !Array.isArray(rec.hz) || !Array.isArray(rec.ms) || rec.hz.length !== SIG_STEPS || rec.ms.length !== SIG_STEPS) return false;
	const out = (v, air) => Number.isInteger(v) && v >= 0 && v <= 4 && (air || (v !== 3 && v !== 4));
	return out(rec.dmr, row.air) && out(rec.fm, row.fmAir)
		&& rec.hz.every((x) => Number.isInteger(x) && x >= 0 && x <= SIG_HZ_MAX && x % SIG_HZ_UNIT === 0)
		&& rec.ms.every((x) => Number.isInteger(x) && x >= 0 && x <= SIG_MS_MAX && x % 10 === 0);
}

// A record key's setting: null when the key is absent or holds what the setting can't take, which reads as absent
// (3.1). A shorter value reads with the missing fields zero, a longer one (a later version's) from the front
export function getRecord(entries, row) {
	const v = getValue(entries, row.key);
	if (!v || v.length === 0) return null;
	const b = new Uint8Array(SIG_REC_LEN);
	b.set(v.subarray(0, SIG_REC_LEN));
	const rec = { dmr: b[0], fm: b[1], hz: [], ms: [] };
	for (let i = 0; i < SIG_STEPS; i++) {
		rec.hz.push(u16(b, recHz(i)));
		rec.ms.push(b[recMs(i)] * 10);
	}
	return recordValid(row, rec) ? rec : null;
}

// The value a writer stores for a record: its 32 bytes. A stored value longer than that keeps the bytes after them (4)
export function recordValue(rec, old = null) {
	const b = new Uint8Array(Math.max(SIG_REC_LEN, old ? old.length : 0));
	if (old) b.set(old);
	b[0] = rec.dmr;
	b[1] = rec.fm;
	for (let i = 0; i < SIG_STEPS; i++) {
		b[recHz(i)] = rec.hz[i] & 0xFF;
		b[recHz(i) + 1] = rec.hz[i] >> 8;
		b[recMs(i)] = rec.ms[i] / 10;
	}
	return b;
}

export const sameRecord = (a, b) => a === b || (a != null && b != null && a.dmr === b.dmr && a.fm === b.fm
	&& a.hz.every((x, i) => x === b.hz[i]) && a.ms.every((x, i) => x === b.ms[i]));

// The sector for entries (duplicates dropped): header, entries, 0xFF to the end. Throws when they don't fit. prev, a
// valid area's sector, gives its header length and the header bytes past the CRC, kept as found (2.4: a later
// version's fields and the continuation); a new area has them 0
export function encodeArea(entries, prev = null) {
	entries = dedupe(entries);
	const hdr = prev ? prev[5] : KV_HDR;
	const len = entries.reduce((n, e) => n + 4 + e.value.length, 0);
	if (hdr + len > KV_SIZE) throw new RangeError("codeplug settings area full");
	const s = new Uint8Array(KV_SIZE).fill(0xFF);
	let o = hdr;
	for (const e of entries) {
		s[o] = e.key & 0xFF;
		s[o + 1] = e.key >> 8;
		s[o + 2] = e.value.length & 0xFF;
		s[o + 3] = e.value.length >> 8;
		s.set(e.value, o + 4);
		o += 4 + e.value.length;
	}
	s.set(MAGIC, 0);
	s[4] = KV_VERSION;
	s[5] = hdr;
	s[6] = len & 0xFF;
	s[7] = len >> 8;
	const crc = crc32(s.subarray(hdr, hdr + len));
	s.set(idValue(crc), 8);
	if (prev) s.set(prev.subarray(12, hdr), 12);
	else s.fill(0, 12, hdr);
	return s;
}

// Write entries into an image's bytes as the area, only when the sector's bytes change. Refuses (returns false,
// writes nothing) over an area of a newer version. True when the sector holds the entries afterwards
export function putArea(bytes, entries) {
	const state = decodeArea(bytes).state;
	if (state === "newer") return false;
	const have = bytes.subarray(KV_ADDR, KV_ADDR + KV_SIZE);
	const s = encodeArea(entries, state === "valid" ? have : null);
	if (!s.every((x, i) => x === have[i])) have.set(s);
	return true;
}

// The keys an edit changes, written onto the area: vals is {name: value, or null for absent}, the names KEYS'. The
// area is left alone when every key already reads as asked, and refused when it is newer (false)
export function putKeys(bytes, vals) {
	const area = decodeArea(bytes);
	const todo = KEYS.filter((row) => row.name in vals && getKey(area.entries, row) !== vals[row.name]);
	if (!todo.length) return true;
	if (area.state === "newer") return false;
	// an invalid area starts a new one: nothing in it could be read (4)
	let entries = dedupe(area.entries);
	for (const row of todo) {
		const v = vals[row.name];
		entries = v == null ? deleteValue(entries, row.key) : setValue(entries, row.key, keyValue(row, v));
	}
	return putArea(bytes, entries);
}

const sameBytes = (a, b) => a === b || (a != null && b != null && a.length === b.length && a.every((x, i) => x === b[i]));

// The area a write to a radio sends (6, 7), put into file's bytes. base is the image the editor opened.
// - The radio's area is of a newer version: the radio's, as it is.
// - The edit didn't change the area from base, or the file's isn't valid: the radio's. A file without an area
//   (another tool's, 0xFF there) never erases the keys.
// - The edit changed it and the radio has a valid area: the radio's area with only the keys the edit changed, set or
//   removed. A key the radio's menu or debug link changed since the file was read keeps the radio's value.
// - The radio has no valid area, or no base is given (a file sent as it is): the file's.
// Throws RangeError when the radio's keys and the edit's don't fit together
export function areaForWrite(file, radio, base = null, { forceKeys = [] } = {}) {
	const sector = (b) => b.subarray(KV_ADDR, KV_ADDR + KV_SIZE);
	const f = decodeArea(file), r = decodeArea(radio);
	const forced = new Set(forceKeys.filter((key) => getValue(f.entries, key) != null));
	if (r.state === "newer" && forced.size) throw new RangeError("Newer codeplug settings area; cannot write channel modes safely");
	const edited = forced.size > 0 || !base || !sector(file).every((x, i) => x === sector(base)[i]);
	if (r.state === "newer" || !edited || f.state !== "valid") {
		sector(file).set(sector(radio));
		return;
	}
	if (!base || r.state !== "valid") return;
	const was = decodeArea(base).entries;
	let entries = dedupe(r.entries);
	for (const key of new Set([...was, ...f.entries].map((e) => e.key))) {
		const now = getValue(f.entries, key);
		if (!forced.has(key) && sameBytes(getValue(was, key), now)) continue;
		entries = now == null ? deleteValue(entries, key) : setValue(entries, key, now);
	}
	sector(file).set(encodeArea(entries, sector(radio)));
}
