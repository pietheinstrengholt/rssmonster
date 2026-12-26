// Cheerio 1.x selectors still import the node guards that domutils 4 moved to domhandler.
// Remove this bridge when cheerio-select supports domutils 4 directly.
export * from 'domutils-modern';
export { hasChildren, isCDATA, isComment, isDocument, isTag, isText } from 'domhandler';
