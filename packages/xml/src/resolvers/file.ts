/// <reference types="node" />
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkAccess, createResolver, type EntityResolver, type URIResolver } from './resolver.ts';

/** Settings for `fileResolver`. */
export interface FileResolverOptions {
  /** The directory the resolver reads below; nothing outside it is read. */
  readonly root: string;
}

/** Reads `file:` entities, DTDs and other resources below a root directory, as the access list allows, for Node and Bun. */
export function fileResolver(options: FileResolverOptions): EntityResolver & URIResolver {
  const root = path.resolve(options.root);
  return createResolver((request, uri) => {
    if (!uri?.startsWith('file:')) return;
    checkAccess(request, uri);
    try {
      const file = path.resolve(fileURLToPath(uri));
      const relative = path.relative(root, file);
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return;
      return { systemId: pathToFileURL(file).href, bytes: readFileSync(file) };
    } catch {
      // No file can be read there, or the URI has an escape that is not UTF-8.
      return;
    }
  });
}
