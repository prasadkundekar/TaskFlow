// Test support: read tokens.css and resolve the light/dark token maps.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
export const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

function bodyOfBlock(css, openRegex) {
  const m = openRegex.exec(css);
  if (!m) throw new Error(`block not found: ${openRegex}`);
  const open = m.index + m[0].length - 1; // index of "{"
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}" && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error("unbalanced braces");
}

export function declarations(body) {
  const map = new Map();
  for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) map.set(m[1], m[2].trim().replace(/\s+/g, " "));
  return map;
}

/** Resolve var(--x) references (no fallbacks are used inside tokens.css). */
function resolveAll(map) {
  const out = new Map();
  const resolve = (name, seen = []) => {
    if (seen.includes(name)) throw new Error(`circular token ${name}`);
    const raw = map.get(name);
    if (raw === undefined) throw new Error(`undefined token ${name}`);
    const m = /^var\((--[\w-]+)\)$/.exec(raw);
    return m ? resolve(m[1], [...seen, name]) : raw;
  };
  for (const k of map.keys()) out.set(k, resolve(k));
  return out;
}

export function loadTokens() {
  const css = stripComments(read("assets/css/tokens.css"));
  const light = declarations(bodyOfBlock(css, /^:root\s*\{/m));
  const darkOverrides = declarations(bodyOfBlock(css, /^:root\[data-theme="dark"\]\s*\{/m));
  const mediaOverrides = declarations(bodyOfBlock(css, /:root:not\(\[data-theme\]\)\s*\{/));
  return {
    lightRaw: light,
    darkOverrides,
    mediaOverrides,
    light: resolveAll(light),
    dark: resolveAll(new Map([...light, ...darkOverrides])),
    darkViaMedia: resolveAll(new Map([...light, ...mediaOverrides])),
  };
}
