// Cheerio 1.2 / its selector engine still use the domhandler guards via domutils.
// Only re-export the moved bindings. Traversal, sorting and filtering all use v4.
export * from 'domutils-upstream'
export { isTag, isCDATA, isText, isComment, isDocument, hasChildren } from 'domhandler'
