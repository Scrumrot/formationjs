export type { Diagnostic, DiagnosticCode, DiagnosticSeverity, Outcome } from "./diagnostics.js";
export { failed, hasErrors, ok } from "./diagnostics.js";

export type { Rgb } from "./contrast.js";
export { BLACK, READABLE, WHITE, channelsOf, contrast, hexOf, mixed, seenOn } from "./contrast.js";

export type { CharacterClass, Unseen } from "./characters.js";
export {
  CHARACTER_CLASSES,
  LINE_FEED,
  PROSE_ALLOWS,
  blockCommentText,
  characterName,
  classOf,
  codePointLabel,
  commentText,
  holdsUnseen,
  jsonEscaped,
  jsonText,
  tsString,
  tsTemplateText,
  unseenEscaped,
  unseenIn,
  visibly,
  withoutByteOrderMark,
  PREPENDED,
  fileText,
  markedTwice,
  legible,
  withoutUnseen,
  asDrawn,
} from "./characters.js";
export type { FileText } from "./characters.js";
export type { AlikeSite, TextSite, Told, ValuesSite } from "./schema-text.js";
export {
  alikeValues,
  fewest,
  hiddenCharacters,
  isSoundName,
  lookAlikes,
  notNormalized,
  schemaTextDiagnostics,
} from "./schema-text.js";

export type {
  Bound,
  Constraint,
  DateEncoding,
  EnumOption,
  AskValidator,
  FieldCaller,
  FieldMove,
  FieldNode,
  FieldReference,
  FieldUnique,
  FieldShape,
  FormIR,
  ValidatorIssue,
  Message,
  StringFormat,
} from "./form-ir.js";
export {
  FIELD_CALLERS,
  INDEX_SEGMENT,
  INHERITED_NAMES,
  flattenFields,
  hasUnsupportedFields,
  isAddressable,
} from "./form-ir.js";

export { patternFlags, patternRegExp } from "./pattern.js";
export {
  ZOD_DATE,
  ZOD_DATE_TIME,
  ZOD_EMAIL,
  ZOD_UUID,
  isCalendarDay,
  isCheckedFormat,
  keptAs,
} from "./formats.js";

export type {
  ControlBinding,
  ControlKind,
  AlternativeField,
  FormBindings,
  ListField,
  Variant,
  VariantField,
  WordsOrList,
} from "./bindings.js";
export {
  alternativeFieldOf,
  collectBindings,
  controlKindOf,
  controlKinds,
  isListField,
  mustBeFilled,
  pathPattern,
  pathTypeText,
  rowField,
  isProse,
  variantFieldOf,
  wordsOrListOf,
} from "./bindings.js";

export type {
  BinaryOperator,
  ComponentIR,
  ComponentModule,
  ElementNode,
  Expr,
  ImportMap,
  ImportSource,
  ModuleText,
  PrinterCapabilities,
  PropBinding,
  PropDecl,
  SetupBinding,
} from "./component-ir.js";
export {
  array,
  arrow,
  binary,
  call,
  comment,
  cond,
  element,
  eventProp,
  exprNode,
  exprProp,
  fragment,
  isDefined,
  lit,
  member,
  object,
  pathExpr,
  raw,
  ref,
  slotProp,
  staticProp,
  text,
  undefinedExpr,
  when,
} from "./component-ir.js";

export type {
  ControlSite,
  GeneratedFile,
  HookRef,
  StateAdapter,
  StateAdapterInput,
  StateAdapterOutput,
  StateBinding,
  DetailsPageBinding,
  DetailsPageSite,
  DetailsPart,
  DetailsSite,
  FormSectionSite,
  ListFilterControl,
  ListPageBinding,
  StreamBinding,
  StreamSite,
  ListPageRangeBinding,
  ListFilterSite,
  ListPageSite,
  ListRangeControl,
  ListRangeEndSite,
  ListRangeKind,
  ListRangeSite,
  PickKind,
  PickSite,
  PointedSite,
  TableColumn,
  TableColumnSort,
  TableSite,
  ByRecord,
  UiAdapter,
} from "./adapters.js";

export { pickKinds } from "./adapters.js";

export type {
  FormLayout,
  FormSectionLayout,
  LaidOut,
  LaidOutSection,
  LayoutColumns,
} from "./layout.js";
export { LAYOUT_COLUMNS, laidOut, widestOf } from "./layout.js";
export type { ThemeDensity, ThemeMode, ThemeTokens } from "./theme.js";
export {
  THEME_COLOR,
  THEME_DENSITIES,
  THEME_FONT,
  THEME_KEYS,
  THEME_MODES,
  THEME_RADIUS_MAX,
} from "./theme.js";
export { RELATED, RELATED_SHOWN_TYPE } from "./related.js";

export type { AssembledForm } from "./assemble.js";
export { CONTROLS_MODULE, assembleForm } from "./assemble.js";
export type { AssembledListTable, ListTableInput } from "./assemble-table.js";
export { assembleListTable, columnFields } from "./assemble-table.js";
export type { AssembledDetails, DetailsInput } from "./assemble-details.js";
export { assembleDetails, detailFields } from "./assemble-details.js";
export type {
  AssembledListPage,
  ListPageFilter,
  ListPageInput,
  ListPageRange,
} from "./assemble-page.js";
export {
  LIST_FILTERS_ROW,
  LIST_RANGE_DAYS,
  assembleListPage,
  foldedListFilters,
  listFilterControl,
  listRangeControl,
} from "./assemble-page.js";
export type { AssembledDetailsPage, DetailsPageInput } from "./assemble-details-page.js";
export { assembleDetailsPage } from "./assemble-details-page.js";
export type { AssembledStream, StreamInput } from "./assemble-stream.js";
export { assembleStream, streamFields } from "./assemble-stream.js";

export {
  article,
  camelCase,
  capitalize,
  isIdentifier,
  labelFromName,
  pascalCase,
  singularize,
  splitWords,
  startingWithArticle,
  withArticle,
} from "./casing.js";
export { unusedName } from "./unused-name.js";

export type { Held, RemoteList, RemotePaging, RemoteRecord, RemoteRoutes } from "./routes.js";
