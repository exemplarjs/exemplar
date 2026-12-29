# @exemplarjs/xpath: design

This document is for developers new to the package. It explains what is built, how the parts fit together, and why they
are built the way they are. It follows the life of one expression, from the text a user gives to the result they get
back, and adds one idea at a time.

## What the package does

`@exemplarjs/xpath` runs XPath 3.1 expressions over the trees of `@exemplarjs/xdm`. A user compiles an expression once
and evaluates it as often as they need:

```ts
const compiler = new XPathCompiler();
const titles = compiler.compile('//book[price > $max]/title', { variables: { max: 'xs:decimal' } });

titles.evaluateStrings(doc, { variables: { max: 10 } }); // ['Dune']
```

Two objects make up the public API:

- an `XPathCompiler` holds what every expression it compiles shares: namespaces, the base URI, the default collation,
  the functions, and options such as XPath 1.0 compatibility;
- an `XPathExecutable` is one compiled expression. Its methods run it and give the result in the shape the caller wants:
  `evaluate` for XDM values, `evaluateStrings`, `evaluateNumber`, `evaluateBoolean`, `evaluateJS` and others. Each has
  an asynchronous twin, such as `evaluateAsync`, for documents that arrive later.

## The one idea behind the design

An expression is compiled once and evaluated many times, in one of two ways:

| How it runs                       | Example                                              | Where the time goes                   |
| --------------------------------- | ---------------------------------------------------- | ------------------------------------- |
| One evaluation over many items    | A query over a whole document                        | What is done for each item            |
| Many evaluations over a few items | `test`, `select` and value templates in a stylesheet | What is done to start each evaluation |

So the package does as much as it can **once, when compiling**: anything that depends only on the expression, and not on
the data. And for what must happen when running, it chooses code that does as little as possible for each item.

Most of what follows is one of those two things.

## The life of an expression

```
 compile time                                                      run time
 ─────────────────────────────────────────────────────             ─────────────────────────────────────────────
 text ─► parser ─► syntax tree ─► builder ─► expression objects ─► XPathExecutable ─► dynamic context ─► result
                                     ▲                                  │                    ▲
                              static context                       variables in       tree, resources,
                         (namespaces, functions, ...)             from JavaScript       the clock
```

1. The **parser** turns the text into a **syntax tree**: one node for each part of the expression, as written.
2. The **builder** turns the syntax tree into a tree of **expression objects**, one object for each part, in the
   **static context**: everything known before the expression runs, such as its namespaces and functions.
3. The compiler wraps the top expression object in an **`XPathExecutable`**.
4. Each evaluation makes a **dynamic context**: the context item, the variables' values and the environment of the run.
   It asks the top expression object for its result, and converts the result for the caller.

The rest of this document takes these steps in turn.

## Where the code lives

```
 packages/xpath/src/
   api/            XPathCompiler, XPathExecutable, typed variables, converters, XPathException
   syntax/         the lexer, the parser and the syntax tree
   static/         the static context, name resolution, sequence types, subtyping, the compiler's state
   build/          the builder
   types/          static types
   expressions/    one class for each kind of expression, a folder for each family
   runtime/        the dynamic context, streams, tree walks, comparisons, casts, function items, the resource pool
   functions/      the function library: signatures, implementations, collations, regular expressions, formatting
   groups/, lean/  the function groups, and the compiler that loads only the groups it needs
   serialization/  fn:serialize and its output methods
   resolvers/      ready-made collection resolvers
```

Each expression class has a file of its own and a test file of its own.

## The values it works on

The data comes from `@exemplarjs/xdm`, and two facts about it shape this package.

**A tree is arrays indexed by node.** Every node is an index, and its kind, name, parent and text are read from arrays
at that index. An `XdmNode` object is only a view of an index in a tree, made when someone asks for one. So code that
walks a tree can work on indexes and make node objects only for what it returns.

**A value is a sequence of items.** An `XdmValue` is a small object read with `length`, `at()` and iteration. It takes
one of three forms: one item, an array of items, or a node sequence, which holds a tree and its nodes' indexes and makes
each node object only when it is read. An atomic value, such as a string or an integer, is an `XdmAtomicValue` object.
Integers are exact at any size, and decimals have no rounding error.

Making an object for every item is often the largest cost of an expression. Much of the design is about not making them
when nobody needs them.

## Compiling

### The compiler

`XPathCompiler.compile(text, options)` does four things:

1. **Declares the variables** the expression uses. Each takes the next slot in an array, and a variable declared with a
   type, such as `{ max: 'xs:decimal' }`, keeps that type. TypeScript also reads the declarations, so a call that gives
   `max` a string does not compile.
2. **Parses** the text.
3. **Builds** the expression objects in a static context made from the compiler's options.
4. **Wraps** them in an `XPathExecutable`.

The compiler keeps the executables it makes, by expression and variables, so compiling the same text twice gives the
same object. The `cache` option turns this off.

`@exemplarjs/xpath/lean` has a compiler with only the core functions and the function groups it is given, so that a
bundle carries only what it uses. Its `compileAsync` finds the functions an expression names, loads the groups it lacks,
and then compiles.

### Parsing

The **lexer** splits the text into tokens and the **parser** reads them into a syntax tree. The syntax tree is a
discriminated union of node types that end in `Syntax`, such as `PathSyntax` and `ComparisonSyntax`. Each node keeps the
span of text it came from, for errors.

The parser knows the grammar and nothing else. XPath reserves no keywords, so the lexer leaves `div` and `if` as names
and the parser decides from where they stand. Abbreviations are expanded: `//` becomes a `descendant-or-self::node()`
step, `@id` an attribute step, `a => f(b)` the call `f(a, b)`, and `?key` the lookup `.?key`.

### The static context

The `StaticContext` holds everything an expression may depend on that is known before it runs:

- the namespaces in scope, and the default element namespace;
- the base URI and the default collation;
- the functions that can be called, as a `FunctionLibrary`;
- whether XPath 1.0 compatibility mode is on;
- the **compiler state**, which holds what every expression of one compiler shares, such as the collations their URIs
  name.

What belongs to the place an expression is written (its namespaces, default element namespace, base URI, default
collation and decimal formats) the static context takes from an `EvaluationContext`, which the functions it prepares
keep. It also carries what the compiler shares with them: the compiler state, and the library `function-lookup` finds
functions in. A host shares one among the expressions written in one place: the `XPathCompiler` makes one for all it
compiles, and the XSLT compiler one for each element of a stylesheet that changes what its parent's holds.

Names are resolved against it while building. Sequence types, such as `xs:integer*` or `element(book)`, become
**matchers**: objects that test a value against the type, and that keep the type's shape so that one type can be
compared with another.

### Building expression objects

The **builder** (`build` in `src/build`) walks the syntax tree and makes an expression object for each node. Each kind
of expression has a class of its own, in a folder for its family: `values`, `navigation`, `operators`, `control`,
`functions`, `types` and `structures`. They all extend `Expression`.

```
 a/b[@id = 'x']
   PathExpression
   ├─ AxisStep         child::a
   └─ AxisStep         child::b, with the condition:
      └─ NodeStringComparison
         ├─ AxisStep   attribute::id
         └─ Literal    'x'
```

A class holds everything about one kind of expression: how it runs, and every shortcut it can take. To learn how a
comparison works, a reader opens one file. Only the builder knows both syntax and expression classes; an expression
object never sees syntax.

The class of each part is chosen once, when building, and never changes. That is how decisions move out of evaluation:
the builder looks at what it knows of a part and picks the class that does the least work for it. The next sections are
about what it knows, and then what it does with that.

### What the builder knows of each part

Every expression object carries three facts, worked out once.

**Its static type.** A static type says what kind of items a part gives and how many there may be:

```ts
interface StaticType {
  readonly items: 'nodes' | 'atomic' | 'any';
  readonly cardinality: 'one' | 'optional' | 'many';
  readonly atomicType?: AtomicType; // xs:string, xs:integer, ... when known
  readonly isOrdered?: boolean; // nodes in document order, each once
  readonly nodeKind?: NodeKind; // attributes for `@id`, elements for `para`, when known
}
```

A static type is always a bound, never a guess. Where nothing is known, the type is "any items, any number", and the
code stays general. Each class works out its type from its parts:

```
 //text()/string-length(.)
   //text()           nodes, many
   .                  one node            (each step gives the next one node as its focus)
   string-length(.)   one xs:integer      (the function's declared result)
   the whole path     xs:integer, many
```

The types come from literals, steps, function signatures, casts, and variables: a `let` or `for` variable has the type
of what it is bound to, and a declared variable has its declared type. They also come from the **focus type**, the type
of the context item where a part runs, which the builder passes down: a path gives each step the type of the step
before, and a step gives its predicates one node.

A declared type can be trusted because the value is converted to it before the expression runs: the executable converts
each variable it is given to the type declared for it.

**What it reads of its focus.** The **focus** is the context item, its position, and the size of the sequence it came
from. Each part says which of these it reads, as bits:

| Bit              | Read by                                              |
| ---------------- | ---------------------------------------------------- |
| `READS_ITEM`     | `.`, a step, `name()`                                |
| `READS_POSITION` | `position()`                                         |
| `READS_SIZE`     | `last()`                                             |
| `READS_ROOT`     | `/`, which reads only the root of the context's tree |
| `READS_NOTHING`  | `$name`, `'text'`, `count($list)`: none of the focus |

This shows the builder that a predicate does not care where a node is (`[@id]`), or that a part of a loop is the same
each time round (`$codes` in `[@type = $codes]`).

**Whether it may wait.** A part that reads a resource, such as `doc($uri)`, may have to wait for it. `isAsync` is true
for such a part and every part around it. It is false for nearly every expression people write. "Waiting for resources",
below, explains what it changes.

### What the builder does with it

**Function calls.** A function's arguments must be converted to its parameters' types. The builder chooses how, for each
argument, from its static type:

| What the argument's static type says                     | What is done at each call              |
| -------------------------------------------------------- | -------------------------------------- |
| It always fits the parameter: `xs:string` given a string | Nothing: no check, no conversion       |
| Nodes of a kind, for a parameter that asks for the kind  | Nothing: `*` fits `element()*`         |
| One node, given for an `xs:string` parameter             | The node's string value, read directly |
| Anything else                                            | The full function conversion rules     |

The same test serves wherever a value has a declared type. The XSLT compiler asks it of a variable's `select` against
its `as`, and of a stylesheet function's body against its declared result, and leaves the conversion out where it holds.

**Calls on plain values.** Most functions people call take strings and give a string or a truth. Such a function is
written once, on plain values, and its signature says how it is called: each parameter's declared type has a **plain
kind**, and so has the result.

| Declared type               | Plain kind            | The argument is asked by |
| --------------------------- | --------------------- | ------------------------ |
| `xs:string`, `xs:string?`   | A string, or nothing  | `evaluateAsString`       |
| `xs:string*`                | A list of strings     | `evaluateAsStrings`      |
| `xs:integer`, `xs:integer?` | A number, or nothing  | `evaluateAsInteger`      |
| `xs:double`, `xs:double?`   | A number, or nothing  | `evaluateAsNumber`       |
| `xs:boolean`                | A boolean (as result) |                          |
| Any other type              | None: an XDM value    | `evaluate`               |

One class, `PlainCall`, serves every such function. For each argument the builder decides once how it is given:

```
 contains(@class, 'x')              asked for its truth by xsl:if
   PlainCall
   ├─ @class    at most one node    -> asked for its string, read from the tree
   └─ 'x'       one xs:string       -> asked for its string, made once
   no node, no value object and no list is made

 contains($anything, 'x')           $anything has no static type
   the same PlainCall
   ├─ $anything  -> evaluated and converted by the function conversion rules, then unwrapped
   └─ 'x'        -> asked for its string
   a wrong type raises the error any call raises
```

The call answers the form its result's kind names with what the function gives, and makes an XDM value only for
`evaluate`. A function item of the same function, as `contains#2` is, calls the same implementation with its arguments
unwrapped and its result wrapped.

A definition may name a kind where its parameter's type is wider than what it reads: `fn:string` declares `item()?` and
reads a string. A function of the context item, as `normalize-space()` is, is the same function given `.` as its
argument. A form may also be narrower than its function and say when it holds: `sum` adds plain numbers where its
argument is known to be integers, and `distinct-values` compares plain strings where its argument is known to be strings
and strings compare by code points.

`name()`, `local-name()` and their kin read a name from the tree for a focus held by index, in a class of their own
(`NodeToStringCall`).

**Calls of functions with a body.** A function whose body is an expression, as a stylesheet function's is, gives the
builder the body and what makes its context from the arguments. A call of it (`BodyCall`) asks the body for the form the
call is asked for: `xsl:if test="f:is-empty(.)"` asks the body for its truth, with no value made between.

Functions that read only the start of their argument get classes that ask only for that: `boolean` and `not` ask for
truth (`TruthCall`), `count` for the count (`CountCall`), and `exists`, `empty`, `head`, `zero-or-one` and `exactly-one`
for the first item or two (`FirstItemsCall`). Each function's definition says which of these it is, so the builder holds
no list of function names.

**Comparisons.** `=` between two sequences is true when any pair of items compares true. Done in general, that means
atomizing both sides into arrays and comparing every pair. Most comparisons people write are narrower, and the builder
picks a class for the narrow case:

| Written                      | Class                   | What it does                                                     |
| ---------------------------- | ----------------------- | ---------------------------------------------------------------- |
| `count(para) > 5`            | `CountComparison`       | Counts only as far as decides it: six paragraphs                 |
| `$n = (1 to 10)`             | `RangeComparison`       | Compares with the range's two ends                               |
| `@id = $person/@id`          | `NodeStringComparison`  | Each node's text against text, or nodes, the same for every node |
| `@n > 5`                     | `NodeValueComparison`   | Each node's text against a value that is the same for every node |
| `local-name() = $name`       | `StringValueComparison` | One plain string against a value that is the same for every node |
| `$a eq $b`                   | `ValueComparison`       | The value comparison, as written                                 |
| Anything else with `=`, `<`… | `GeneralComparison`     | The general rule                                                 |

"The same for every node" is read from the focus bits: the other side reads nothing of the focus. `@id = //x/@ref` reads
the root of the focus, so it takes the general route. The classes that compare nodes or a string stop at the first item
that compares true.

**Predicates.** A predicate that is a number picks a position; anything else is a condition. The builder tells them
apart from the static type and the focus bits:

| Predicate                  | Class                      | Meaning                                          |
| -------------------------- | -------------------------- | ------------------------------------------------ |
| `[1]`, a literal integer   | `LiteralPositionPredicate` | The item at that position                        |
| `[last()]`                 | `LastPredicate`            | The last item                                    |
| `[@id]`, `[@type = 'a']`   | `ConditionPredicate`       | Reads no position and cannot be a number: a test |
| `[position() < 3]`, `[$n]` | `PositionalPredicate`      | Anything else, decided item by item              |

**Other choices.**

- A cast of a literal, such as `xs:date('2024-01-01')`, is made once, and the result is a literal. A cast that fails is
  left to evaluation, which raises the error only if the expression runs, as the rules require.
- A literal makes its string once.
- In XPath 1.0 compatibility mode, arithmetic and argument conversion use classes of their own (`CompatibleArithmetic`),
  and a general comparison compares by the mode's rules, as the mode changes values before they are compared or
  converted. Plain forms are not used there.
- A part of a predicate or loop that is the same every time, and a part that may wait, are each built in a special way.
  "Parts that are the same each time" and "Waiting for resources" describe both.

### Errors found when compiling

A static error, such as `XPST0003` for bad syntax or `XPST0017` for an unknown function, is raised as an
`XPathException` with its standard code, a description, the span of text it was found in, and the line and column where
the span starts.

## Running

### The executable

Each method of `XPathExecutable` does the same three things:

1. **Makes a dynamic context.** It converts each variable the caller gives from JavaScript to XDM, to the declared type,
   and puts it in its slot. It makes an **environment** for the evaluation: the current date and time, the implicit
   timezone, and a **resource pool** for the documents it reads. The clock is read when an expression first asks for the
   date or time, which then stays the same for the whole evaluation. The pool makes its tables when a resource is first
   read. Most expressions do neither, so an evaluation of a small expression costs little more than the expression.
2. **Asks the top expression for its result**, in the form that fits the method (see "Forms").
3. **Converts the result** for the caller: to strings, numbers, a boolean, or JavaScript values. **Converters**, given
   to the compiler by type name, change how atomic values cross between JavaScript and XDM in both directions.

An error from the data model, raised deep inside, is turned into an `XPathException` here, so the caller sees one kind
of error.

### The dynamic context

A `DynamicContext` holds:

- the **focus**: the context item, its position and the size;
- the **variables**, as an array indexed by slot. A `let` or `for` writes its variable's slot as it runs, and a variable
  reference reads it, so no names are looked up when running;
- the **environment**, which stays the same for the whole evaluation.

Changing the focus makes a new context that shares the variables and the environment. That is cheap, but not free.

**The focus as a node index.** When the context item is a node with a node index in its tree (any node but an attribute
or a namespace node), the context also holds the tree and the index, as `tree` and `node`; an attribute is held as its
tree and attribute index, as `attributeTree` and `attribute`. A step reads them and walks the tree from the index, and
`.`, `string()` and `local-name()` read the tree's text and names, so no node object is made for the focus. The item
itself is made only when an expression asks for it.

**Frames.** A step's condition, such as `[@type = 'a']`, is asked of every node the step reaches, a predicate of every
item it filters, and the right side of `!` of every item of its left. Making a context for each would cost more than
many tests. So the loop takes one context of its own, a **frame**, and moves it from item to item:
`moveToNode(tree, index)` for a node by index, `moveToAttribute(tree, index)` for an attribute by index,
`moveToItem(item)` for any item, and `moveToItemIn(items, index, size)` where the expression may read its place.

```
 //item[@type = 'a']
   the step walks descendants by index:    1047, 1052, 1060, ...
   the frame moves to each:                moveToNode(tree, 1047); condition asked; moveToNode(tree, 1052); ...
   no XdmNode is made for an item that fails
```

A frame is moved only once what was asked of it at the item before is used up: a truth, a string, a number, or a value
whose items are already made. The one result that outlives its item's turn is a function item that reads the focus, as
`name#0` and `position#0` give, so it takes a copy of the focus when it is made (`DynamicContext.copy`):

```
 (//book ! string#0) ! .()
   the frame moves to each book; each string#0 keeps a copy of the focus it was made in
   so the calls give each book's own string, not the last book's
```

### Forms: asking for a result in the shape it is needed

The simplest way to run an expression is to ask for its whole value: a sequence of items, each read as an object. That
is often more than the caller needs. `count(//para)` needs a number, not the paragraphs. `xsl:if test="@id"` needs to
know whether there is an `id`, not to have one. `xsl:value-of select="@id"` needs text.

So an expression can be asked for its result in several **forms**. Each is a method of `Expression`:

| Method                  | Gives                                                    |
| ----------------------- | -------------------------------------------------------- |
| `evaluate`              | Every item, as an array                                  |
| `iterate`               | The items one at a time, only as far as the caller reads |
| `evaluateItem`          | The first item, or none                                  |
| `effectiveBooleanValue` | Its truth                                                |
| `count`                 | How many items                                           |
| `evaluateAsString`      | The first item's string, as a plain JavaScript string    |
| `evaluateAsStrings`     | Every item's string, as plain strings                    |
| `evaluateAsInteger`     | The first item as a plain number, when it is an integer  |
| `evaluateAsIntegers`    | Every item as a plain number, when each is an integer    |
| `evaluateAsNumber`      | The first item as a double, for an expression of numbers |

A class must write `evaluate`. The base class makes every other form from it, so every expression has every form, and a
missing override costs time, never a wrong answer. A class overrides a form where it can do less work:

- a step counts its nodes without making them, and tells whether it has any by finding the first;
- `@id` gives its string straight from the tree's text;
- `count(X)` asks `X` for its count, and `exists(X)` asks `X` for its truth;
- `if`, `let` and a cached part (below) pass on the form they are asked for to their parts.

The caller asks for the form it needs. `XPathExecutable.evaluateBoolean` asks for truth, `evaluateStrings` for plain
strings, and `evaluateString` asks an expression of at most one item for its string.

**Plain values.** A plain value is a JavaScript string or number, not wrapped in an XDM value object. Forms that give
plain values let a chain of expressions pass strings and numbers from one to the next with nothing made between them.
`sum(//text()/string-length(.))` runs this way:

```
 PlainCall                     sum, adding plain integers
 └─ MappedPath                 one plain integer for each node, asked of its last step
    ├─ PathExpression          //text(), on node indexes
    └─ PlainCall               string-length, from the node's text to a number
```

No value object is made for any text node's length, and none for the sum until the end.

With the focus held as an index, the ordinary forms answer from the tree: a step walks from the index, `.` gives the
string of a node from the tree's text, and `string()`, `name()` and `local-name()` of the focus read the tree's text and
names. No form takes a node of its own; a loop moves a frame and asks the ordinary form.

**Streams of tree nodes.** A stream of tree nodes can give more than its items. `nextStringValue` gives the next node's
string from the tree, `skip` moves past a node, and `advanceFocus` moves a frame to the next node by its index, all with
no node made. A comparison with strings reads strings, `count(x) > 5` skips, and a mapping such as `//title/string()` or
`@*/local-name()` moves its frame by index.

### Paths and the tree

Paths are built to use the tree's indexes:

- **Steps work on indexes.** A `PathExpression` such as `//section/para` takes each step's node indexes from the indexes
  of the step before, and makes node objects only for the last step, as they are read. A path that starts with a step,
  as `buyer/@person` in a condition does, starts from the focus node's index.
- **Child steps from one node run as a chain.** When the steps of a path are child steps tested only by their
  conditions, perhaps ending with an attribute step that has nothing to test but its name, and they start from one node
  (the focus held by index, or one node that the path's first part gives, as `/` or `$item` does), each step is an
  iterator of node indexes that reads the one before it. No list of indexes is made between steps, and the walk stops as
  soon as the caller has what it needs: `[buyer/@person = $id]` reads the children of the focus, then the `person`
  attribute of each `buyer`, and stops at the first that compares true.
- **A step tests nodes as the axis reaches them.** An `AxisStep` splits its predicates into three groups: the conditions
  at the start, a literal position straight after them, and whatever is left. The conditions are asked of each node as
  the axis reaches it, so a node that fails is never made. The position stops the walk as soon as it is reached:
  `following-sibling::item[@type = 'a'][1]` stops at the first matching sibling.
- **`//name` is one walk, or none.** `//para` is built as `descendant::para`, which gives the same nodes without
  sorting. When the step after `//` reads a position, as in `//x[1]`, `ChildrenOfDescendants` walks the descendants once
  and counts each node among its siblings.
- **Elements of one name are read from the tree's list of them.** A tree can hold its elements by name, each name's in
  document order. A descendant or following step for one element name then reads the part of that list inside its range,
  found by a search, and counts it without stepping through it: `//index` on a tree with no `index` element costs two
  comparisons. A tree collects the list only once name steps have walked several times its size, as one `//item` over a
  new document is cheaper walked.
- **Attributes are runs of indexes.** An element's attributes have consecutive indexes, so `@*` is a run from a first
  index to a limit. `X//@a` reads the attributes in the subtrees of `X` as one run for each subtree
  (`AttributesOfDescendants`).
- **A condition on the name alone is asked of the name.** In `@*[local-name() = $name]` the condition reads nothing but
  the attribute's name. Once the step has an attribute that passes its node test, it asks the condition for a test of
  names (`nameTest`), and checks each name before it makes the attribute.
- **A name test is a number for each tree.** `para` is looked up in a tree's name table when a step first meets that
  tree, and then compared as a number at each node.
- **A kind test that asks only for a kind and a name is a name test.** `element()`, `element(para)` and `attribute(id)`
  are tested as `*`, `para` and `@id` are, by kind and name code with no node made. A kind test that asks more of each
  node, as `document-node(element(book))` and `processing-instruction(target)` do, or that no node of an untyped tree
  passes, as `element(para, xs:integer)`, makes each node the axis test lets through and asks it.
- **A wildcard name test asks the name table first.** For `*:title` and `p:*` the table is asked whether it holds any
  name with that local name or in that namespace, so a tree with none gets a test that passes nothing and `//*:absent`
  walks nothing. Otherwise the test carries xdm's `NameWildcard`, and every axis tests elements and attributes by name
  code, with no node made: each code is asked the first time a node with it is met and its answer kept for the table, so
  no table is read through. The child walk and the attribute streams compare name codes too, and an attribute stream for
  a name the tree lacks reads no attributes at all.
- **A union of names is one step.** Child steps that differ only by name, as `a | b | p:*`, are built as one step with a
  wildcard of all the names, so the children are walked once, with no lists of nodes to merge.
- **A path that ends in something other than a step** is a `MappedPath`: `//title/string()`. When its last step gives
  one string or integer for each node, the path gives them plain.
- **Document order is checked before it is made.** Steps and set operations sort and remove duplicates only after
  checking that the nodes are not already in order. A step from one node needs neither.

### Parts that are the same each time

A predicate is evaluated once for each node, and the body of a `for` once for each item. Often part of it does not
change between those evaluations:

```
 //item[contains(@type, upper-case($code))]
                        ─────────────────── the same for every item
```

The builder marks predicates, the bodies of `for` and of the quantifiers, and the right side of `!` as **repeated
regions**. Inside one, a part is built as a `CachedExpression` when it:

- reads no variable bound inside the region;
- reads nothing of its focus, or only the tree's root;
- cannot wait;
- does not give something new each time, as a function item does.

A `CachedExpression` has a slot of its own. It evaluates its part the first time it is asked, and keeps the value, the
truth or the strings in the slot. The region clears its slots each time it starts, so each evaluation of the whole
expression sees the part afresh. A part that reads the root is kept for one tree at a time. A literal or a variable is
not worth a slot, and is left as it is.

### Waiting for resources

`doc`, `collection`, `unparsed-text` and their kin read through the **resolvers** the caller gives with each evaluation.
Nothing is read without one. A resolver may answer at once or with a promise, as `fetchResolver` does.

- The synchronous methods, such as `evaluate`, answer at once. If a resolver answers with a promise, they raise a
  `PromiseNotAwaitedError`, which is a `TypeError`.
- The asynchronous methods, such as `evaluateAsync`, wait for it and give the same result.

The **resource pool** of an evaluation keeps each document, text or collection it has read, or the promise of it, by
URI, so each is read once. Before an asynchronous evaluation starts, the pool asks for every resource the expression
names as a literal, all together.

Waiting has a cost: code that might see a promise must check for one. The design keeps that cost away from the parts
that cannot wait, which is nearly all of them.

**Two kinds of method.** The forms are plain: none gives a promise, and no code in them checks for one. Beside them,
`evaluateAsync` gives the value, or a promise of it while something it needs has yet to arrive. A part with `isAsync` is
asked by `evaluateAsync` in a run that waits; every other part is asked by its plain forms.

**What may wait is taken out.** Where a part that may wait is evaluated once, in the focus of the expression around it,
the builder binds it to a slot in a `let` around that expression:

```
 concat(@id, doc('u.xml')//title)     is built as     let $1 := doc('u.xml')//title return concat(@id, $1)
```

Only the `let` waits. `concat` and everything else inside it stay plain, with all their forms.

**Some kinds keep the part where it is.** A part cannot be taken out when it runs in another focus, more than once, or
only sometimes. These kinds wait for such a part themselves, in their own `evaluateAsync`: `for`, `let`, the
quantifiers, `if`, `and`, `or`, paths, steps, filters, `!` and inline functions.

**Where a promise can come from.** Only a call of a function that may wait (`AsyncFunctionCall`) and a dynamic call
(`DynamicCall`) can be given a promise. Their plain forms raise an error if that happens, which catches any mistake in
the rules above. A call of a function whose body is an expression (`BodyCall`) asks the body itself, so what waits there
is a call inside it.

**Waiting takes little recursion depth.** A function that may wait can call itself, and most of its calls find nothing
pending, so `evaluateAsync` leaves at most one frame more of the call stack open while it asks another part than the
plain forms do. It works in a loop, without a callback for each value. Once a value is a promise, an `async` method of
its own goes on from it, since a closure made in the loop would enlarge its frame on every level.

**A part that may wait is never cached**, since its value may not be there yet.

## Functions

### Definitions

A function is its signature, written as in the specification, and an implementation:

```ts
defineFunction('fn:abs($arg as xs:numeric?) as xs:numeric?', ([arg = []]) => ...);
definePlainFunction('fn:upper-case($arg as xs:string?) as xs:string', (_, text = '') => ...);
```

The signature is parsed with the parser's own sequence types. One definition covers every number of arguments a function
takes: a last parameter written `$collation? as xs:string` is optional, and its argument is undefined when it is not
given. With `defineFunction`, the arguments reach the implementation as XDM values, already converted to the parameters'
types unless the builder showed they already fit. With `definePlainFunction`, the implementation is given the dynamic
context and then its arguments as plain values, by the plain kinds of its signature, and gives its result as one ("Calls
on plain values", above). A definition can also say:

| What it says                              | Helper or field          | Example                   |
| ----------------------------------------- | ------------------------ | ------------------------- |
| It reads the focus                        | `defineFocusFunction`    | `name()`, `string()`      |
| It reads only the start of its argument   | `defineLazyFunction`     | `exists`, `head`, `count` |
| Its result is its argument's truth        | `argumentTruth`          | `boolean`, `not`          |
| A plain form narrower than the function   | `plain`                  | `sum`, `distinct-values`  |
| It is also a function of the context item | `withContextOverload`    | `normalize-space`, `name` |
| It is set up where it is called from      | `definePreparedFunction` | `matches`, `resolve-uri`  |
| It reads a resource by URI                | `readsResource`          | `doc`, `unparsed-text`    |
| Each call must run, for its side effect   | `preventsCaching`        | `trace`                   |

A **prepared** function is set up once for each place it is called from, when that call is compiled, and every
evaluation of the call reuses the setup. The setup is given the evaluation context of that place, and the host's value
for the expression, so a function that reads its base URI, namespaces or default collation, as `resolve-uri` and
`compare` do, reads the ones where it is written. It can also keep a small cache of what it works out from an argument,
as `matches` keeps its translated patterns and `format-date` its parsed pictures; two calls in different expressions do
not share or evict each other's entries. Comparisons take the default collation when they are built. Nothing reads a
static context while an expression runs.

Regular expressions are translated to JavaScript ones with the `v` flag, by the translator in `@exemplarjs/xml`.
Collations, including the Unicode Collation Algorithm through `Intl.Collator`, are resolved by URI and kept in the
compiler state.

### Function items

An inline function, a named function reference such as `upper-case#1`, a partial application and a map or array are all
**function items**. A function item keeps a copy of the variables in scope when it is made, so a recursive call through
a function passed to itself cannot overwrite its caller's variables. One made from a function that reads the focus keeps
a copy of the focus too, so a loop that moves its frame on cannot change it. Calls of function items go through
`DynamicCall`.

### Groups and the lean compiler

The functions beyond the core are in **groups**: date and time, formatting, regular expressions, higher-order, maps,
arrays, JSON, resources and serialization. Each group is a module of its own.

- The full `XPathCompiler` has every group.
- The lean `XPathCompiler` has the core and the groups it is given. A call of a function in a missing group raises
  `XPST0017`, naming the group to add. `compileAsync` reads the function names from the syntax tree, finds their groups
  in an index that loads no group, imports the groups it lacks together, and then compiles.

## Serialization

`fn:serialize` writes XML, XHTML, HTML, text, JSON and the adaptive method. A value is first normalized as the
serialization specification says, and then written by the method. The XML method writes through `@exemplarjs/writer`;
HTML and XHTML share a writer of their own, as HTML's syntax is not XML's.

## Errors

Every error a user sees is an `XPathException`. It has a standard code, such as `XPTY0004`, or the code given to
`fn:error` as `Q{uri}local`, and a description. A static error also has the span of text it was found in, with the line
and column where it starts. Errors are made only through `ErrorFactory.create`, so every one is built the same way.

## What is kept, and for how long

The package keeps state only on objects the user can drop, never in module variables, so nothing grows for the life of
the process.

| What                                                                    | Kept on                        | For how long                    |
| ----------------------------------------------------------------------- | ------------------------------ | ------------------------------- |
| Collations, `Intl` names, the document builder `fn:doc` uses by default | The compiler's `CompilerState` | The compiler's life             |
| Compiled executables, by text and variables                             | The compiler                   | Up to 256, least recent dropped |
| A function's parsed patterns or pictures                                | One place it is called from    | That expression's life          |
| A name test's number for a tree                                         | The step                       | Until it meets another tree     |
| A tree's elements by name, once name steps have walked it several times | The tree                       | The tree's life                 |
| A part that is the same each time                                       | A slot of the evaluation       | One run of its region           |
| Documents and text read                                                 | The evaluation's resource pool | One evaluation                  |

## Hosts

XPath is compiled for two hosts: the package's own `XPathCompiler`, and the XSLT compiler in `@exemplarjs/xslt`. Both
call `buildExpression`, which takes:

- the syntax tree and the static context;
- the slots already taken by the host's variables;
- a **variable scope**: the host's variables in scope where the expression is written, each with its slot and, when it
  declares one, its type.

The declared type is passed on for the same reason as for `XPathCompiler`'s variables: the host converts a value to its
declared type when it binds the variable, so an expression may take the type as known. A template parameter declared
`as="xs:string"` then needs no check where it is passed to a function that wants a string.

The host can also answer two questions through the static context. Each answer is an expression object:

- `findOuterVariable`: a variable the expression does not bind and the host keeps elsewhere, such as a stylesheet's
  global variable;
- `compileMissingCall`: a call of a function the library does not have, which XSLT's backwards-compatible mode turns
  into an error raised only if the call is made.

It can also give the static context a `host` value of its own, which XPath passes, unread, to each function it prepares
(`implementationForCall(evaluationContext, host)`): XSLT gives each expression the frame of the instructions around it
and its `current()` slot this way. A `functionErrorLocator` locates the errors leaving an inline function where the host
says the expression is written.

### How the XSLT compiler uses it

The XSLT compiler compiles every `select`, `test`, value template and pattern predicate with `buildExpression`. It then
asks each expression for the form its instruction needs:

| Instruction                                   | Asks for       |
| --------------------------------------------- | -------------- |
| `xsl:if`, `xsl:when`, a pattern's predicates  | Truth          |
| `xsl:value-of`, a value template, of one item | A plain string |
| Every other instruction                       | The value      |

The XSLT compiler's own producers of values are `Expression` subclasses too, in its
`runtime/expressions/expressions.ts`. Examples are a sequence constructor's items, a global variable, a value converted
to a declared type, and an expression whose errors are given their location in the stylesheet. So the forms pass through
them in the same way.

## What is still worked out at run time

Some things that depend only on the expression are still done each time it runs:

- A wildcard name test on the namespace axis compares each node's name as a string, as a namespace node's name is its
  prefix, which no name table holds.
- The length of a node's string is found by making the string. The tree's text offsets could give it directly.
- A value compared with many nodes, such as the `5` in `@n > 5`, is read again at each evaluation, though for a literal
  it never changes.
- A variable with no declared type, such as `<xsl:variable name="x" select="..."/>`, has no static type in an expression
  that reads it. Its type could be taken from its `select`.
- The type of the context item in a template is not known to its expressions. It could be taken from the template's
  pattern.

## Rules the design keeps

Each of these is tested. Any change has to keep them.

- **An operand is not evaluated when no item asks for it.** `//none[@id = error()]` raises no error. A shortcut that
  makes something ready before the first item, such as a name test, must not evaluate the parts it is made from until an
  item needs them.
- **A frame moves only when its item's turn is over.** A loop takes everything it needs from one item before it moves
  its frame to the next. Whatever must outlive that turn copies the focus, as a function item that reads it does. A loop
  that waits keeps a context for each item.
- **A stream is read before its step runs again in the same variables.** A step clears the slots of its conditions'
  cached parts when it makes its stream, so two streams of one step read in turn would share those parts. Loops evaluate
  their bodies in full, and a function call runs in a copy of the variables, so this holds. A loop that became lazy
  would have to keep it.
- **A static type is a bound.** A function's declared result type is trusted only where the library enforces it: a
  stylesheet function's result is converted to its declared type, and an external function's must be before its type is
  used.
- **Plain integers are exact only while they are safe integers.** `xs:integer` has no limit, so a plain sum that leaves
  the safe range is done again on XDM values.
- **Plain strings are equal as strings only by code points.** Under any other collation, a comparison takes the general
  route.
- **XPath 1.0 compatibility mode changes a value before it is converted**, so nothing known of an argument's type holds
  there.
- **A part that may wait is asked only by `evaluateAsync`** in a run that waits.
- **A hot call site should see one kind of callee.** V8 compiles a call in place only while it goes to a few different
  functions. A shortcut that many shapes share should have a class or function of its own for its commonest shape, with
  a general one behind it. Where many functions share one shape, as the functions on plain values do, they share one
  class that holds the function in a field: a class for each would give whatever asks a call as many classes to see,
  which measured slower.
- **A cache is keyed on what the cached thing depends on**, such as the collation, and not on an object made for each
  evaluation.

## Working on the package

- A new kind of expression is a class in `src/expressions`, a builder function in `src/build`, and a test file. It
  writes `evaluate`, and overrides the forms it can answer with less work.
- A new function is a definition in `src/functions`, in the core or in a group. If it is a plain operation on one
  argument, it declares its plain form, and the builder uses it with no other change.
- Splitting classes over many files costs nothing when running: V8 compiles a call in place across modules as it does
  within one.

**How to measure.** Every change is timed both ways an expression runs: one evaluation over a whole document, and one
compiled expression evaluated once for each of many small elements. It is then checked on the benchmark's `xpath`
workload over every dataset, on the XSLT workloads, which compile the same kinds of expression and run them the second
way, and against both conformance suites.

- Time the built package, in fresh processes, taking turns with the version it is compared with.
- Time a shape on a whole dataset, after many other shapes have run in the same process, as well as alone. A shape timed
  alone may be fast because nothing else has used its code.
- Read where time goes from profiles of real runs, not from expressions made up to show a cost.
