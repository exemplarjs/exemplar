import { XS_NAMESPACE } from '@exemplarjs/xdm';
import { functionLibrary } from '@/api/xpath-compiler';
import type { XPathCompilerOptions } from '@/api/xpath-compiler-base';
import { BuildContext } from '@/build/build-context';
import { build } from '@/build/builder';
import type { Expression } from '@/expressions/expression';
import { codepointCollation } from '@/functions/collations/collation';
import { CompilerState } from '@/static/compiler-state';
import { EvaluationContext, StaticContext } from '@/static/static-context';
import { parseXPath } from '@/syntax/parser';

/** What a test may set of the static context an expression is built in. */
type BuildOptions = Pick<XPathCompilerOptions, 'xpath10Compatible'>;

/** A build context for an expression with XPath's own functions and no declared variables. */
export function buildContextFor(text: string, { xpath10Compatible = false }: BuildOptions = {}): BuildContext {
  const functions = functionLibrary();
  const evaluationContext = new EvaluationContext({
    namespaces: new Map([['xs', XS_NAMESPACE]]),
    defaultElementNamespace: '',
    baseURI: undefined,
    defaultCollation: codepointCollation,
    decimalFormats: undefined,
    compilerState: new CompilerState(),
    functionLookupLibrary: functions,
  });
  const staticContext = new StaticContext({ text, evaluationContext, functions, xpath10Compatible });
  return new BuildContext(staticContext, 0);
}

/** The expression object the builder makes of an expression. */
export function built(text: string, options?: BuildOptions): Expression {
  return build(parseXPath(text), buildContextFor(text, options));
}
