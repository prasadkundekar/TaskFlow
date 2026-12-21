export class FakeStorage {
  constructor(initial = {}, { failWrites = false } = {}) {
    this.map = new Map(Object.entries(initial));
    this.failWrites = failWrites;
  }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) {
    if (this.failWrites) throw new DOMException("quota", "QuotaExceededError");
    this.map.set(k, String(v));
  }
  removeItem(k) { this.map.delete(k); }
  keys() { return [...this.map.keys()]; }
}
