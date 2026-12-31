import type { FieldKind } from "../emit-postgres.js";
import { FIELD_KINDS, inLines, orderOf } from "../emit-postgres.js";
import { javaTextBlock } from "../java.js";

/**
 * The orders the kit writes from a field, held to the words of the statement
 * the emitter compares with. The two are written in two languages, and a list
 * in one order that is read on in another misses rows and shows some twice.
 */

type Field = Parameters<typeof orderOf>[0];

const KEY: Field = { name: "id", kind: "ID", column: '"id"' };

const INDENT = "                        ";

/** Both orders by a field, as `said` has them in the Java: the spaces between words apart. */
const saidOf = (field: Field): string =>
  [false, true]
    .map((descending) => {
      const { order, after } = orderOf(field, KEY, descending);

      return `${descending ? "down" : "up"}: ${order}; ${after}`;
    })
    .join("\n");

const testOf = (kind: FieldKind): readonly string[] => {
  // A name with a quote in it: it is inside a literal of SQL's in what is written.
  const field: Field = { name: "it's", kind, column: '"it_s"' };

  return [
    "",
    "    @Test",
    `    void writesBothOrdersOf${kind.slice(0, 1)}${kind.slice(1).toLowerCase()}() {`,
    "        assertEquals(",
    "                onOneLine(",
    ...javaTextBlock(inLines(saidOf(field), 100 - INDENT.length), INDENT).map((line, at, all) =>
      at === all.length - 1 ? `${line}),` : line,
    ),
    `                said(Statements.field("it's", Kind.${kind}, "\\"it_s\\""), "it's"));`,
    "    }",
  ];
};

export const ordersTest = (kit: string): string =>
  [
    `package ${kit};`,
    "",
    "import static org.junit.jupiter.api.Assertions.assertEquals;",
    "import static org.junit.jupiter.api.Assertions.assertTrue;",
    "",
    "import java.util.Objects;",
    "import java.util.stream.Collectors;",
    "",
    "import org.junit.jupiter.api.Test;",
    "",
    "/** What a list is put in order by, and read on by, for each kind of field there is. */",
    "class OrdersTest {",
    '    private static final Statements.Order KEY = Statements.field("id", Kind.ID, "\\"id\\"");',
    "",
    "    private static String onOneLine(String text) {",
    '        return text.replaceAll("\\\\s+", " ").trim();',
    "    }",
    "",
    "    /** Every order that has this name, beside the orders of the key. */",
    "    private static String said(Statements.Order field, String name) {",
    "        return onOneLine(",
    "                Statements.orders(KEY, field).stream()",
    "                        .filter(each -> Objects.equals(each.name(), name))",
    "                        .map(",
    "                                each ->",
    '                                        "%s: %s; %s"',
    "                                                .formatted(",
    '                                                        each.descending() ? "down" : "up",',
    "                                                        each.by().trim(),",
    "                                                        each.after()))",
    '                        .collect(Collectors.joining(" ")));',
    "    }",
    ...(Object.keys(FIELD_KINDS) as readonly FieldKind[]).flatMap(testOf),
    "",
    "    @Test",
    "    void writesBothOrdersOfTheKeyWithNothingAfterIt() {",
    "        assertEquals(",
    "                onOneLine(",
    ...javaTextBlock(inLines(saidOf(KEY), 100 - INDENT.length), INDENT).map((line, at, all) =>
      at === all.length - 1 ? `${line}),` : line,
    ),
    '                said(Statements.field("at", Kind.DAY, "\\"at\\""), "id"));',
    "    }",
    "",
    "    /** What a list goes by unasked has no name, and stands before the key, which has none too. */",
    "    @Test",
    "    void goesByAFieldOfItsOwnBeforeTheKey() {",
    '        Statements.Order own = Statements.own("at", Kind.DAY, "\\"at\\"");',
    '        String asked = said(Statements.field("at", Kind.DAY, "\\"at\\""), "at");',
    "",
    '        assertEquals("", said(own, "at"));',
    "        assertTrue(",
    '                said(own, null).startsWith(asked.substring(0, asked.indexOf("down: ")) + "up: "));',
    "    }",
    "}",
    "",
  ].join("\n");
