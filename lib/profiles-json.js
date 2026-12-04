// Validate the entire document but decode values only at selected schema paths.
// All other values, including object keys in unselected subtrees, stay raw.
import {isUtf8} from 'node:buffer';

const WS = new Set([9, 10, 13, 32]);
const allowedEscapes = new Set(Buffer.from('"\\/bfnrt'));
const digit = c => c >= 48 && c <= 57;
const invalid = () => { throw Error('名册格式无效'); };
const capName = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
export const capabilityName = value => typeof value === 'string' && value.length <= 32 && capName.test(value);

export function inspectBytes(bytes, botIds) {
  if (!isUtf8(bytes)) invalid();
  const botFields = {id:'text', role:'text', instructions:'text', capabilities:['name'], permission:'text',computer:{level:'text'}};
  const botMap = Object.fromEntries([...botIds].map(id => [id,botFields]));
  const shape = {computer:{enabled:'boolean'},version:'integer', revision:'integer', bots:botMap,
    capabilities:{items:{catalog:true}}};
  let pos = 0;
  const white = () => { while (WS.has(bytes[pos])) pos++; };
  const string = () => {
    if (bytes[pos++] !== 34) invalid();
    while (pos < bytes.length) {
      const c = bytes[pos++];
      if (c === 34) return;
      if (c < 32) invalid();
      if (c === 92) {
        const esc = bytes[pos++];
        if (allowedEscapes.has(esc)) continue;
        if (esc !== 117) invalid();
        for (let i=0; i<4; i++) {
          const hex = bytes[pos++];
          if (!(hex >= 48 && hex <= 57 || hex >= 65 && hex <= 70 || hex >= 97 && hex <= 102)) invalid();
        }
      }
    }
    invalid();
  };
  function parse(spec, depth=0) {
    if (depth > 256) invalid();
    white();
    const start = pos, ch = bytes[pos];
    const record = spec ? {start, value:undefined} : undefined;
    if (ch === 123 || ch === 91) {
      const object = ch === 123, close = object ? 125 : 93;
      if (spec && (typeof spec !== 'object' || object === Array.isArray(spec))) invalid();
      const children = spec ? (object ? new Map() : []) : undefined;
      pos++; white();
      if (bytes[pos] !== close) for (;;) {
        let key, child;
        if (object) {
          const keyStart = pos;
          string();
          if (spec) {
            // Escaped property names are valid JSON. Bound decoding to property
            // names at selected levels. No values of unknown fields are decoded.
            if (pos-keyStart <= 512) key = JSON.parse(bytes.toString('utf8',keyStart,pos));
            if (spec.catalog === true && capabilityName(key)) child = {kind:'text'};
            else if (Object.hasOwn(spec,key) && spec.catalog !== true) child = spec[key];
            if (child && children.has(key)) invalid();
          }
          white(); if (bytes[pos++] !== 58) invalid();
        } else child = spec?.[0];
        const value = parse(child,depth+1);
        if (child) { if (object) children.set(key,value); else children.push(value); }
        white();
        if (bytes[pos] === close) break;
        if (bytes[pos++] !== 44) invalid();
        white();
      }
      pos++;
      if (record) record.value = children;
    } else if (ch === 34) {
      string();
      if (spec) {
        if (!['text','name'].includes(spec) || pos-start > 2*1024*1024) invalid();
        record.value = JSON.parse(bytes.toString('utf8',start,pos));
        if (spec === 'name' && !capabilityName(record.value)) invalid();
      }
    } else {
      if (spec && !['integer','boolean'].includes(spec)) invalid();
      if (ch===116 || ch===102 || ch===110) {
        const word = ch===116 ? 'true' : ch===102 ? 'false' : 'null';
        for (const c of word) if (bytes[pos++]!==c.charCodeAt(0)) invalid();
        if (spec) {if(spec!=='boolean'||word==='null') invalid();record.value=word==='true';}
      } else {
        if (bytes[pos]===45) pos++;
        if (bytes[pos]===48) pos++;
        else {
          if (!digit(bytes[pos])) invalid();
          while (digit(bytes[pos])) pos++;
        }
        if (bytes[pos]===46) {
          pos++; if (!digit(bytes[pos])) invalid();
          while (digit(bytes[pos])) pos++;
        }
        if (bytes[pos]===69 || bytes[pos]===101) {
          pos++; if (bytes[pos]===43 || bytes[pos]===45) pos++;
          if (!digit(bytes[pos])) invalid();
          while (digit(bytes[pos])) pos++;
        }
        if (spec) {
          if (spec!=='integer' || pos-start>16) invalid();
          const token=bytes.toString('ascii',start,pos);
          record.value=Number(token);
          if (!/^\d+$/.test(token) || !Number.isSafeInteger(record.value)) invalid();
        }
      }
    }
    if (record) record.end = pos;
    return record;
  }
  const doc = parse(shape); white();
  if (pos !== bytes.length || !doc.value.has('bots')) invalid();
  const catalog = new Map();
  for (const [name,item] of doc.value.get('capabilities')?.value.get('items')?.value || []) {
    const kind = item.value.get('kind')?.value;
    if (['mcp','skill','pack'].includes(kind)) catalog.set(name,kind);
  }
  return {doc,bots:doc.value.get('bots').value,catalog};
}

export function replaceBytes(source, edits) {
  let pos=0;
  const parts=[];
  for (const edit of edits.sort((a,b)=>a.start-b.start)) {
    if (edit.start<pos) invalid();
    parts.push(source.subarray(pos,edit.start),Buffer.from(edit.json));
    pos=edit.end;
  }
  parts.push(source.subarray(pos));
  return Buffer.concat(parts);
}
