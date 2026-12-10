/**
 * @qingjian/core/formats — book file formats on the device (the App imports
 * books without a server): format detection, ZIP entry reading, EPUB /
 * MOBI / AZW3 / FB2 metadata and covers, comic layout and ComicInfo, and the
 * TXT → EPUB conversion the reading page runs. Ported from
 * server/internal/metadata so a book reads the same on every client.
 */
export * from './book'
export * from './charset'
export * from './comic'
export * from './detect'
export * from './epub'
export * from './fb2'
export * from './image'
export * from './meta'
export * from './mobi'
export * from './txt'
export * from './xml'
export * from './zip'
