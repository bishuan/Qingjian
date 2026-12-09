import type { Book } from '@qingjian/api'
import { urls } from '@qingjian/api'
import { useState } from 'react'
import { badgeOf, coverColors } from '../lib/format'

/** A 2:3 cover: the extracted image, or a generated solid-colour title cover. */
export function Cover({ book, width = 132 }: { book: Book; width?: number }) {
  const [failed, setFailed] = useState(false)
  const badge = badgeOf(book)
  const isComic = book.type === 'comic'
  const showImage = book.hasCover && !failed
  const [bg, fg] = coverColors(book.title)
  return (
    <div
      className={`cover${isComic && showImage ? ' comic' : ''}${book.error ? ' broken' : ''}`}
      style={{ ['--w' as string]: `${width}px`, background: showImage ? '#222' : bg, color: fg }}
    >
      {showImage ? (
        <img
          src={urls.cover(book.id)}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
        />
      ) : null}
      {!showImage || isComic ? <b>{book.title}</b> : null}
      {!showImage && book.authors[0] ? <i>{book.authors[0]}</i> : null}
      {badge ? <em className={`badge${badge.comic ? ' cm' : ''}`}>{badge.text}</em> : null}
    </div>
  )
}
