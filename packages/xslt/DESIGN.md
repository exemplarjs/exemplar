# @exemplarjs/xslt: design

This document is for developers new to the package. It explains what is built, how the parts fit together, and why they
are built the way they are. It follows the life of one stylesheet, from the XML a user gives to the result of a run, and
adds one idea at a time. XPath, which every expression of a stylesheet is compiled by, has its own design in
[../xpath/DESIGN.md](../xpath/DESIGN.md).

## What the package does

`@exemplarjs/xslt` runs XSLT 3.0 stylesheets over the trees of `@exemplarjs/xdm`. A user compiles a stylesheet once and
runs it as often as they need:

```ts
const executable = new XsltCompiler().compile(stylesheet);

executable.transform(source); // '<html>…</html>', serialized as xsl:output asks
```

Three objects make up the public API:

- an `XsltCompiler` holds the options every stylesheet it compiles shares: the resolver its modules are read through,
  the values of static parameters, whether assertions are checked, and the packages `xsl:use-package` can name;
- an `XsltExecutable` is one compiled stylesheet. Its methods run it and give the result in the shape the caller wants:
  `transform` for the serialized result, `transformToDocument`, `transformToWriter`, `applyTemplates`, `callTemplate`
  and `callFunction`. Each has an asynchronous twin, such as `transformAsync`, for resources and external functions that
  answer later;
- an `XsltPackage` is a package compiled by `compilePackage`, for other stylesheets to use.

## The one idea behind the design

A stylesheet is compiled once and run many times, and within one run each instruction runs many times:

| What runs many times             | Example                                    | Where the time goes                   |
| -------------------------------- | ------------------------------------------ | ------------------------------------- |
| One executable over many sources | A publishing stylesheet over each document | What a run does before its first rule |
| One instruction over many items  | A template rule matched by every paragraph | What the instruction does each time   |

So the package does as much as it can **once, when compiling**: anything that depends only on the stylesheet, and not on
the data. Each XSLT element becomes an object chosen for it, holding what it needs, worked out in advance. When a run
starts, nothing of the compiler is left: no stylesheet tree, no compile-time table, no compiler object.

## The life of a stylesheet

```
 compile time                                                                       run time
 ───────────────────────────────────────────────────────────────────────            ─────────────────────────────────
 XML ─► loader ─► static processing ─► module collector ─► declare ─► compile ─►    XsltExecutable ─► Transform ─► result
                  (use-when, static     (declarations by    package    bodies         │                  │
                   parameters)           precedence)                                  CompiledStylesheet  template calls,
                                                                                                          instructions, outputs
```

1. The **loader** reads each module into an XDM tree and notes where each element starts, for error messages.
2. **Static processing** leaves out what `use-when` excludes, applies shadow attributes such as `_select`, and evaluates
   static variables and parameters in document order.
3. The **module collector** follows `xsl:import` and `xsl:include` and gathers the top-level declarations, each with the
   import precedence of its module. Each module is **validated** as it is read.
4. **Declaring** the package makes every named component known (templates, functions, modes, global variables, keys,
   accumulators, attribute sets), uses the packages it names, and checks what must agree across modules.
5. **Compiling the bodies** turns every template, function and global variable into instructions and expressions. As
   every component is already declared, a body can refer to any of them.
6. The compiler hands what a run needs to a **`CompiledStylesheet`**, which the **`XsltExecutable`** holds. The compiler
   and the stylesheet's trees are then dropped.
7. Each run makes a **`Transform`**, which applies templates to the source, or calls the template or function asked for,
   and sends what the instructions construct to an **output**.

The rest of this document takes these steps in turn.

## Where the code lives

```
 packages/xslt/src/
   api/            XsltCompiler, XsltExecutable, XsltPackage, the destinations of results, final results,
                   the checks of what a run is given, the CompiledStylesheet
   stylesheet/     the loader, static processing, the module collector, validation, XSLT's vocabulary
   compile/        the StylesheetCompiler, declarations, packages, patterns, frames, and in compile/instructions
                   one compile function for each XSLT element; instructions/ and runtime/ import only its types
   instructions/   the Instruction base class and one class for each kind of instruction
   functions/      XSLT's functions, the document readers, fn:transform, and stylesheet function bodies
   runtime/        what instructions, functions and the API share as a run goes:
     core.ts         waiting for values, frames, computeIfAbsent, keys for lists of values
     transform/      the Transform, global variables
     templates/      template calls, modes, template rules and the router that finds them
     patterns/       what patterns are as a run sees them, the router by node kind and name, sibling positions
     indexes/        what is worked out once per tree: xsl:key indexes, the keys of index values, accumulators
     sorting/        sort keys and collations
     expressions/    XSLT's own Expression subclasses, value templates
     names.ts        names resolved at run time
     documents/      documents a run builds, space stripping
     output/         where instructions send what they construct, output definitions
```

A module that only one family of instructions uses lives in that family's folder under `instructions/`; `runtime/` holds
what several parts share.

## The values it works on

The data comes from `@exemplarjs/xdm`: a tree is arrays indexed by node, and an `XdmNode` is a view of an index made
when someone asks for one. Expressions are those of `@exemplarjs/xpath`, which can be asked for their result in several
forms, such as a truth or a plain string, so that `xsl:if` never builds the value of its test. The XPath design explains
both; this package builds on them and does not repeat them.

## Compiling

### The compiler

`XsltCompiler.compile(stylesheet)` reads the modules with the compiler's options, compiles them, and gives an
`XsltExecutable`. `compileAsync` does the same when the resolver answers with promises. `compilePackage` reads the
modules and compiles them once on their own, so their static errors are raised then, but keeps only the modules: an
`XsltPackage` compiles them again for each stylesheet that uses it, with that use's overrides. A package it uses must be
given in `packages`.

The work is done by a **`StylesheetCompiler`**, one for each stylesheet or package being compiled. It holds the
components as they are declared and the helpers that read the stylesheet's attributes as names and types, raising static
errors at the element's location.

### Reading modules

The **loader** builds each module into a tree with the document builder of the compiler's options, and keeps where each
element starts, by node index, so that a static error can name its line and column. A **`ModuleReader`** can read a
module again, to find the character an error in an attribute points at.

**Static processing** happens as each module is read. `use-when` is evaluated in the static context of its element, and
an element it excludes is left out of the copy that is compiled. Static variables and parameters get their values in
document order, so a `use-when` later in the module can read them. A module that `xsl:import` or `xsl:include` names is
read when its declaration is met, as its static variables are in scope after it.

The **module collector** gathers the top-level declarations of every module, each with its import precedence: an
imported module's is lower than its importer's, and lower than that of modules imported after it. **Validation** checks
every XSLT element and literal result element against XSLT's vocabulary (`stylesheet/vocabulary.ts`): what may stand
where, which attributes each element may have, and their values.

### Declaring the package

`declarePackage` takes the declarations in ascending import precedence and:

- works out the visibility of each named component, and the components of the packages `xsl:use-package` names, each
  declared with a compiler of its own;
- checks what must agree across modules, such as two declarations of one global context item;
- finds what may wait (see "Waiting"), from what each function, global variable and template calls and reads;
- declares every template, function, global variable, mode, key, accumulator, attribute set, output definition and
  character map, and leaves each body to compile later.

A template rule's pattern becomes rules in its modes, one for each alternative of the pattern, ranked by import
precedence, priority and declaration order.

### Compiling bodies

Once every component is declared, each body is compiled. An element of a sequence constructor goes to the compile
function for its name, in `compile/instructions/`, which builds an **instruction**. The function is given an
**`ElementCompiler`**: the element, its stylesheet's compiler and the frame, with what compiles the element's attributes
as expressions and value templates.

**Frames and slots.** A template, function or global variable has a **`Frame`** while it compiles: the variables in
scope, the slot each has, and how many slots a call needs. A slot is reused once the variable that had it goes out of
scope. An XPath expression in the body is compiled with the frame's variables in scope, so a variable reference reads a
slot and no name is looked up when running. The frame's region of code also says where the instructions around the code
keep what XSLT makes current for it, such as the current group.

### Instructions

An instruction is an object of a subclass of `Instruction` (`instructions/instruction.ts`):

```ts
export abstract class Instruction {
  readonly location: Location | undefined;
  abstract run(context: DynamicContext, out: Output): Awaitable<void>;
}
```

`run` sends what the instruction constructs to the output, and gives a promise only while something it waits for is
pending. `location` is where its element starts, which its errors are located at.

The compiler chooses one class for each kind of instruction, and for some kinds one for each variant, such as a literal
element and a computed one. It gives the class what it needs, worked out once. An instruction never sees the stylesheet
tree. To learn how an instruction works, a reader opens one file.

```
 <xsl:template match="para"><p><xsl:value-of select="@id"/></p></xsl:template>

   LiteralElementInstruction      <p>
   └─ TextInstruction             xsl:value-of select="@id", asked for a plain string
```

Every subclass ends in `Instruction` and is named after its XSLT element where it has one. The families, each a folder
under `src/instructions/`:

- **Sequences:** `SequenceConstructorInstruction` runs its children in turn and locates each child's errors at the
  child; `ConditionalSequenceInstruction` serves `xsl:on-empty` and `xsl:on-non-empty`. `ValuesInstruction` is the base
  of those that evaluate several expressions in turn and then use the values: `ConditionalSequenceInstruction`,
  `NextIterationInstruction` and `EvaluateInstruction`.
- **Values:** `SortedSelectInstruction` is the base of the two that evaluate `select` and sort its items before using
  them, `ForEachInstruction` and `PerformSortInstruction`. Every other instruction that evaluates `select`, such as
  `SequenceInstruction`, `VariableInstruction` and `CopyOfInstruction`, has a `run` of its own: a base method shared by
  more than four subclasses turns megamorphic.
- **Nodes:** `ElementConstructorInstruction` is the base for those that make an element: `LiteralElementInstruction`,
  `ElementInstruction`, `CopyInstruction`, `DocumentInstruction`. `LiteralAttributesInstruction` and
  `AttributeSetsInstruction` add attributes. `SimpleContentInstruction` is the base for those that make a node of the
  text a value or body gives: `CommentInstruction`, `ProcessingInstructionInstruction`, `NamespaceInstruction`,
  `AttributeInstruction`. `xsl:value-of` is a `TextInstruction`, as text in a sequence constructor is; each holds
  constant text or a value template, which joins the items by the `separator` given. A name given as a value template is
  resolved by a `NodeNameReader` as the instruction runs.
- **Control:** `VariableInstruction`, which writes a slot, `IfInstruction` (`AsyncIfInstruction` where its test may
  wait), `ChooseInstruction`, `ForEachInstruction`, `IterateInstruction` (with `BreakInstruction` and
  `NextIterationInstruction`), `TryInstruction` (with `WithoutRollbackInstruction`), `MessageInstruction` and
  `AssertInstruction`, which share `MessageContent`.
- **Templates:** `TemplateCallInstruction` is the base that evaluates the parameters: `ApplyTemplatesInstruction`,
  `CallTemplateInstruction`, and `NextMatchInstruction` with `ApplyImportsInstruction`, which looks only at imported
  rules. A template's body is its sequence constructor, wrapped where the template needs it: in a `SequenceInstruction`
  of a `ConvertedValue` for its `as` type and a `ContextItemInstruction` for `xsl:context-item`, then in a
  `TemplateBodyInstruction` that binds its parameters (`runtime/templates/template-parameters.ts`). `xsl:call-template`
  binds them itself and runs the content without that wrapper, unless a parameter's value is pending, so that recursion
  through it leaves one frame fewer open.
- **Grouping and merging:** `ForEachGroupInstruction` with a `KeyGrouper` (`group-by`, `group-adjacent`) or a
  `PatternGrouper` (`group-starting-with`, `group-ending-with`); `MergeInstruction` with its merge sources.
- **Strings:** `NumberInstruction`, with a `NumberFormatter` and a `NodeCounter` that counts by the `count` and `from`
  patterns; `AnalyzeStringInstruction`.
- **Results:** `ResultDocumentInstruction` (with `ResultFormat`), `SourceDocumentInstruction`, `EvaluateInstruction`,
  `MapInstruction`, `MapEntryInstruction`, `WherePopulatedInstruction`.

`FailingInstruction` raises an error known when compiling but raised only if it runs: an unknown instruction without a
fallback, an abstract template or attribute set, or an attribute set that uses itself through an override. `NO_OP` is
the one instruction that does nothing, which sequences leave out.

### Expressions and value templates

Every `select`, `test` and expression in a value template is compiled by XPath's `buildExpression`, with the frame's
variables in scope and a static context made for its element. The instruction then asks it for the form it needs:
`xsl:if` for a truth, `xsl:value-of` of one item for a plain string, and most others for the value.

XSLT's own producers of values are XPath `Expression` subclasses too (`runtime/expressions/`), so XPath's forms pass
through them:

- a **`ConstructedValue`** runs a sequence constructor into a sequence, as a function body or a variable with `as` does;
  a **`DocumentValue`** runs one into a temporary document, as a variable without `as` does;
- a sequence constructor that only selects a value, by `xsl:sequence` alone, after variables or in the branches of a
  choice, makes no output: it is XPath's own `LetExpression` or `IfExpression`;
- a **`ConvertedValue`** converts a value to a declared type;
- a **`LocatedExpression`** locates the errors of the expression inside it at the character of the attribute that raised
  them.

What an instruction asks for as text or as an attribute's value is no `Expression`:

- a **value template**, such as `href="{$base}/{@id}"`, is a `ValueTemplate`: `ConstantTemplate`,
  `SingleExpressionTemplate` or `CompositeTemplate`. `constantText` gives the text of a constant one;
- an instruction's attribute that may be a value template, such as a name, a sort order or a collation, is an
  **`AttributeValue`** (`runtime/expressions/attribute-values.ts`). A `ConstantAttributeValue` holds the value worked
  out while compiling; a `ComputedAttributeValue` reads it from its templates as the instruction runs, through an
  `AttributeReader`. A `CheckedReader` reads an attribute that may hold only some values: XTSE0020 for constant text it
  cannot hold, XTDE0030 for computed text. A value made from several attributes, such as the format settings of
  `xsl:number`, is combined by `derivedValueOf`: a `ConstantAttributeValue` when all are constant, else a
  `DerivedAttributeValue` that combines them as the instruction runs.

### Patterns

A pattern, such as `chapter/title | appendix//title[1]`, is parsed as XPath and compiled into its **alternatives**, each
a rule of its own with its default priority. An alternative holds a **`Matcher`**, whose
`matches(item, transform, variables)` says whether an item matches; `variables` are the local variables of the
instruction the pattern is written on, as `xsl:number` and `xsl:for-each-group` have, and undefined for any other
pattern. It also holds what a router can tell of it without running the matcher:

- its **target**: the node kind it matches and, when it names one, the element name;
- its **key conditions**: what its last step's predicates test of the element's name and of one attribute, such as
  `*[contains(@class, ' topic/p ')]`. Every element with the same name and attribute value passes or fails such a
  condition alike, so a router asks it once for each value.

A pattern of nodes is matched back from the node, step by step: each step, filter and set operation is a
**`NodePattern`** that asks the part before it about the nodes it is reached from (runtime/patterns/node-patterns.ts); a
group, such as `(a|b)[1]`, asks an **`OriginTest`** whether it gives the node from one of them, and a step's predicates
are a **`PredicateTest`** (predicate-tests.ts). The compiler only builds these objects, which hold no more than they
read.

A **`PatternCompiler`** compiles the steps, predicates and expressions of one pattern. Its expressions are evaluated in
a focus a **`PatternFocus`** makes: the item alone, with the variables in scope. A dynamic error while matching makes
the item not match (XSLT §5.5.4).

### What is done once

Choosing a class for each variant already removes branches from running. Beyond that, the compiler works out once what a
run would otherwise do every time:

- attribute sets are resolved to their declarations once packages are linked;
- a constant element, attribute, processing-instruction or namespace name is checked once, and a computed one is
  resolved against the namespaces the instruction holds;
- a constant collation, and the comparison of a constant `lang` and `case-order`, are made once and held by the sort key
  (`runtime/sorting/collations.ts`);
- the format settings of `xsl:number` are made once when its format, grouping, letter value and ordinal are constant,
  each format token parsed when first used, and whether the merge keys of every source agree is known when what they say
  of it is constant;
- the output definition of `xsl:result-document` is built once when its `format` and attributes are constant;
- the message of an unknown instruction without a fallback is made when compiling.

### Errors found when compiling

A static error is raised as an `XsltException` with its standard code, a description, the line and column of its
element, and the attribute it is in. A constant name that fails its check raises while compiling: XTDE0820, XTDE0830 and
XTDE0835 in `xsl:element` and `xsl:attribute`, XTDE0855 for `xmlns`, XTDE0890 for processing-instruction names, and
XTDE0905 and XTDE0925 for namespace nodes. Any other dynamic error a constant shows is raised by the instruction when it
runs, as XSLT §2.14 forbids raising it for an instruction that never runs, such as one inside `xsl:if test="false()"`.

## Running

### The executable

An `XsltExecutable` holds a **`CompiledStylesheet`** (`api/compiled-stylesheet.ts`): the templates, modes, global
variables, callable functions and output definition, the space rules, and the other facts a run reads. It holds nothing
of the compiler.

Each method of the executable:

1. **Makes a `Transform`** for the run, with the options given: stylesheet parameters, the initial mode or template, the
   resources and external functions, the listener that hears messages and warnings.
2. **Opens a destination** for the principal result: a tree for `transformToDocument`, a writer for `transformToWriter`,
   a sequence for `applyTemplates` (`api/destinations.ts`).
3. **Starts the run**: applies templates to the source, or calls the template or function asked for.
4. **Delivers the results**: the principal one as the method gives it, and each secondary result, written by
   `xsl:result-document`, to the `resultDocumentHandler`, or a warning that they are dropped when there is none.

### A run

A **`Transform`** (`runtime/transform/transform.ts`) holds what a run keeps beyond any one template call: the settings,
the values of global variables, the run's caches by tree, the secondary results, and its clock for yielding.

**Global variables are evaluated on first use**, each in a call of its own with the global context item as its focus. A
variable that is read while it is being evaluated depends on itself, and raises XTDE0640.

**Source documents are read stripped.** Each document the run reads is read as a copy without the whitespace text that
`xsl:strip-space` strips, made once for the run (`runtime/documents/strip-space.ts`); a document with nothing to strip
is its own copy.

### Template calls

A **`TemplateCall`** (`runtime/templates/template-call.ts`) is one template call of a run, and the environment of every
XPath expression evaluated in it: the current mode, the current template rule, the `Arguments` passed, which hold the
tunnel parameters too, the captured groups of `xsl:analyze-string`, the current group, and whether its output is
temporary. It never changes: entering another call, or a part of this one with other state, makes another. So nothing is
put back when a call returns, raises an error or waits for a promise. XSLT's functions find it as `callOf(context)`.

Within a call, a template's variables are an array of slots, sized when compiling (`createFrame`). A loop such as
`xsl:for-each` moves one context of its own from item to item, as XPath's loops do with a frame.

### Applying templates

A **`Mode`** holds its template rules, what it does with an item no rule matches, and how it treats several matches.

To find the rule for an item, its **`TemplateRouter`** asks a **`PatternRouter`** for the rules that can match the item,
best first, and runs their matchers in turn. The pattern router routes by node kind and element name code, once for each
name table it meets, and by the key conditions of the rules for an element's name: for
`*[contains(@class, ' topic/p ')]`, it reads the element's `class` once and answers for every rule that tests it.
`xsl:next-match` and `xsl:apply-imports` ask for the best rule ranked below the current one.

When no rule matches, the mode's **`BuiltInRule`** runs: the one its `on-no-match` names, chosen when the mode is
declared (`instructions/templates/built-in-rules.ts`). It is not a template, so an unmatched item makes no call of its
own.

### Outputs

Instructions send what they construct to an **`Output`** (`runtime/output/`): elements and attributes as events, and the
items of sequences.

| Output           | Used for                                                    | What it does                                             |
| ---------------- | ----------------------------------------------------------- | -------------------------------------------------------- |
| `TreeOutput`     | A temporary document, a final result kept as a tree         | Builds a tree                                            |
| `SequenceOutput` | A function's result, a variable with `as`, `applyTemplates` | Keeps items; a node at the top becomes a tree of its own |
| `WriterOutput`   | A result only serialized, by `transformToWriter`            | Writes to a stream writer, with no tree                  |
| `MarkupOutput`   | A result serialized by the HTML or XHTML method             | Writes to a markup writer, with no tree                  |

`ContentOutput`, the base of all but `SequenceOutput`, applies XSLT's rules for content: adjacent atomic values become
text separated by spaces, nodes are copied, a later attribute replaces an earlier one of the same name, and elements and
attributes get the namespace declarations their names need. An element copied as a child of another copy with the same
list of namespaces usually has them in scope already, and then they are not added one by one.

### Keys and accumulators

A key is indexed for a tree the first time `key()` asks about that tree, and the index is kept for the run
(`runtime/indexes/key-indexes.ts`). An index holds the nodes by the index key of each value: numbers by their value as
doubles, strings under the key's collation, other values as `eq` compares them. A key whose patterns all name their
element is built from the tree's elements by name, without walking the tree.

An accumulator's values are worked out for a whole tree the first time one is asked for, by one walk in document order
(`runtime/indexes/accumulators.ts`).

### Locating errors

An error raised while running is located at the element of the instruction that raised it, and where possible at the
character of the attribute.

- **The owner locates its child's errors.** An instruction leaves its errors to whatever runs it, which catches them in
  its own method and calls `errorAtInstruction(error, child)`. The innermost location wins. A helper that ran the child
  and located its errors would add a call frame for each level of the stylesheet, and deep recursion would run out of
  stack sooner.
- **An expression locates its own.** A `LocatedExpression` holds its attribute's text, where its element starts and the
  module's reader, and locates an error at the character it was raised at (`errors.ts`).
- **A full call stack is named.** The engine's error for a full stack becomes `STACK_OVERFLOW`, located where it is
  first seen, and carried out of the run uncaught.

### Waiting

A resource reader or an external function may answer with a promise. The design keeps the cost of that away from what
cannot wait:

- **What may wait is found when compiling.** `analyzeAsync` finds the functions, global variables and templates that
  call or read something that may wait, resolving an overriding function's calls as its body is compiled, with
  `xsl:original` the function it replaces. A used package is analyzed first, and gives what may wait in it to the
  analysis of what uses it. Only the expressions of what may wait are marked `isAsync`, and only those are asked by
  `evaluateAsync`, in a run that waits. The resources and globals that code which cannot wait reads are fetched before
  such a run; the compiler adds them to its `StylesheetRequirements` (`compile/stylesheet-requirements.ts`), to which
  unreachable code adds nothing.
- **One path for both kinds of run.** `run` gives `Awaitable<void>`: nothing, or a promise while something is pending. A
  run that waits and one that does not run the same code. Where a value is needed at once, as in a pattern or a key, a
  promise raises `PROMISE_NOT_AWAITED`.
- **Waiting takes little recursion depth.** A template or function that may wait leaves at most one frame more open than
  one that cannot, as long as nothing is pending. An instruction asks for a value and waits for it in the one method, as
  each frame left open on every level counts.
- **A long run yields.** The asynchronous methods count down **ticks** at each item of a loop and each
  `xsl:call-template`. When they run out, the run reads the clock, and once its **yield interval** has passed it lets
  the event loop run. Output that a value is waiting for, such as a variable's content, never yields. The synchronous
  methods never yield.

## Functions

XSLT's functions are added over XPath's in two layers:

- the functions that hold nothing of one stylesheet, such as `system-property` and `regex-group`, are built once
  (`xsltLibrary` in `functions/xslt-functions.ts`);
- those that read one stylesheet, such as `key` and `accumulator-before`, are made for each stylesheet, over the first
  (`stylesheetFunctions`).

Like XPath's own, they are **prepared** for each place they are called from, and given an `EvaluationContext`: the
namespaces, base URI, default collation and decimal formats of that place, with the compiler state and the package's
functions for `function-lookup`. The compiler keeps one for each element (`compile/element-context.ts`), shared by its
expressions; an element that changes none of these shares its parent's. Those that read the code around their call, such
as `current()` and `current-group()`, also read the `ExpressionHost` of the expression they are in (`compile/frame.ts`),
which XPath passes on as the static context's `host`: its `current()` slot, and the region of code it is written in. A
frame's region says whether the code never waits, whether it already runs with temporary output, where the instructions
around it keep the current group and merge group, which global variable it gives the value of, whether it is
unreachable, as an `xsl:fallback` checked only for static errors, what `xsl:original` refers to in an override's body,
and whether it is a static expression, whose static context §9.7 sets. A component's body starts with its region, and an
instruction changes it for what it contains; nothing about the code being compiled is set on the compiler.

Temporary output and the current output URI are apart (§25.2, §25.3.1). A variable's value, a parameter and a sort key
write temporary output, where `xsl:result-document` is an error, but keep the current output URI, so that it can be
passed on as a tunnel parameter. Functions, global variables, keys, accumulators and patterns run on the run's function
call, which writes temporary output and has no output URI, so `current-output-uri` reads the URI of the call. Only
constructed content that starts temporary output switches the run's call as it starts; a select writes nothing, and code
already in temporary output needs no switch.

A **stylesheet function** runs its body in a call of its own, its parameters in the first slots of its frame. One that
says `cache="yes"` or `new-each-time="no"` keeps its results for the run, by its arguments. One declared with
`exemplar:external="yes"` calls the JavaScript function the run is given for it, converting the arguments and result by
their declared types.

The document readers, `doc`, `document` and `collection`, read each document stripped by the space rules of the package
that calls them. `fn:transform` compiles and runs another stylesheet, keeping the stylesheets it compiles in the
resource pool of the evaluation.

## Serialization

An **output definition** is a map of the values of the serialization parameters that `xsl:output`, `xsl:result-document`
and the run's options give, with the characters its character maps map (`runtime/output/output-format.ts`). A final
result is serialized by XPath's serializer with the parameters its definition gives (`api/final-results.ts`). A result
that is only serialized, by an XML, HTML or XHTML method the definition names and with nothing asked that the writer
does not do, is written straight to a writer as it is constructed, with no tree built.

## Errors

Every error a user sees is an `XsltException`, an `XPathException` with the location in the stylesheet: the line and
column of the element, and the attribute where it was raised. Errors are made only through `ErrorFactory.create`, so
every one is built the same way. A listener given to a run hears its messages and warnings, and the error that ends it;
a warning that many items raise is heard once. The console stands in where no listener is given
(`api/console-listener.ts`). It is chosen only where a user calls the API: a run `fn:transform` starts speaks to its
caller's listener, and the error that ends it is the caller's to catch.

## What is kept, and for how long

The package keeps state only on objects the user can drop, never in module variables, so nothing grows for the life of
the process.

| What                                                                    | Kept on                        | For how long                  |
| ----------------------------------------------------------------------- | ------------------------------ | ----------------------------- |
| Templates, modes, functions, global variable declarations               | The executable's stylesheet    | The executable's life         |
| A mode's routes by node kind and name                                   | The mode's router              | The executable's life         |
| Collations, the document builder `fn:doc` uses by default               | The `CompilerState`            | The executable's life         |
| Global variable values                                                  | The `Transform`                | One run                       |
| Key indexes, accumulator values, stripped copies of documents           | The `Transform`, by tree       | One run, while the tree lives |
| The results of a function that keeps them                               | The `Transform`                | One run                       |
| A tree's elements by name, once name steps have walked it several times | The tree                       | The tree's life               |
| Stylesheets `fn:transform` compiles                                     | The evaluation's resource pool | One evaluation, up to 16      |

`test/api/retention.node.test.ts` checks that an executable keeps no `StylesheetCompiler`, compile `Frame` or stylesheet
tree.

## Rules the design keeps

Each of these is tested or checked. Any change has to keep them.

- **Nothing of the compiler is kept by a run.** An instruction holds compiled parts, resolved declarations, plain values
  worked out when compiling, frozen namespaces, and `Location`s: never the `StylesheetCompiler`, a stylesheet node or
  tree, a compile `Frame` or a `StaticContext`.
- **What is kept is a class, not a closure.** V8 gives all closures made in one function one shared context, holding
  every variable any of them captures, so a closure kept for the run keeps whatever its siblings read. A closure that
  must be kept is made in a module helper, or is an arrow field that captures only `this`.
- **One class for each kind, chosen once.** An instruction never asks, as it runs, which variant it is.
- **Owners catch inline where recursion runs.** On the synchronous paths recursion runs through, a child's errors are
  located in the owner's own method, since a helper costs a frame on every level, not speed. `runInstruction` serves the
  rest: a template rule's body, continuations after a wait, and instructions recursion seldom runs through, such as
  `xsl:try` or `xsl:merge`.
- **A call leaves few frames open.** Recursion depth is bounded by the bytes of the frames left open while a template
  runs, not by how many methods run, so a call's parameters and context are made by methods that return first.
  `xsl:call-template` leaves only its own `run` open. `xsl:apply-templates` leaves its `run`, the `applyTemplates` loop,
  `runInstruction` for the rule's body and, for a rule with parameters, `TemplateBodyInstruction`, as running the body
  in the loop or binding outside that instruction was slower. A built-in rule runs straight from the loop.
  `xsl:next-match` and `xsl:apply-imports` still go through the base class's `run` and `call`.
- **Hot methods stay small and public.** Rare cases go in methods of their own, `#` methods are kept off the classes
  that run most, and imported enum members are copied into module constants.
- **A hot call site should see one kind of callee.** Where many cases share one shape, one class serves them through a
  field.
- **A pattern never waits**, and an error while matching makes the item not match.
- **No dynamic error for an instruction that never runs** (XSLT §2.14), except the constant names listed above.
- **Run-time state lives on a collectable instance**, such as the `Transform`, never in a module variable.

## Working on the package

- A new instruction is a class in the folder of its family under `src/instructions/`, a compile function in
  `src/compile/instructions/`, and tests in `test/integration/instructions/`. Its name ends in `Instruction`.
- Integration tests run in three execution modes: synchronously, asynchronously, and asynchronously with `w:wait` giving
  promises, so that every instruction is tested on both paths of `Awaitable`.
- A spec rule a test pins names its section in the test's title; a choice the spec leaves open says "(exemplar's
  choice)".

**How to measure.** Every change is checked against both conformance suites, XSLT 3.0 and XPath 3.1, run synchronously
and asynchronously. A change to what runs is timed on the benchmark's `xslt-xml` workload over every dataset, and a
change to compiling on `xslt-compile`, with the built package, in fresh processes, taking turns with the version it is
compared with. A change to how instructions dispatch is also timed after the process has transformed another document,
as a long-running server does: the code V8 optimized on that document is slower on the next, so a fresh process flatters
it. A change to what is kept is checked with a heap snapshot of a compiled executable.
