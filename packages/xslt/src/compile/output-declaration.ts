import type { XdmNode } from '@exemplarjs/xdm';
import type { ParameterValue } from '@exemplarjs/xpath/internal';
import { computeIfAbsent } from '@/runtime/core';
import {
  applyParameterDocument,
  isAllowedOutputValue,
  outputAttributeValue,
  parameterDocumentKey,
  readParameterDocument,
} from '@/runtime/output/output-attributes';
import { setOutputAttribute, setOutputParameter } from '@/runtime/output/output-format';
import { parseNameList } from './declarations.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';

/** `xsl:output`: its attributes, added to those of the output definition of the same name; XTSE0020 for a value an attribute cannot have. */
export function declareOutput(element: XdmNode, compiler: StylesheetCompiler): undefined {
  const output = computeIfAbsent(
    compiler.outputs,
    compiler.declaredKey(element, ''),
    () => new Map<string, ParameterValue>()
  );
  const namespaces = compiler.namespaces(element);
  const location = compiler.locationOf(element);
  for (const attribute of element.attributes()) {
    const { localName, stringValue } = attribute;
    if (attribute.namespaceURI !== '' || localName === 'name' || localName === 'use-character-maps') continue;
    if (!isAllowedOutputValue(localName, stringValue))
      compiler.failInvalidValue(element, localName, stringValue, localName === 'method' ? 'XTSE1570' : 'XTSE0020');
    // Each declaration adds its element names to those before it; `#absent` takes away a separator one gave.
    setOutputAttribute(output, localName, outputAttributeValue(localName, stringValue, namespaces, location));
  }
  // The maps are named by expanded key, as the prefixes are resolved here; each declaration adds to those before it.
  setOutputParameter(output, 'use-character-maps', parseNameList(element, 'use-character-maps', compiler));
  const href = element.attribute('parameter-document');
  if (href === undefined) return;
  const documentKey = parameterDocumentKey(href, element.baseURI ?? undefined);
  const parameters = readParameterDocument(href, compiler.parameterDocuments.get(documentKey), location);
  const characters = parameters.get('use-character-maps') as ReadonlyMap<string, string> | undefined;
  // The document's character map is named as a declared one is, so that a later declaration can add to it.
  if (characters !== undefined) {
    compiler.characterMaps.set(documentKey, { uses: [], characters });
    parameters.set('use-character-maps', [documentKey]);
  }
  // The parameter document's parameters take the place of the attributes written on the declaration.
  applyParameterDocument(output, parameters);
}
