// Inline script text, run before anything else on the page. Some browsers refuse site storage (all cookies
// blocked, some in-app browsers), and there even reading window.localStorage throws, which crashed every page.
// Only in that case it swaps in a copy that lives until the page is closed; working storage is left alone.
export const STORAGE_GUARD_SCRIPT = `(function(){
  function memory() {
    var m = new Map();
    return {
      getItem: function(k) { k = String(k); return m.has(k) ? m.get(k) : null; },
      setItem: function(k, v) { m.set(String(k), String(v)); },
      removeItem: function(k) { m.delete(String(k)); },
      clear: function() { m.clear(); },
      key: function(i) { var k = Array.from(m.keys())[i]; return k === undefined ? null : k; },
      get length() { return m.size; }
    };
  }
  ['localStorage', 'sessionStorage'].forEach(function(name) {
    try { window[name].getItem('rupchain-probe'); } catch (e) {
      try { Object.defineProperty(window, name, { configurable: true, value: memory() }); } catch (e2) {}
    }
  });
})();`
