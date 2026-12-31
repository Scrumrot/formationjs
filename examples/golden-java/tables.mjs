// What JavaScript answers, written down for the JVM to be held to.
//
// The Java target restates two things JavaScript has and Java does not: how a
// pattern reads text, and how a number is spelled. Each table here is made by
// asking JavaScript, in this process, and a JUnit test asks the same of the
// generated Java (`TablesTest`). So a translation that
// is wrong fails by the pattern and the text it is wrong about.
import { patternRegExp, ZOD_DATE, ZOD_DATE_TIME, ZOD_EMAIL, ZOD_UUID } from "@formationjs/core";
import { translatePattern } from "@formationjs/api-spring";

const EMOJI = "\u{1f600}";

/** One pattern for each thing the translator writes, and the ones schemas are full of. */
export const PATTERNS = [
  "^[A-Z0-9-]+$",
  "^a$",
  "a$",
  "$",
  "^",
  "",
  "^.$",
  "^..$",
  "^.*$",
  "^\\d{3}-\\d{4}$",
  "^\\D+$",
  "^\\w+$",
  "^\\W$",
  "^\\s$",
  "^\\S$",
  "^[\\s]+$",
  "^[^\\s]+$",
  "^[\\S]$",
  "^[^\\S]$",
  "^[^\\w-]$",
  "^[\\D]$",
  "^[^\\D]$",
  "\\bfoo\\b",
  "\\Boo\\B",
  "\\b",
  "\\B",
  "^[a&&b]+$",
  "^[a[b]+$",
  "^[]$",
  "^[^]$",
  "^[^a]$",
  "^[\\]\\[]$",
  "^[\\b]$",
  "^[-a]$",
  "^[a-]$",
  "^[\\d-x]$",
  "^[+--]$",
  "^[.*+?(){}|^$]+$",
  "^a{2}$",
  "^a{2,}$",
  "^a{1,2}?$",
  "^a{,2}$",
  "^a{$",
  "^}]$",
  "^(foo|bar)?$",
  "^(?:ab)*$",
  "^(?<year>\\d{4})$",
  "^(?=.*\\d)(?=.*[a-z]).{4,}$",
  "^(?!foo)\\w+$",
  "^(a?)*$",
  "^(?:a|ab)(?:c|bcd)$",
  "a*?b",
  "^\\/\\-\\_\\#$",
  "^#a b$",
  "^\\t\\n\\v\\f\\r$",
  "^\\cJ$",
  "^\\0$",
  "^\\x41\\u0042$",
  "^\\ud83d\\ude00$",
  "^\\ud83d$",
  "^[\\ud800-\\udbff]$",
  "^[\\ud800-\\udbff][\\udc00-\\udfff]$",
  "^[\\u0000-\\uffff]$",
  "^[^\\u0000-\\u007f]+$",
  "^\u00e9$",
  `^${EMOJI}$`,
  `^[${EMOJI}x]$`,
  `^${EMOJI}+$`,
  `^${EMOJI}\\-a$`,
  "^\\u{1f600}$",
  "^[\\u{1f600}-\\u{1f64f}]$",
  "^\\p{L}+$",
  "^\\P{L}+$",
  "^[\\p{Lu}\\p{Nd}]+$",
  "^[^\\p{L}]+$",
  "^[\\P{L}a]$",
  "^\\p{gc=Lu}$",
  "^\\p{General_Category=Lu}$",
  "^\\p{Sc}\\d+(?:\\.\\d{2})?$",
  "\\Qa",
  "^\\a\\e\\z$",
  "^\\u12$",
  "^\\x4$",
  ZOD_EMAIL,
  ZOD_UUID,
  ZOD_DATE,
  ZOD_DATE_TIME,
];

/** Text at each edge the two languages disagree on, asked of every pattern. */
const TEXTS = [
  "",
  "a",
  "a\n",
  "a\r\n",
  "\na",
  "aa",
  "aaa",
  "ab",
  "abc",
  "abcd",
  "b",
  "ba",
  "x",
  "A",
  "A-1",
  "AB\n",
  "foo",
  "foobar",
  "a foo b",
  "a-foo",
  "foo\u00e9",
  "\u00e9foo",
  "boot",
  "555-1234",
  "\u0665\u0665\u0665",
  "2024",
  "abc1",
  "&",
  "&&",
  "a&b",
  "[",
  "]",
  "}]",
  "a{",
  "a{,2}",
  "(){}|^$.*+?",
  "-",
  ",",
  "_",
  "5",
  ".",
  "/-_#",
  "#a b",
  "\t\n\v\f\r",
  "\n",
  "\r",
  "\u0008",
  "\u0000",
  "\u000b",
  "\u001c",
  "\u0085",
  "\u00a0",
  "\u180e",
  "\u2028",
  "\u2029",
  "\u3000",
  "\ufeff",
  "\u00e9",
  "e\u0301",
  "\u00c9A1",
  "\u017f",
  "\u4e2d\u6587",
  EMOJI,
  EMOJI + EMOJI,
  `${EMOJI}-a`,
  "\ud83d",
  "\ude00",
  "\ud83d-a",
  "\u{1f64f}",
  "\u{10d83d}",
  "\u{10ffff}",
  "\uffff",
  "$5.00",
  "\u20ac12",
  "Qa",
  "aez",
  "u12",
  "x4",
  "p{L}",
  "first.last@example.com",
  "a@b",
  "a..b@example.com",
  "00000000-0000-4000-8000-000000000000",
  "00000000-0000-9000-8000-000000000000",
  "2024-02-29",
  "2023-02-29",
  "2024-02-29\n",
  "2024-02-29T23:59:59.123Z",
  "2024-02-29T24:00:00Z",
  "2024-02-29T23:59:59+01:00",
];

export const patternTable = () =>
  PATTERNS.map((pattern) => {
    const translated = translatePattern(pattern);
    const expression = patternRegExp(pattern);

    if (translated.kind === "refused" || expression === undefined) {
      throw new Error(`${pattern} is not translated, and the table is of those that are`);
    }
    return {
      pattern,
      expression: translated.expression,
      byUnit: translated.byUnit,
      found: TEXTS.filter((text) => expression.test(text)),
      not: TEXTS.filter((text) => !expression.test(text)),
    };
  });

/** Bits from a seed, the same in every run: a table that changed by itself would be noise in a diff. */
const bits = (seed, count) =>
  Array.from({ length: count }).reduce((all) => {
    const x = all.at(-1) ?? seed;
    const a = BigInt.asUintN(64, x ^ (x << 13n));
    const b = a ^ (a >> 7n);

    return [...all, BigInt.asUintN(64, b ^ (b << 17n))];
  }, []);

const doubleOf = (value) => {
  const view = new DataView(new ArrayBuffer(8));

  view.setBigUint64(0, value);
  return view.getFloat64(0);
};

const EDGES = [
  0,
  1,
  0.1,
  0.3,
  1 / 3,
  100,
  1e20,
  1e21,
  1.5e21,
  123456789012345680000,
  1e-6,
  1e-7,
  1.5e-7,
  0.000001234,
  5e-324,
  2.2250738585072014e-308,
  1.7976931348623157e308,
  Number.MAX_SAFE_INTEGER,
  2 ** 53,
  2 ** 60,
  // JDK 17 and 18 write these two longer than they need be (JDK-4511638).
  2e23,
  2.0e-3,
  1.1e-5,
  4.35,
  0.5,
  9.5367431640625e-7,
];

/** A number as its bits, and as JavaScript writes it. As bits, so that reading it is not in question. */
export const numberTable = () =>
  [
    ...EDGES,
    ...EDGES.map((value) => -value),
    ...bits(0x9e3779b97f4a7c15n, 1500)
      .map(doubleOf)
      .filter((value) => Number.isFinite(value)),
    // And powers of two, where the spacing of doubles changes and the shortest text is hardest to find.
    ...Array.from({ length: 296 }, (_, at) => 2 ** (at * 7 - 1050)),
  ].map((value) => {
    const view = new DataView(new ArrayBuffer(8));

    view.setFloat64(0, value);
    return {
      bits: view.getBigUint64(0).toString(16).padStart(16, "0"),
      text: JSON.stringify(value),
    };
  });
