import type { ComponentIR, ComponentModule, ImportMap } from "@formationjs/core";
import {
  arrow,
  binary,
  call,
  comment,
  cond,
  element,
  eventProp,
  exprNode,
  exprProp,
  lit,
  member,
  object,
  pathExpr,
  ref,
  slotProp,
  staticProp,
  text,
  when,
} from "@formationjs/core";
import { describe, expect, it } from "vitest";

import { printComponent, printExpr, printModule, printNode } from "./print.js";

describe("printExpr", () => {
  it("spells each expression kind", () => {
    expect(printExpr(call(member(ref("field"), "setValue"), [lit("a"), lit(1), lit(null)]))).toBe(
      'field.setValue("a", 1, null)',
    );
    expect(printExpr(arrow(["event"], member(member(ref("event"), "target"), "value")))).toBe(
      "(event) => event.target.value",
    );
    expect(printExpr(pathExpr([ref("path"), ref("index"), "name"]))).toBe(
      "`${path}.${index}.name`",
    );
  });

  it("parenthesizes where precedence would otherwise change the meaning", () => {
    // Without the parentheses this is `a ?? (b !== undefined)`.
    expect(printExpr(binary("!==", binary("??", ref("a"), ref("b")), ref("undefined")))).toBe(
      "(a ?? b) !== undefined",
    );
    // A bare `{` after `=>` opens a block, not an object literal.
    expect(printExpr(arrow([], object({ a: lit(1) })))).toBe("() => ({ a: 1 })");
  });

  it("spells a conditional, and parenthesizes one that sits inside something tighter", () => {
    const describedBy = cond(
      binary("===", ref("helper"), ref("undefined")),
      ref("undefined"),
      ref("helpId"),
    );

    expect(printExpr(describedBy)).toBe("(helper === undefined) ? undefined : helpId");
    // Unparenthesized, the call would bind to the last arm only.
    expect(printExpr(call(member(ref("field"), "setValue"), [describedBy]))).toBe(
      "field.setValue((helper === undefined) ? undefined : helpId)",
    );
    expect(printExpr(member(describedBy, "length"))).toBe(
      "((helper === undefined) ? undefined : helpId).length",
    );
  });

  it("uses shorthand for same-named entries and quotes keys that need it", () => {
    expect(printExpr(object({ inputMode: ref("inputMode"), "aria-label": lit("x") }))).toBe(
      '{ inputMode, "aria-label": "x" }',
    );
  });

  it("escapes template text so a schema key cannot inject an interpolation", () => {
    expect(printExpr({ kind: "template", parts: ["a`b${c}", ref("x")] })).toBe("`a\\`b\\${c}${x}`");
  });
});

describe("printNode", () => {
  it("writes plain strings as attributes and everything else as expressions", () => {
    const node = element("TextField", [
      staticProp("fullWidth"),
      staticProp("label", "Email"),
      staticProp("minRows", 3),
      exprProp("path", lit("address.street")),
      exprProp("value", member(ref("field"), "value")),
      eventProp("change", ref("onChange")),
    ]);

    expect(printNode(node)).toBe(
      '<TextField fullWidth label="Email" minRows={3} path="address.street" value={field.value} onChange={onChange} />',
    );
  });

  it("does not let a label change what the JSX means", () => {
    // Labels are data from someone's schema. Quotes, braces, angle brackets and
    // entities all have meaning in JSX, so each goes through a string expression.
    const hostile = 'Say "hi" & <b>{now}</b>';

    expect(printNode(element("Label", [staticProp("text", hostile)]))).toBe(
      `<Label text={${JSON.stringify(hostile)}} />`,
    );
    expect(printNode(text(hostile))).toBe(`{${JSON.stringify(hostile)}}`);
    expect(printNode(text("Remove"))).toBe("Remove");
  });

  it("keeps a comment from closing itself early", () => {
    expect(printNode(comment("see a */ b"))).toBe("{/* see a * / b */}");
  });

  it("writes a character nobody can see as an escape, in an expression, and never as itself", () => {
    // Made from their numbers, so that this file holds none of them. JSX has
    // no escapes in an attribute's quotes or in its text, so a label that
    // holds one cannot stand there: it becomes a string expression, where
    // the escape is written and whoever reviews the form can see it.
    const [override, space, noBreak] = [0x202e, 0x200b, 0xa0].map((point) =>
      String.fromCodePoint(point),
    );
    const BACKSLASH = "\\";
    const label = `Na${override}me${space}`;

    expect(printNode(element("TextField", [staticProp("label", label)]))).toBe(
      `<TextField label={"Na${BACKSLASH}u{202E}me${BACKSLASH}u{200B}"} />`,
    );
    expect(printNode(element("TextField", [exprProp("label", lit(label))]))).toBe(
      `<TextField label={"Na${BACKSLASH}u{202E}me${BACKSLASH}u{200B}"} />`,
    );
    expect(printNode(text(`Save${noBreak}all`))).toBe(`{"Save${BACKSLASH}u{A0}all"}`);
    // A comment has no escapes at all, so there it is its number.
    expect(printNode(comment(`see${override} this\tone`))).toBe("{/* see<U+202E> this one */}");
    expect(printExpr(object({ [`ke${space}y`]: lit(`v${override}`) }))).toBe(
      `{ "ke${BACKSLASH}u{200B}y": "v${BACKSLASH}u{202E}" }`,
    );
  });

  it("leaves a tab in an attribute as it always was, and only there", () => {
    // An option `a<TAB>b` is plain text, and a schema of plain text is
    // written to the bytes it was written to before the rule above: the
    // attribute holds a tab exactly, as it did. Between tags it does not
    // (Prettier makes any run of blanks there one space), so there the tab
    // is spelled out.
    const TAB = String.fromCodePoint(9);

    expect(printNode(element("MenuItem", [staticProp("value", `a${TAB}b`)]))).toBe(
      `<MenuItem value="a${TAB}b" />`,
    );
    expect(printNode(element("MenuItem", [exprProp("value", lit(`a${TAB}b`))]))).toBe(
      `<MenuItem value="a${TAB}b" />`,
    );
    expect(printNode(text(`a${TAB}b`))).toBe('{"a\\tb"}');
  });

  it("renders a condition as a ternary, never as `&&`", () => {
    // `count && <X />` renders a literal 0 when count is 0.
    expect(printNode(when(ref("visible"), element("Alert")))).toBe(
      "{visible ? (<Alert />) : null}",
    );
  });

  it("puts an else-branch in the ternary's other arm", () => {
    expect(printNode(when(ref("multiline"), element("Textarea"), element("Input")))).toBe(
      "{multiline ? (<Textarea />) : (<Input />)}",
    );
  });

  it("chains an else-branch that is itself a condition", () => {
    const node = when(ref("error"), element("FieldError"), when(ref("hint"), element("Hint")));

    expect(printNode(node)).toBe("{error ? (<FieldError />) : hint ? (<Hint />) : null}");
  });

  it("puts the key on the element a list renders", () => {
    const node = {
      kind: "each" as const,
      items: member(ref("list"), "ids"),
      item: "id",
      index: "index",
      key: ref("id"),
      body: element("Row", [exprProp("index", ref("index"))]),
    };

    expect(printNode(node)).toBe("{list.ids.map((id, index) => (<Row key={id} index={index} />))}");
  });

  it("passes an element-valued prop as JSX", () => {
    expect(printNode(element("FormControlLabel", [slotProp("control", element("Switch"))]))).toBe(
      "<FormControlLabel control={<Switch />} />",
    );
  });
});

const sample: ComponentIR = {
  name: "TextControl",
  props: [
    { name: "path", type: "ProfileTextPath", uses: ["ProfileTextPath"], optional: false },
    { name: "label", type: "string", optional: false, doc: "Shown above the input." },
    { name: "type", type: "string", optional: true, defaultValue: lit("text") },
  ],
  setup: [{ name: "field", init: call(ref("useProfileText"), [ref("path")]) }],
  root: element("TextField", [exprProp("label", ref("label"))], [exprNode(ref("type"))]),
};

const imports: ImportMap = {
  TextField: { from: "@mui/material", typeOnly: false },
  Stack: { from: "@mui/material", typeOnly: false },
  useProfileText: { from: "./store", typeOnly: false },
  ProfileTextPath: { from: "./store", typeOnly: true },
  TextControl: { from: "./controls", typeOnly: false },
};

describe("printComponent", () => {
  it("declares a named, readonly props type and destructures with defaults", () => {
    const source = printComponent(sample);

    expect(source).toContain("export type TextControlProps = Readonly<{");
    expect(source).toContain("/** Shown above the input. */\nlabel: string;");
    expect(source).toContain("type?: string;");
    expect(source).toContain(
      'export const TextControl = ({ path, label, type = "text" }: TextControlProps) => {',
    );
    expect(source).toContain("const field = useProfileText(path);");
  });

  it("takes no parameter list type when there are no props", () => {
    expect(printComponent({ ...sample, props: [] })).toContain(
      "export const TextControl = () => {",
    );
  });
});

describe("printModule", () => {
  const module: ComponentModule = { name: "controls", components: [sample] };

  it("imports exactly what the trees reference", () => {
    const source = printModule(module, imports);

    expect(source).toContain('import { TextField } from "@mui/material";');
    // `Stack` is in the map but unused here; locals like `path` are in neither.
    expect(source).not.toContain("Stack");
  });

  it("marks type-only names so the output survives verbatimModuleSyntax", () => {
    expect(printModule(module, imports)).toContain(
      'import { type ProfileTextPath, useProfileText } from "./store";',
    );
  });

  it("does not import a component from the file that defines it", () => {
    expect(printModule(module, imports)).not.toContain('from "./controls"');
  });

  it("takes a local with the name of something every object has for a local", () => {
    // `known["toString"]` is a function and not an import, and the printer
    // stopped on it: "Cannot read properties of undefined (reading 'replace')".
    const named: ComponentIR = {
      ...sample,
      setup: [
        ...sample.setup,
        { name: "text", init: call(ref("toString"), [ref("constructor"), ref("valueOf")]) },
      ],
    };
    const source = printModule({ name: "controls", components: [named] }, imports);

    expect(source).toContain("const text = toString(constructor, valueOf);");
    expect(source.match(/^import .*$/gm)).toEqual(
      printModule(module, imports).match(/^import .*$/gm),
    );
  });

  it("orders packages before relative modules", () => {
    const source = printModule(module, imports);

    expect(source.indexOf("@mui/material")).toBeLessThan(source.indexOf("./store"));
  });

  it("writes a preamble under the imports and over the components, and imports what it names", () => {
    const source = printModule(
      {
        ...module,
        preamble: [{ code: "const usePick = () => useState(0);", uses: ["useState"] }],
      },
      { ...imports, useState: { from: "react", typeOnly: false } },
    );

    expect(source).toContain('import { useState } from "react";');
    expect(source.indexOf('from "react"')).toBeLessThan(source.indexOf("const usePick"));
    expect(source.indexOf("const usePick")).toBeLessThan(source.indexOf("export const"));
    // Nothing of the kind where there is none.
    expect(printModule(module, imports)).not.toContain("useState");
  });

  it("imports what a dotted tag is a member of", () => {
    const source = printModule(
      {
        name: "controls",
        components: [
          {
            name: "Picked",
            props: [],
            setup: [],
            root: element("Popover.Root", [], [element("Popover.Anchor")]),
          },
        ],
      },
      { Popover: { from: "radix-ui", typeOnly: false } },
    );

    expect(source).toContain('import { Popover } from "radix-ui";');
    expect(source).toContain("<Popover.Root>");
  });
});

describe("a property that is not a name", () => {
  // A record's keys are whatever its schema calls them, and JSON allows what
  // JavaScript cannot write after a dot.
  it("is reached with brackets, and a name with a dot as before", () => {
    expect(printExpr(member(ref("row"), "unit-price"))).toBe('row["unit-price"]');
    expect(printExpr(member(ref("row"), "2fa"))).toBe('row["2fa"]');
    expect(printExpr(member(ref("row"), "unitPrice"))).toBe("row.unitPrice");
    expect(printExpr(member(member(ref("row"), "bill-to"), "city"))).toBe('row["bill-to"].city');
  });
});
