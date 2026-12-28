// Cheerio 1.2.0 and its selector parts take these six helpers from domutils. domutils 4 no longer passes them on
// from domhandler, where they live, so this does. Drop it when cheerio moves to domutils 4 by itself.
export * from 'domutils';
export { hasChildren, isCDATA, isComment, isDocument, isTag, isText } from 'domhandler';
