/**
 * foliate-js shows each section (and each PDF page) in an iframe navigated to
 * a blob: URL and then works inside it through iframe.contentDocument. That
 * needs the frame to be same-origin with the page. The reading page is a
 * file:// page: with the WebView's file access settings it has a real origin
 * and blob: frames are same-origin, but where those settings do not hold
 * (a WebView that ignores them, a vendor build) the page's origin is opaque
 * and every blob: frame is cross-origin: contentDocument is null and nothing
 * renders.
 *
 * probeBlobFrames() finds out once per page; when blob: frames are not
 * usable, useSrcdocFrames() makes foliate-js (patched in
 * @qingjian/reader/vite-plugin.js) load each frame's document through srcdoc
 * instead: an about:srcdoc frame inherits the page's origin, opaque or not.
 * XHTML sections are re-serialised as HTML first (srcdoc is always parsed as
 * HTML, where `<div/>` would open an element instead of closing it).
 */

declare global {
  var __foliateLoadFrame: ((iframe: HTMLIFrameElement, src: string) => void) | undefined
}

/** Whether a blob: iframe of this page is same-origin (its document can be reached). */
export function probeBlobFrames(timeoutMs = 3000): Promise<boolean> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(
      new Blob(['<!DOCTYPE html><html><body><p>probe</p></body></html>'], { type: 'text/html' }),
    )
    const frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-same-origin allow-scripts')
    frame.style.cssText = 'position:absolute;width:1px;height:1px;opacity:0;pointer-events:none'
    let settled = false
    const done = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      frame.remove()
      URL.revokeObjectURL(url)
      resolve(ok)
    }
    const timer = setTimeout(() => done(false), timeoutMs)
    frame.addEventListener('load', () => {
      let ok: boolean
      try {
        ok = !!frame.contentDocument?.body?.textContent?.includes('probe')
      } catch {
        ok = false
      }
      done(ok)
    })
    frame.src = url
    document.body.append(frame)
  })
}

/** Reads a blob: URL made by this page (XMLHttpRequest: fetch() of blob: URLs is not in every old WebView). */
function readBlobURL(url: string): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('GET', url)
    xhr.responseType = 'blob'
    xhr.onload = () =>
      xhr.response instanceof Blob ? resolve(xhr.response) : reject(new Error(`cannot read ${url}`))
    xhr.onerror = () => reject(new Error(`cannot read ${url}`))
    xhr.send()
  })
}

const XML_TYPES = /xml/i

/** A section's document as HTML source for srcdoc. */
export function toSrcdoc(text: string, type: string): string {
  if (XML_TYPES.test(type) || /^\s*<\?xml/.test(text)) {
    const xml = new DOMParser().parseFromString(text, 'application/xhtml+xml')
    if (!xml.getElementsByTagName('parsererror').length && xml.documentElement) {
      // Elements adopted into an HTML document serialise as HTML (`<div></div>`).
      const html = document.implementation.createHTMLDocument('')
      const root = html.importNode(xml.documentElement, true)
      return `<!DOCTYPE html>${root.outerHTML}`
    }
  }
  return text.replace(/^\s*<\?xml[^>]*\?>/, '')
}

/** Makes foliate-js load its frames through srcdoc (see the module comment). */
export function useSrcdocFrames(onError: (e: unknown) => void) {
  globalThis.__foliateLoadFrame = (iframe, src) => {
    if (!src.startsWith('blob:')) {
      iframe.src = src
      return
    }
    readBlobURL(src)
      .then(async (blob) => {
        iframe.srcdoc = toSrcdoc(await blob.text(), blob.type)
      })
      .catch(onError)
  }
}
