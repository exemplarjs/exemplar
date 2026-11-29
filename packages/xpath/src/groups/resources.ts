import { COLLECTION_FUNCTIONS } from '@/functions/documents/collections';
import { DOCUMENT_FUNCTIONS } from '@/functions/documents/documents';
import { TEXT_RESOURCE_FUNCTIONS } from '@/functions/documents/text-resources';
import type { FunctionGroup } from '@/functions/function-group';

/** The functions that read resources and parse XML: `doc`, `collection`, `unparsed-text`, `json-doc`, `parse-xml` and their kin. */
export const resourceFunctions: FunctionGroup = {
  name: 'resources',
  functions: [...DOCUMENT_FUNCTIONS, ...TEXT_RESOURCE_FUNCTIONS, ...COLLECTION_FUNCTIONS],
};
