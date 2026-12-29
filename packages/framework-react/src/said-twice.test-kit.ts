import ts from "typescript";

const parsed = (source: string, fileName: string): ts.SourceFile =>
  ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.ES2022,
    true,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );

/** What the top level of a module has names for, as they are called there. */
const topOf = (
  file: ts.SourceFile,
): Readonly<Record<"imported" | "values" | "types", readonly string[]>> => ({
  imported: file.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;

    return [
      ...(clause?.name === undefined ? [] : [clause.name.text]),
      ...(bindings === undefined
        ? []
        : ts.isNamespaceImport(bindings)
          ? [bindings.name.text]
          : bindings.elements.map((element) => element.name.text)),
    ];
  }),
  values: file.statements.flatMap((statement) =>
    ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.flatMap((declaration) =>
          ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
        )
      : ts.isFunctionDeclaration(statement) && statement.name !== undefined
        ? [statement.name.text]
        : [],
  ),
  types: file.statements.flatMap((statement) =>
    ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)
      ? [statement.name.text]
      : [],
  ),
});

/**
 * The names a module's text says twice at its top level: two imports of one
 * name, an import and a declaration, two values or two types.
 *
 * Read off the module alone, and stricter than the compiler by one case. The
 * compiler lets an import and a declaration share a name where one turns out
 * to be only a type and the other only a value, which it knows by opening
 * what is imported. Nothing is opened here, and a generated module in which
 * one name is two things is not wanted either way. A type and a value that
 * are both the module's own may share a name, as they may anywhere.
 *
 * The tests of other packages ask it of what they write, by its path: no part
 * of any package, it is left out of the build as the tests are.
 */
export const saidTwice = (source: string, fileName: string): readonly string[] => {
  const { imported, values, types } = topOf(parsed(source, fileName));
  const again = (names: readonly string[]): readonly string[] =>
    names.filter((name, at) => names.indexOf(name) !== at);

  return [
    ...new Set([
      ...again(imported),
      ...again(values),
      ...again(types),
      ...imported.filter((name) => values.includes(name) || types.includes(name)),
    ]),
  ];
};

/** Every name something inside a node is given: a local, a parameter or a type parameter. */
const givenWithin = (node: ts.Node): readonly string[] =>
  node
    .getChildren()
    .flatMap((child) => [
      ...((ts.isVariableDeclaration(child) ||
        ts.isParameter(child) ||
        ts.isBindingElement(child) ||
        ts.isTypeParameterDeclaration(child)) &&
      ts.isIdentifier(child.name)
        ? [child.name.text]
        : []),
      ...givenWithin(child),
    ]);

/**
 * The names of a module's top level that something inside it is given too: a
 * local called what an import is called, a type parameter called what a type
 * is. In there the nearer one is read, and the other cannot be reached.
 *
 * That is no fault by itself. A parameter `text` may hide an import nobody
 * there wants, and some modules have one that does. It is a fault where the
 * further one was meant, which a resource's name can bring about in a module
 * that is right for every other. So it is asked of a module that hides
 * nothing for an ordinary resource, and is then to hide nothing for any.
 */
export const hiddenWithin = (source: string, fileName: string): readonly string[] => {
  const file = parsed(source, fileName);
  const { imported, values, types } = topOf(file);
  const given = new Set(
    file.statements.flatMap((statement) =>
      // A constant's own name is the top level's. What it is made of is within.
      ts.isVariableStatement(statement)
        ? statement.declarationList.declarations.flatMap(givenWithin)
        : givenWithin(statement),
    ),
  );

  return [...new Set([...imported, ...values, ...types])].filter((name) => given.has(name));
};
