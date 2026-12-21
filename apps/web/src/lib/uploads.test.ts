import { ApiError, UploadAbortedError, type UploadOptions, type UploadResult } from '@qingjian/api'
import { beforeEach, describe, expect, it } from 'vitest'
import { crumbs } from '../components/DirPicker'
import { formatBytes } from './format'
import {
  DEFAULT_EXTENSIONS,
  allSucceeded,
  canRetry,
  configureUploads,
  detectedKind,
  extOf,
  interruptOnReload,
  isFinished,
  precheck,
  uploadError,
  useUploads,
  type UploadItem,
} from './uploads'

const limits = { maxBytes: 1024, extensions: DEFAULT_EXTENSIONS }
const file = (name: string, size = 10) => new File([new Uint8Array(size)], name)

describe('upload helpers', () => {
  it('formats sizes', () => {
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(2 * 1024 ** 3)).toBe('2 GB')
    expect(formatBytes(15.4 * 1024 ** 2)).toBe('15 MB')
  })

  it('prechecks extension, emptiness and size', () => {
    expect(extOf('呐喊.EPUB')).toBe('.epub')
    expect(extOf('.hidden')).toBe('')
    expect(precheck({ name: 'a.epub', size: 10 }, limits)).toBeNull()
    expect(precheck({ name: 'setup.exe', size: 10 }, limits)).toEqual({ key: 'unsupported' })
    expect(precheck({ name: 'a.txt', size: 0 }, limits)).toEqual({ key: 'empty' })
    expect(precheck({ name: 'a.pdf', size: 2048 }, limits)).toEqual({
      key: 'tooLarge',
      params: { size: '1 KB' },
    })
  })

  it('maps server errors to reasons', () => {
    const mismatch = new ApiError(422, 'x', {
      errors: [{ message: 'content_mismatch', value: 'Windows executable' }],
    })
    expect(uploadError(mismatch, 1024)).toEqual({
      key: 'mismatchDetected',
      params: { kind: 'program' },
    })
    expect(uploadError(new ApiError(422, 'x', { errors: [{ message: 'empty_file' }] }), 1)).toEqual({
      key: 'empty',
    })
    expect(uploadError(new ApiError(422, 'x'), 1)).toEqual({ key: 'mismatch' })
    expect(uploadError(new ApiError(413, 'x'), 2 * 1024 ** 3)).toEqual({
      key: 'tooLarge',
      params: { size: '2 GB' },
    })
    expect(uploadError(new ApiError(415, 'x'), 1).key).toBe('unsupported')
    expect(uploadError(new ApiError(409, 'x'), 1).key).toBe('target')
    expect(uploadError(new ApiError(507, 'x'), 1).key).toBe('noSpace')
    expect(uploadError(new ApiError(0, 'x'), 1).key).toBe('network')
    expect(uploadError(new ApiError(500, 'x'), 1).key).toBe('server')
  })

  it('groups detected content kinds', () => {
    expect(detectedKind('ELF executable')).toBe('program')
    expect(detectedKind('RAR')).toBe('archive')
    expect(detectedKind('PNG image')).toBe('image')
    expect(detectedKind('PDF')).toBe('pdf')
    expect(detectedKind('something')).toBe('other')
  })

  it('builds breadcrumbs below the browse root', () => {
    expect(crumbs('/', '/srv/books').map((c) => c.path)).toEqual(['/', '/srv', '/srv/books'])
    expect(crumbs('/data', '/data/a/b').map((c) => c.label)).toEqual(['/data', 'a', 'b'])
    expect(crumbs('/data', '/data')).toHaveLength(1)
  })
})

interface Call {
  name: string
  opts: UploadOptions
  resolve(r: UploadResult): void
  reject(e: unknown): void
}

describe('upload queue', () => {
  let calls: Call[]
  const results: UploadResult[] = []
  beforeEach(() => {
    calls = []
    results.length = 0
    useUploads.setState({ items: [], fresh: {}, panelOpen: false, collapsed: false })
    configureUploads({
      uploader: (_f, name, opts = {}) =>
        new Promise<UploadResult>((resolve, reject) => {
          opts.signal?.addEventListener('abort', () => reject(new UploadAbortedError()))
          calls.push({ name, opts, resolve, reject })
        }),
      onResult: (r) => results.push(r),
    })
  })
  const flush = () => new Promise((r) => setTimeout(r, 0))
  const book = (id: string, extra = {}) =>
    ({ id, type: 'novel', error: undefined, ...extra }) as UploadResult['book']

  it('runs two at a time, reports progress, outcomes and fresh books', async () => {
    useUploads.getState().add([file('a.epub'), file('b.cbz'), file('c.txt'), file('bad.exe')], limits)
    let items = useUploads.getState().items
    expect(useUploads.getState().panelOpen).toBe(true)
    expect(items.map((i) => i.state)).toEqual(['uploading', 'uploading', 'queued', 'failed'])
    expect(items[3]!.error).toEqual({ key: 'unsupported' })
    expect(calls.map((c) => c.name)).toEqual(['a.epub', 'b.cbz'])

    calls[0]!.opts.onProgress?.(50, 100)
    expect(useUploads.getState().items[0]!.loaded).toBe(5)
    calls[0]!.opts.onProgress?.(100, 100)
    expect(useUploads.getState().items[0]!.state).toBe('processing')

    calls[0]!.resolve({ status: 'created', book: book('b1') })
    await flush()
    expect(calls.map((c) => c.name)).toEqual(['a.epub', 'b.cbz', 'c.txt'])
    calls[1]!.resolve({ status: 'exists', book: book('b0', { type: 'comic' }) })
    calls[2]!.reject(new ApiError(422, 'x', { errors: [{ message: 'content_mismatch', value: '' }] }))
    await flush()
    items = useUploads.getState().items
    expect(items.map((i) => i.state)).toEqual(['created', 'exists', 'failed', 'failed'])
    expect(items[2]!.error).toEqual({ key: 'mismatch' })
    expect(Object.keys(useUploads.getState().fresh).sort()).toEqual(['b0', 'b1'])
    expect(results).toHaveLength(2)

    // A wrong file type is final; a transient failure can be retried with the file it kept.
    expect(canRetry(items[2]!)).toBe(false)
    useUploads.getState().retry(items[2]!.id)
    expect(calls).toHaveLength(3)
    useUploads.getState().add([file('d.fb2')], limits)
    calls[3]!.reject(new ApiError(0, 'offline'))
    await flush()
    const d = useUploads.getState().items[4]!
    expect(d).toMatchObject({ state: 'failed', error: { key: 'network' } })
    expect(canRetry(d)).toBe(true)
    useUploads.getState().retry(d.id)
    expect(calls).toHaveLength(5)
    calls[4]!.resolve({ status: 'created', book: book('b2', { error: '无法解析' }) })
    await flush()
    expect(useUploads.getState().items[4]).toMatchObject({ state: 'created', broken: true })

    useUploads.getState().close()
    expect(useUploads.getState().panelOpen).toBe(false)
  })

  it('files a batch in the series the user chose', () => {
    useUploads.getState().add([file('1.cbz'), file('2.cbz')], limits, { series: ' 青鸾殇 ', volume: '秦璐' })
    useUploads.getState().add([file('3.epub')], limits, { series: '', volume: 'ignored' })
    expect(calls.map((c) => [c.name, c.opts.series, c.opts.volume])).toEqual([
      ['1.cbz', '青鸾殇', '秦璐'],
      ['2.cbz', '青鸾殇', '秦璐'],
    ])
    expect(useUploads.getState().items[2]).not.toHaveProperty('series')
  })

  it('cancels queued and running uploads individually', async () => {
    useUploads.getState().add([file('a.epub'), file('b.epub'), file('c.epub')], limits)
    const [a, , c] = useUploads.getState().items
    useUploads.getState().cancel(c!.id) // queued: never sent
    useUploads.getState().cancel(a!.id) // running: aborted
    await flush()
    const items = useUploads.getState().items
    expect(items.map((i) => i.state)).toEqual(['canceled', 'uploading', 'canceled'])
    expect(calls.map((x) => x.name)).toEqual(['a.epub', 'b.epub'])
    expect(calls[0]!.opts.signal?.aborted).toBe(true)
    // The panel cannot be closed while something is still uploading.
    useUploads.getState().close()
    expect(useUploads.getState().panelOpen).toBe(true)
  })
})

describe('upload panel across reloads', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0))
  let calls: { name: string; resolve(r: UploadResult): void }[]
  beforeEach(() => {
    calls = []
    sessionStorage.clear()
    useUploads.setState({ items: [], fresh: {}, panelOpen: false, collapsed: false })
    configureUploads({
      uploader: (_f, name) => new Promise<UploadResult>((resolve) => calls.push({ name, resolve })),
      onResult: () => {},
    })
  })
  const saved = () =>
    JSON.parse(sessionStorage.getItem('qingjian.uploads') ?? '{}') as { state: { items: UploadItem[] } }

  it('keeps finished results and marks killed uploads as interrupted', async () => {
    useUploads
      .getState()
      .add([file('done.epub'), file('slow.pdf'), file('waiting.txt'), file('x.exe')], limits)
    calls[0]!.resolve({ status: 'created', book: { id: 'b1', type: 'novel' } as UploadResult['book'] })
    await flush()
    expect(saved().state.items.map((i) => i.state)).toEqual(['created', 'uploading', 'uploading', 'failed'])

    // A full reload: the store is rebuilt from sessionStorage.
    await useUploads.persist.rehydrate()
    const items = useUploads.getState().items
    expect(items.map((i) => i.state)).toEqual(['created', 'interrupted', 'interrupted', 'failed'])
    expect(items[0]).toMatchObject({ bookId: 'b1', name: 'done.epub' })
    expect(items[1]!.error).toEqual({ key: 'interrupted' })
    expect(items[3]!.error).toEqual({ key: 'unsupported' })
    expect(useUploads.getState().panelOpen).toBe(true)
    // Interrupted rows are finished: the panel can be closed.
    expect(items.every((i) => isFinished(i.state))).toBe(true)
    // The browser dropped the File objects; no blind retry.
    expect(canRetry(items[1]!)).toBe(false)
  })

  it('treats an upload that was fully sent as possibly added', () => {
    const item: UploadItem = { id: 'u1', name: 'a.epub', size: 10, loaded: 10, state: 'processing' }
    expect(interruptOnReload(item)).toMatchObject({ state: 'interrupted', error: { key: 'interruptedSent' } })
    expect(interruptOnReload({ ...item, state: 'exists' }).state).toBe('exists')
  })

  it('restarts an interrupted upload with the file picked again', async () => {
    useUploads.setState({
      items: [
        {
          id: 'old',
          name: 'slow.pdf',
          size: 10,
          loaded: 0,
          state: 'interrupted',
          error: { key: 'interrupted' },
        },
      ],
      panelOpen: true,
    })
    useUploads.getState().reattach('old', file('slow.pdf', 20))
    expect(useUploads.getState().items[0]).toMatchObject({ id: 'old', state: 'uploading', size: 20 })
    expect(calls.map((c) => c.name)).toEqual(['slow.pdf'])
    calls[0]!.resolve({ status: 'created', book: { id: 'b9', type: 'pro' } as UploadResult['book'] })
    await flush()
    expect(useUploads.getState().items[0]).toMatchObject({ state: 'created', bookId: 'b9' })
  })

  it('gives restored and new uploads distinct ids', () => {
    useUploads.getState().add([file('a.epub'), file('b.epub')], limits)
    const ids = useUploads.getState().items.map((i) => i.id)
    expect(new Set(ids).size).toBe(2)
  })
})

describe('the import card closing by itself', () => {
  const item = (state: UploadItem['state'], extra: Partial<UploadItem> = {}): UploadItem =>
    ({ id: state, name: `${state}.epub`, size: 1, loaded: 1, state, ...extra }) as UploadItem

  it('closes only when every file went in fine', () => {
    expect(allSucceeded([])).toBe(false)
    expect(allSucceeded([item('created'), item('exists'), item('canceled')])).toBe(true)
    expect(allSucceeded([item('created'), item('failed')])).toBe(false)
    expect(allSucceeded([item('created', { broken: true })])).toBe(false)
    expect(allSucceeded([item('created'), item('uploading')])).toBe(false)
    expect(allSucceeded([item('interrupted')])).toBe(false)
  })

  it('hides the card but keeps its rows for the next import', () => {
    useUploads.setState({ items: [item('created')], panelOpen: true })
    useUploads.getState().hide()
    expect(useUploads.getState().panelOpen).toBe(false)
    expect(useUploads.getState().items).toHaveLength(1)
    useUploads.setState({ items: [item('uploading')], panelOpen: true })
    useUploads.getState().hide()
    expect(useUploads.getState().panelOpen).toBe(true)
  })
})
