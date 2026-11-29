import { XS_NAMESPACE } from '@exemplarjs/xdm';
import { functionLibrary } from '@/api/xpath-compiler';
import { BuildContext } from '@/build/build-context';
import { build } from '@/build/builder';
import type { Expression } from '@/expressions/expression';
import { codepointCollation } from '@/functions/collations/collation';
import { CompilerState } from '@/static/compiler-state';
import { StaticContext } from '@/static/static-context';
import { parseXPath } from '@/syntax/parser';

/** A build context for an expression with XPath's own functions and no declared variables. */
export function buildContextFor(text: string): BuildContext {
  const staticContext = new StaticContext({
    text,
    namespaces: new Map([['xs', XS_NAMESPACE]]),
    defaultElementNamespace: '',
    baseURI: undefined,
    defaultCollation: codepointCollation,
    functions: functionLibrary(),
    variables: new Map(),
    compilerState: new CompilerState(),
  });
  return new BuildContext(staticContext, 0);
}

/** The expression object the builder makes of an expression. */
export function built(text: string): Expression {
  return build(parseXPath(text), buildContextFor(text));
}
