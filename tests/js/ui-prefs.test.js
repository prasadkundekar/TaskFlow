import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UI_KEY, readUiPrefs, writeUiPrefs } from "../../assets/js/ui/ui-prefs.js";
import { FakeStorage } from "./helpers.js";

describe("ui prefs", () => {
  it("uses its own key, never the task data key", () => assert.equal(UI_KEY, "taskflow:ui"));
  it("defaults to expanded", () => {
    assert.deepEqual(readUiPrefs(new FakeStorage({})), { sidebar: "expanded" });
    assert.deepEqual(readUiPrefs(null), { sidebar: "expanded" });
  });
  it("ignores junk", () => {
    for (const raw of ["nope", "null", "{}", '{"sidebar":"huge"}', "[]"]) {
      assert.deepEqual(readUiPrefs(new FakeStorage({ [UI_KEY]: raw })), { sidebar: "expanded" }, raw);
    }
  });
  it("round-trips and never touches other keys", () => {
    const s = new FakeStorage({ "taskflow:v2": "X", "taskflow:theme": "dark" });
    assert.equal(writeUiPrefs(s, { sidebar: "collapsed" }), true);
    assert.deepEqual(readUiPrefs(s), { sidebar: "collapsed" });
    assert.equal(s.getItem("taskflow:v2"), "X");
    assert.equal(s.getItem("taskflow:theme"), "dark");
  });
  it("reading writes nothing; write failure returns false", () => {
    let writes = 0;
    readUiPrefs({ getItem: () => null, setItem: () => writes++ });
    assert.equal(writes, 0);
    assert.equal(writeUiPrefs({ setItem() { throw new Error("quota"); } }, { sidebar: "collapsed" }), false);
    assert.equal(writeUiPrefs(null, { sidebar: "collapsed" }), false);
  });
});
