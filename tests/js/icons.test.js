import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ICON_NAMES, ICON_SPRITE_URL, icon } from "../../assets/js/ui/icon.js";
import { read } from "../support/css-tokens.js";

const SPRITE = read("assets/icons/sprite.svg");
const symbols = [...SPRITE.matchAll(/<symbol\b([^>]*)>([\s\S]*?)<\/symbol>/g)].map((m) => ({
  attrs: m[1], body: m[2], id: /\bid="([^"]+)"/.exec(m[1])?.[1],
}));

describe("icon sprite", () => {
  it("symbol ids match ICON_NAMES exactly, no duplicates", () => {
    const ids = symbols.map((s) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    assert.deepEqual([...ids].sort(), ICON_NAMES.map((n) => `i-${n}`).sort());
  });
  it("every symbol has a 24x24 viewBox and inherits currentColor", () => {
    for (const s of symbols) {
      assert.match(s.attrs, /viewBox="0 0 24 24"/, s.id);
      assert.match(s.attrs, /stroke="currentColor"/, s.id);
    }
  });
  it("no hardcoded colours, scripts, or external references", () => {
    const body = SPRITE.replace(/xmlns="http:\/\/www\.w3\.org\/2000\/svg"/g, "");
    assert.doesNotMatch(body, /(fill|stroke)="#|rgb\(|<script|\bon\w+=|https?:|xlink:href|<image|<style/i);
  });
  it("only simple shape elements", () => {
    for (const s of symbols) {
      for (const t of s.body.matchAll(/<(\w+)/g)) assert.ok(["path", "circle", "line", "polyline", "polygon", "rect", "ellipse"].includes(t[1]), `${s.id}: <${t[1]}>`);
    }
  });
});

describe("icon()", () => {
  const doc = () => {
    const mk = (tag) => ({ tag, attrs: {}, children: [], setAttribute(k, v) { this.attrs[k] = v; }, append(c) { this.children.push(c); } });
    return { createElementNS: (_ns, tag) => mk(tag) };
  };
  it("builds an svg referencing the sprite, hidden from AT by default", () => {
    const el = icon("check", { doc: doc() });
    assert.equal(el.tag, "svg");
    assert.equal(el.attrs["aria-hidden"], "true");
    assert.equal(el.children[0].attrs.href, `${ICON_SPRITE_URL}#i-check`);
  });
  it("labelled icons are exposed to AT", () => {
    const el = icon("check", { label: "Done", doc: doc() });
    assert.equal(el.attrs["aria-label"], "Done");
    assert.equal(el.attrs.role, "img");
    assert.equal(el.attrs["aria-hidden"], undefined);
  });
  it("unknown names throw", () => assert.throws(() => icon("nope", { doc: doc() }), RangeError));
});
