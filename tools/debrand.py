#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""Make this copy of the site jeffgus's fork of donttellmeimcute/dm32-web-cps-flasher.

Takes out the original author's donation links and panels, the Ko-fi supporter list and the visit counter (both
fetched from outside services), points the site's own links (firmware releases, site source, sync source) at the
jeffgus repositories, and says on every page that the site is a fork, with links to the original.

Idempotent: the sync workflow runs it after every firmware and editor install, because a new editor package or a
regenerated page can bring the removed parts back. Run from anywhere:

    python3 tools/debrand.py
"""
import hashlib
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parent.parent
OWNER = "jeffgus"
UPSTREAM = "donttellmeimcute"
FIRMWARE = f"https://github.com/{OWNER}/DM32-nxdn-p25"
SITE_SRC = f"https://github.com/{OWNER}/dm32-web-cps-flasher"
SITE_URL = f"https://{OWNER}.github.io/dm32-web-cps-flasher/"
UP_FIRMWARE = f"https://github.com/{UPSTREAM}/DM32-nxdn-p25"
UP_SITE_SRC = f"https://github.com/{UPSTREAM}/dm32-web-cps-flasher"
UP_SITE_URL = f"https://{UPSTREAM}.github.io/dm32-web-cps-flasher/"
BRANCH = "research/network-link"

DONATION_HOSTS = r"(?:ko-fi\.com|boosty\.to|throne\.com|youtube\.com/@ariasgrimoire)"
NOTICE_MARK = "data-fork-notice"

NOTICE = {
	"es": (f'<p class="fork-notice" {NOTICE_MARK}>Este sitio es un fork de '
	       f'<a href="{UP_SITE_SRC}">{UPSTREAM}/dm32-web-cps-flasher</a> (sitio original: '
	       f'<a href="{UP_SITE_URL}">{UPSTREAM}.github.io</a>), con el firmware de '
	       f'<a href="{FIRMWARE}">{OWNER}/DM32-nxdn-p25</a>, a su vez derivado de '
	       f'<a href="{UP_FIRMWARE}">{UPSTREAM}/DM32-nxdn-p25</a>.</p>'),
	"en": (f'<p class="fork-notice" {NOTICE_MARK}>This site is a fork of '
	       f'<a href="{UP_SITE_SRC}">{UPSTREAM}/dm32-web-cps-flasher</a> (original site: '
	       f'<a href="{UP_SITE_URL}">{UPSTREAM}.github.io</a>), with the firmware from '
	       f'<a href="{FIRMWARE}">{OWNER}/DM32-nxdn-p25</a>, itself derived from '
	       f'<a href="{UP_FIRMWARE}">{UPSTREAM}/DM32-nxdn-p25</a>.</p>'),
}
TUX_CREDIT = {
	"es": '<li data-fork-notice>Tux, el pingüino de Linux: Larry Ewing (lewing@isc.tamu.edu) y The GIMP; dibujo vectorial de los ejemplos de Inkscape (GPL-2.0-or-later).</li>',
	"en": '<li data-fork-notice>Tux, the Linux penguin: Larry Ewing (lewing@isc.tamu.edu) and The GIMP; vector drawing from Inkscape\'s samples (GPL-2.0-or-later).</li>',
}
CREDIT = {
	"es": f'<li {NOTICE_MARK}><a href="{SITE_SRC}">{OWNER}/dm32-web-cps-flasher</a> — este fork: redes por canal '
	      f'(sistemas, prefijos de hotspot) y el firmware de {OWNER}/DM32-nxdn-p25.</li>',
	"en": f'<li {NOTICE_MARK}><a href="{SITE_SRC}">{OWNER}/dm32-web-cps-flasher</a> — this fork: channel networks '
	      f'(systems, hotspot prefixes) and the firmware from {OWNER}/DM32-nxdn-p25.</li>',
}

# Modules replaced by inert ones: the editor and flasher import support.js; the other two only call outside services
STUBS = {
	"support.js": "// SPDX-License-Identifier: MIT\n// This fork shows no donation link after a write or an install.\n"
	              "export function supportAfterSuccess() {}\n",
}
REMOVED_JS = ("kofi-supporters.js", "visit-counter.js")
REMOVED_PATHS = ("estadisticas", "tools/kofi", ".github/FUNDING.yml", "static/img/lyra.png", "static/img/favicon-lyra.png")
# The original author's avatar gives way to Tux (Larry Ewing's Linux penguin, drawn with The GIMP; this drawing is
# Inkscape's sample tux.svg, GPL-2.0-or-later), in static/img/tux.png and favicon-tux.png
AVATARS = (("img/favicon-lyra.png", "img/favicon-tux.png"), ("img/lyra.png", "img/tux.png"))


def html_pages():
	for p in sorted(ROOT.rglob("*.html")):
		rel = p.relative_to(ROOT)
		if rel.parts[0] in (".git", "generator", "node_modules", "android", "electron", "downloads", "firmware"):
			continue
		yield p


def clean_page(html, lang):
	# The creator card (heart, "support me" text, donation buttons, Ko-fi supporter list)
	html = re.sub(r'\n?<section class="wrap creator-wrap".*?</div>\s*</div>\s*</section>\s*?\n', "\n", html, flags=re.S)
	# Any remaining donation link: header badges, hero button, footer links, the "Support" header shortcut
	html = re.sub(r'[ \t]*<a [^>]*href="https://' + DONATION_HOSTS + r'[^"]*"[^>]*>.*?</a>[ \t]*\n?', "", html, flags=re.S)
	html = re.sub(r'[ \t]*<a class="support-nav"[^>]*>.*?</a>[ \t]*\n?', "", html, flags=re.S)
	html = re.sub(r'[ \t]*<div class="footer-support">\s*</div>[ \t]*\n?', "", html)
	html = re.sub(r'[ \t]*<script [^>]*src="[^"]*(?:kofi-supporters|visit-counter)\.js[^"]*"></script>[ \t]*\n?', "", html)
	# The fork notice and credit are written fresh on every run (a run rewrites the links they hold to the original)
	html = re.sub(r'[ \t]*<(?:p|li) [^>]*' + NOTICE_MARK + r'.*?</(?:p|li)>[ \t]*\n', "", html)
	# The original author's credit stays theirs; every other link to the site, its source or the firmware is ours
	html = html.replace(f"{UP_FIRMWARE}/commits/main", f"{FIRMWARE}/commits/{BRANCH}")
	html = html.replace(f'"{UP_FIRMWARE}#', f'"{FIRMWARE}#')
	html = re.sub(r'(<li>)?<a href="' + re.escape(UP_FIRMWARE) + r'">(DM32-nxdn-p25 \(lyra XE1POC\))</a>',
	              lambda m: (m[1] or "") + f'<a href="@@UPF@@">{m[2]}</a>', html)
	html = html.replace(UP_FIRMWARE, FIRMWARE).replace(UP_SITE_SRC, SITE_SRC).replace(UP_SITE_URL, SITE_URL)
	html = html.replace("@@UPF@@", UP_FIRMWARE)
	for old, new in AVATARS:
		html = html.replace(old, new)
	if True:
		html, n = re.subn(r'(<div class="wrap footer-row">\s*\n)', lambda m: m[1] + "\t\t" + NOTICE[lang] + "\n", html, count=1)
		if not n:
			raise SystemExit("no footer row to put the fork notice in")
		html = re.sub(r'(<details class="project-credits">.*?<ul>\s*\n)', lambda m: m[1] + "\t\t\t" + CREDIT[lang] + "\n\t\t\t" + TUX_CREDIT[lang] + "\n",
		              html, count=1, flags=re.S)
	return html


def english_first(html, rel, lang):
	"""English is this site's default: a Spanish page sends the visitor to its English page at once, unless Spanish
	was picked in the language menu (langhint.js remembers it as rfoundry-lang = es). Search engines get English as
	x-default."""
	html = re.sub(r'[ \t]*<script data-fork-lang>.*?</script>\n', "", html)
	if lang == "es" and rel.name != "404.html" and (ROOT / "en" / rel).exists():
		target = "../" * (len(rel.parts) - 1) + "en/" + rel.as_posix()
		script = ('<script data-fork-lang>try{var l=localStorage.getItem("rfoundry-lang")}catch(e){}'
		          f'if(l!=="es")location.replace("{target}"+location.search+location.hash)</script>\n')
		html, n = re.subn(r'(<head>\n?(?:<meta charset[^>]*>\n?)?)', lambda m: m[1] + script, html, count=1)
		if not n:
			raise SystemExit(f"{rel}: no <head> for the language redirect")
	# x-default points at the English page
	html = re.sub(r'(<link rel="alternate" hreflang="x-default" href=")' + re.escape(SITE_URL) + r'(?!en/)',
	              lambda m: m[1] + SITE_URL + "en/", html)
	return html


def version_tags(html, changed):
	# A changed module gets a new ?v= so browsers and the service worker fetch it again
	for name, digest in changed.items():
		html = re.sub(r'(' + re.escape(name) + r')\?v=[0-9a-f]+', lambda m: f"{m[1]}?v={digest}", html)
	return html


def main():
	changed = {}
	js_dirs = [ROOT / "static/js", *sorted((ROOT / "static/cps").glob("*/js"))]
	for d in js_dirs:
		for name, text in STUBS.items():
			p = d / name
			if p.exists() and p.read_text(encoding="utf-8") != text:
				p.write_text(text, encoding="utf-8")
		for name in REMOVED_JS:
			(d / name).unlink(missing_ok=True)
	flasher = ROOT / "static/js/flasher/app.js"
	src = flasher.read_text(encoding="utf-8")
	new = src.replace(f"https://raw.githubusercontent.com/{UPSTREAM}/dm32-web-cps-flasher/main/",
	                  f"https://raw.githubusercontent.com/{OWNER}/dm32-web-cps-flasher/main/")
	new = new.replace(f'"{UP_FIRMWARE}#', f'"{FIRMWARE}#')
	if new != src:
		flasher.write_text(new, encoding="utf-8")
	for rel in ("static/js/support.js", "static/js/flasher/app.js"):
		changed[Path(rel).name if rel.endswith("support.js") else "flasher/app.js"] = \
			hashlib.sha256((ROOT / rel).read_bytes()).hexdigest()[:10]
	for rel in REMOVED_PATHS:
		p = ROOT / rel
		if p.is_dir():
			for f in sorted(p.rglob("*"), reverse=True):
				f.unlink() if f.is_file() else f.rmdir()
			p.rmdir()
		elif p.exists():
			p.unlink()
	for p in html_pages():
		rel = p.relative_to(ROOT)
		lang = "en" if rel.parts[0] == "en" else "es"
		html = p.read_text(encoding="utf-8")
		out = version_tags(clean_page(html, lang), changed)
		out = english_first(out, rel, lang)
		if out != html:
			p.write_text(out, encoding="utf-8")
	site = ROOT / "data/site.json"
	meta = json.loads(site.read_text(encoding="utf-8"))
	meta["repo"], meta["community"] = FIRMWARE, f"{FIRMWARE}/issues"
	site.write_text(json.dumps(meta, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
	# Anything left is a bug in this script
	left = []
	for p in html_pages():
		t = p.read_text(encoding="utf-8")
		if re.search(DONATION_HOSTS + r"|kofi-supporters|visit-counter|abacus\.", t):
			left.append(str(p.relative_to(ROOT)))
	if left:
		print("donation or counter references left in:", *left, sep="\n  ", file=sys.stderr)
		return 1
	return 0


if __name__ == "__main__":
	sys.exit(main())
