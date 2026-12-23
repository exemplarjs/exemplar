export { InvalidArgumentError } from '@exemplarjs/xml';
export { itemsToJS, PromiseNotAwaitedError } from '@exemplarjs/xpath';
export { transformFunctions, XsltCompiler, type XsltCompilerOptions } from './api/xslt-compiler.ts';
export type {
  RunOptions,
  TemplateRunOptions,
  TransformOptions,
  WriterTransformOptions,
} from './api/transform-options.ts';
export { XsltExecutable } from './api/xslt-executable.ts';
export type { SerializationOptions } from './api/serialization-options.ts';
export { XsltPackage } from './api/xslt-package.ts';
export type { ResultDocument, ResultDocumentHandler } from './api/result-document.ts';
export type { TransformListener, XsltMessage } from './api/transform-listener.ts';
export { ExemplarErrorCode, XsltException } from './errors.ts';
