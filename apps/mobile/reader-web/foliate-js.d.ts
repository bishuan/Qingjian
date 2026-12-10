// foliate-js (packages/reader/vendor/foliate-js) is untyped; it is imported
// for its side effect of defining <foliate-view>.
declare module 'foliate-js/view.js'
// pdf.js' worker module, bundled into the page for its side effect
// (globalThis.pdfjsWorker: the worker runs on the page's thread).
declare module 'pdfjs-dist/legacy/build/pdf.worker.mjs'
// Vite inlines ?raw imports as strings (pdf.js layer CSS).
declare module '*?raw' {
  const text: string
  export default text
}
