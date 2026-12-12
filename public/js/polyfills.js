// Compatibility for older browser engines (e.g. the Android WebView on some Huawei tablets).
// Loaded first on the page, and inside the PDF reader's worker (vendor/pdfjs/worker-boot.mjs).
(function () {
  // Async iteration of streams (`for await (const chunk of stream)`), used by pdf.js; Chrome 124+.
  if (typeof ReadableStream !== 'undefined' && !ReadableStream.prototype[Symbol.asyncIterator]) {
    const iterate = async function* (options) {
      const reader = this.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally {
        if (!(options && options.preventCancel)) { try { await reader.cancel(); } catch (e) { /* closed */ } }
        reader.releaseLock();
      }
    };
    Object.defineProperty(ReadableStream.prototype, Symbol.asyncIterator, { value: iterate, writable: true, configurable: true });
    if (!ReadableStream.prototype.values) Object.defineProperty(ReadableStream.prototype, 'values', { value: iterate, writable: true, configurable: true });
  }
  // Promise.withResolvers (Chrome 119+).
  if (typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function () { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };
  }
  // Array.prototype.at (Chrome 92+).
  if (!Array.prototype.at) {
    Object.defineProperty(Array.prototype, 'at', { value: function (i) { i = Math.trunc(i) || 0; if (i < 0) i += this.length; return this[i]; }, writable: true, configurable: true });
  }
})();
