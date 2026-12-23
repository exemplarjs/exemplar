import type { XdmItem } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import type { ResourceOptions, TemporalOptions } from '@exemplarjs/xpath';
import type { ResultDocumentHandler } from './result-document.ts';
import type { SerializationOptions } from './serialization-options.ts';
import type { TransformListener } from './transform-listener.ts';

/** What every run of a stylesheet may be given, and all that `callFunction` takes. */
export interface RunOptions {
  /**
   * The values of stylesheet parameters, by name: `'size'`, or `'Q{urn:app}size'` for one in a namespace. Each is
   * converted to the parameter's type, as an XPath variable's is, when the stylesheet first reads it; a name the
   * stylesheet does not declare is warned of.
   */
  readonly parameters?: Readonly<Record<string, unknown>>;
  /** The item global variables are evaluated with; the root of the source by default, and none for a run given no source. */
  readonly globalContextItem?: XdmItem;
  /**
   * The JavaScript functions behind the stylesheet's `exemplar:external="yes"` functions, by name such as
   * `'Q{urn:app}user'`; one may give a promise, which the asynchronous methods wait for.
   */
  readonly externalFunctions?: Readonly<Record<string, (...args: never[]) => unknown>>;
  /** The resolvers and documents `doc()` and the like read through. */
  readonly resources?: ResourceOptions;
  /**
   * The current date and time, by default when the run starts, and the implicit timezone. A static expression reads the
   * clock when it is compiled, so this does not change it.
   */
  readonly temporal?: TemporalOptions;
  /**
   * How long the asynchronous methods work, in milliseconds, before they let the event loop run, so
   * that a long transform does not hold it; 50 by default, and 0 to never yield.
   */
  readonly yieldInterval?: number;
  /** Hears the run's messages, its warnings, and the error that ends it; the console by default, and `{}` silences them. */
  readonly listener?: TransformListener;
}

/** What a run that starts with a template may be given besides, and all that `applyTemplates` and `callTemplate` take. */
export interface TemplateRunOptions extends RunOptions {
  /**
   * The mode templates are first applied in; the stylesheet's default mode by default. Any but that and the unnamed
   * mode must be public or final, or have template rules when no `xsl:mode` declares it.
   */
  readonly initialMode?: string;
  /**
   * The values of the parameters of the template the run starts with, by name, each converted to the parameter's type. A
   * name the template does not declare is ignored.
   */
  readonly templateParameters?: Readonly<Record<string, unknown>>;
  /** The tunnel parameters the run starts with, by name, each converted to the type of the parameter that takes it. */
  readonly tunnelParameters?: Readonly<Record<string, unknown>>;
  /** The URI of the principal result, which the URIs `xsl:result-document` writes to are resolved against; without one they stay as written. */
  readonly baseOutputURI?: string;
  /**
   * Receives each secondary result, those `xsl:result-document` writes, once the run has ended; without one they are
   * dropped, with a warning. It may give a promise, which the asynchronous methods wait for before the next result.
   */
  readonly resultDocumentHandler?: ResultDocumentHandler;
}

/** What `transform` and `transformToDocument` may be given: where the run starts, and how its result is written. */
export interface TransformOptions extends TemplateRunOptions {
  /**
   * The named template to start at, in place of applying templates to the source: one that is public or final. Its
   * context item is the source, or the global context item for a run given no source.
   */
  readonly initialTemplate?: string;
  /** The items templates are first applied to, in place of the source: any items, not only a node; not with `initialTemplate`. */
  readonly initialMatchSelection?: Iterable<XdmItem>;
  /** Serialization parameters for the principal result, in place of those its `xsl:output` gives. */
  readonly serialization?: SerializationOptions;
}

/** What `transformToWriter` may be given: every option but those of serialization, which its writer decides. */
export type WriterTransformOptions = Omit<TransformOptions, 'serialization'>;

/** The options a method does not support, given those it does: every other option, each marked. */
type UnsupportedOptions<Supported> = Readonly<Record<Exclude<keyof TransformOptions, keyof Supported>, true>>;

/** The options that say where a run starts, or how its result is serialized, which a method that does either itself does not take. */
const TRANSFORM_ONLY_OPTIONS: UnsupportedOptions<TemplateRunOptions> = {
  initialTemplate: true,
  initialMatchSelection: true,
  serialization: true,
};

/** The options each method that does not take every one has no use for. */
const UNSUPPORTED_OPTIONS = {
  transformToWriter: { serialization: true } satisfies UnsupportedOptions<WriterTransformOptions>,
  applyTemplates: TRANSFORM_ONLY_OPTIONS,
  callTemplate: TRANSFORM_ONLY_OPTIONS,
  callFunction: {
    ...TRANSFORM_ONLY_OPTIONS,
    initialMode: true,
    templateParameters: true,
    tunnelParameters: true,
    baseOutputURI: true,
    resultDocumentHandler: true,
  } satisfies UnsupportedOptions<RunOptions>,
};

/** Raises an InvalidArgumentError naming the options given that a method has no use for, as JavaScript callers may give them. */
export function rejectUnsupportedOptions(method: keyof typeof UNSUPPORTED_OPTIONS, options: TransformOptions): void {
  const unsupported = Object.keys(UNSUPPORTED_OPTIONS[method]) as (keyof TransformOptions)[];
  const refused = unsupported.filter((name) => options[name] !== undefined);
  if (refused.length === 0) return;
  const noun = refused.length === 1 ? 'option' : 'options';
  throw ErrorFactory.create(InvalidArgumentError, `${method} does not take the ${noun} ${refused.join(', ')}`);
}
