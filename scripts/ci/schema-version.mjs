import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const databaseSource = new URL('../../crates/crm-core/src/storage/db.rs', import.meta.url);

export function readSchemaVersion() {
  const source = readFileSync(databaseSource, 'utf8');
  const declarations = [...source.matchAll(/^\s*const\s+CURRENT_SCHEMA_VERSION\s*:\s*u32\s*=\s*([1-9]\d*)\s*;/gm)];
  const version = Number(declarations[0]?.[1]);
  if (declarations.length !== 1 || !Number.isInteger(version) || version > 0xffffffff) {
    throw new Error('Expected one positive CURRENT_SCHEMA_VERSION u32 in crates/crm-core/src/storage/db.rs');
  }
  return version;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(readSchemaVersion());
}
