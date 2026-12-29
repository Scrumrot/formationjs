import ts from "typescript";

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
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.ES2022,
    true,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const imported = file.statements.filter(ts.isImportDeclaration).flatMap((statement) => {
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
  });
  const values = file.statements.flatMap((statement) =>
    ts.isVariableStatement(statement)
      ? statement.declarationList.declarations.flatMap((declaration) =>
          ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
        )
      : ts.isFunctionDeclaration(statement) && statement.name !== undefined
        ? [statement.name.text]
        : [],
  );
  const types = file.statements.flatMap((statement) =>
    ts.isTypeAliasDeclaration(statement) || ts.isInterfaceDeclaration(statement)
      ? [statement.name.text]
      : [],
  );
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
