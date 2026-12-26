import { parseDocument, stringify } from 'yaml';

/** Leaves out what the cluster manages itself, so the text shows what a person may change. */
export function manifest(o) {
  const { status: _, ...rest } = o;
  const { managedFields: __, ...metadata } = rest.metadata;
  return { ...rest, metadata };
}
export const toYaml = o => stringify(o, { lineWidth: 0 });

/** Parses one manifest. Returns {object} or {error, line}. */
export function parseManifest(text) {
  const doc = parseDocument(text, { prettyErrors: false });
  const lineAt = pos => text.slice(0, pos).split('\n').length;
  if (doc.errors.length) return { error: doc.errors[0].code === 'MULTIPLE_DOCS' ? 'Apply one object at a time' : doc.errors[0].message, line: lineAt(doc.errors[0].pos[0]) };
  const object = doc.toJS();
  const lineOf = re => Math.max(1, text.split('\n').findIndex(l => re.test(l)) + 1);
  if (!object || typeof object !== 'object' || Array.isArray(object)) return { error: 'A manifest must be a mapping', line: 1 };
  if (!object.apiVersion) return { error: 'apiVersion is required', line: 1 };
  if (!object.kind) return { error: 'kind is required', line: 1 };
  if (!object.metadata?.name) return { error: 'metadata.name is required', line: lineOf(/^metadata:/) };
  return { object, lineOf };
}

const VALUE = /^(-?[\d.]+|true|false|null|\{\}|\[\])$/;
/** Splits a line into coloured parts: [class, text]. */
export function highlight(line) {
  if (/^\s*#/.test(line)) return [['y-c', line]];
  const value = v => ['' + (v.trim() ? (VALUE.test(v.trim()) ? 'y-n' : 'y-s') : ''), v];
  const pair = line.match(/^(\s*(?:- )*)([^\s"'#][^:#]*?|"[^"]*")(:)(\s.*|)$/);
  if (pair) return [['', pair[1]], ['y-k', pair[2]], ['', ':'], value(pair[4])];
  const item = line.match(/^(\s*- )(.*)$/);
  return item ? [['', item[1]], value(item[2])] : [['y-s', line]];
}
