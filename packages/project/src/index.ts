export type { ProjectConfig, ResourceEntry, ServerConfig, Wake, WebConfig } from "./config.js";
export {
  CONFIG_FILE,
  DEFAULT_OUT,
  NO_AUTH,
  RESOURCE_KEYS,
  ROOT_KEYS,
  SERVER_KEYS,
  STARTER_ACCESS,
  WAKES,
  WEB_KEYS,
  identifiesCallers,
  parseConfig,
  serializeConfig,
  withResource,
  sameResource,
  withStarterAccess,
} from "./config.js";

export type {
  FormSectionConfig,
  ResourceLayout,
  ThemeConfig,
  UnderAs,
  UnderConfig,
} from "./shape.js";
export { DETAILS_BLANK, FORM_SECTION_KEYS, LAYOUT_KEYS, UNDER_AS, UNDER_KEYS } from "./shape.js";

export { nearestName } from "./nearest.js";
export { packageNameProblem } from "./package-name.js";

export type {
  ChosenOptions,
  ConfiguredOption,
  LayerFile,
  PartId,
  Said,
  Saying,
  Status,
  Template,
  TemplateBase,
  TemplateChoices,
  TemplateId,
  TemplateOption,
  TemplateOptions,
  TemplateSource,
  TemplateVariables,
} from "./template.js";
export {
  CONFIG_SCHEMA_AT,
  builtIn,
  chooseOptions,
  configFor,
  isConfigured,
  isLayer,
  layerFileOf,
  pairedWith,
  partIds,
  parts,
  readTemplate,
  sectionOf,
  slugOf,
  templateDirectory,
  templateIds,
  templateOptionNames,
  templates,
} from "./template.js";

export {
  TEMPLATE_FILE,
  TEMPLATE_FORMAT,
  isModule,
  parseTemplate,
  serializeTemplate,
} from "./manifest.js";
export { loadTemplate } from "./load-template.js";
// How two names are told to be one file, for whatever else is held to a list
// of paths: a file a template may not bring, by whichever spelling.
export { compared } from "./landing.js";
// How the content of a file is kept as a string: one file of one template is no text.
export type { Encoding } from "./wrapper-jar.js";
export { WRAPPER_JAR, WRAPPER_PROPERTIES, encodingOf } from "./wrapper-jar.js";
