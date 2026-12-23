import type { Audited, Resource } from "@formationjs/resource";
import {
  closedWhereUnstated,
  exampleOf,
  refusedOf,
  isGuarded,
  narrowsList,
  supports,
} from "@formationjs/resource";

import type { Guard, ServerBinding, ServerKitInput, ServerKitOutput } from "./adapters.js";
import { emitExample } from "./emit-example.js";
import { emitHandlers, handlersExports } from "./emit-handlers.js";
import { emitModel, modelDiagnostics } from "./emit-model.js";
import { emitOpenApi } from "./emit-openapi.js";
import { asked, dangles, emitRepository, needsManaged, pinned } from "./emit-repository.js";
import { emitTypes, typesExports } from "./emit-types.js";
import type { ServerNames } from "./names.js";
import {
  EXAMPLE_MODULE,
  HANDLERS_MODULE,
  MODEL_MODULE,
  OPENAPI_MODULE,
  REPOSITORY_MODULE,
  TYPES_MODULE,
  serverNames,
} from "./names.js";

/** Only the types the repository module actually declares for this resource. */
const repositoryTypes = (resource: Resource, names: ServerNames): readonly string[] => [
  ...(narrowsList(resource) ? [names.filterType] : []),
  ...(supports(resource, "list")
    ? [names.sortType, names.placeType, names.listQueryType, names.pageType]
    : []),
  ...(supports(resource, "create") ? [names.createResultType] : []),
  ...(supports(resource, "update")
    ? [names.updateResultType, names.changeType, names.revisionType]
    : []),
  ...(dangles(resource) ? [names.referenceType] : []),
  ...(supports(resource, "delete") ? [names.partingType, names.removalType] : []),
  ...(pinned(resource) ? [names.referrerType] : []),
  ...(asked(resource) ? [names.memoryRepositoryType] : []),
  ...(needsManaged(resource) ? [names.managedType] : []),
  names.repositoryType,
];

export const bindingOf = (
  resource: Resource,
  names: ServerNames,
  openapi = false,
  example = false,
  guard?: Guard,
  audited?: Audited,
): ServerBinding => ({
  names,
  ...(guard === undefined ? {} : { guard }),
  ...(audited === undefined ? {} : { audited }),
  modelModule: MODEL_MODULE,
  repositoryModule: REPOSITORY_MODULE,
  handlersModule: HANDLERS_MODULE,
  ...(openapi ? { openapiModule: OPENAPI_MODULE } : {}),
  ...(example ? { exampleModule: EXAMPLE_MODULE } : {}),
  publicValues: {
    [MODEL_MODULE]: [names.inputSchema],
    [REPOSITORY_MODULE]: [names.memoryRepository],
    [HANDLERS_MODULE]: handlersExports(resource, names, guard, audited).values,
    ...(openapi ? { [OPENAPI_MODULE]: [names.openApiFactory] } : {}),
    ...(example ? { [EXAMPLE_MODULE]: [names.example, names.refused] } : {}),
  },
  publicTypes: {
    [MODEL_MODULE]: [names.recordType, names.inputType, names.keyType],
    [REPOSITORY_MODULE]: repositoryTypes(resource, names),
    [HANDLERS_MODULE]: handlersExports(resource, names, guard, audited).types,
  },
});

/**
 * The modules every API and database adapter builds against, and the binding
 * that tells them what is in each. Unformatted; the CLI runs Prettier.
 *
 * Three are always written: the model, the repository, the handlers. The
 * description is written when it is asked for, and the example when one could
 * be made (see `exampleOf`, which also says why when it could not).
 */
/**
 * The guard a resource is generated with, of the one it was handed.
 *
 * Rules that open every operation to anyone ask nothing of a caller, and the
 * resource is generated as if it had none: see `ServerBinding.guard`. Decided
 * here, once, so that no adapter has to ask the question again.
 *
 * Before that, an operation the rules do not mention is closed: a map with
 * a gap in it must not come out as a resource with an open route.
 */
const settledGuard = (input: Pick<ServerKitInput, "resource" | "guard">): Guard | undefined => {
  const stated =
    input.guard === undefined
      ? undefined
      : {
          ...input.guard,
          access: closedWhereUnstated(input.guard.access, input.resource.operations),
        };

  return stated !== undefined && isGuarded(stated.access) ? stated : undefined;
};

export const emitServerKit = (input: ServerKitInput): ServerKitOutput => {
  const names = serverNames(input.resource);
  const exampled = exampleOf(input.resource, input.askValidator);
  const guard = settledGuard(input);

  return {
    binding: {
      ...bindingOf(
        input.resource,
        names,
        input.openapi === true,
        exampled.kind === "made",
        guard,
        input.audited,
      ),
      ...(exampled.kind === "made" && exampled.needs.length > 0
        ? {
            exampleNeeds: exampled.needs.map((need) => ({
              field: need.field,
              of: need.to.slug,
            })),
          }
        : {}),
    },
    files: [
      { path: `${MODEL_MODULE}.ts`, content: emitModel(input, names) },
      { path: `${REPOSITORY_MODULE}.ts`, content: emitRepository(input.resource, names) },
      {
        path: `${HANDLERS_MODULE}.ts`,
        content: emitHandlers(input.resource, names, guard, input.audited),
      },
      ...(input.openapi === true
        ? [{ path: `${OPENAPI_MODULE}.ts`, content: emitOpenApi(input, names, guard) }]
        : []),
      ...(exampled.kind === "made"
        ? [
            {
              path: `${EXAMPLE_MODULE}.ts`,
              content: emitExample(
                input,
                names,
                exampled.bodies,
                refusedOf(input.resource, exampled.bodies, input.askValidator),
              ),
            },
          ]
        : []),
    ],
    diagnostics: [...modelDiagnostics(input, names), ...exampled.diagnostics],
  };
};

/**
 * The half of the kit a browser is sent, for a resource whose routes the kit
 * did not write: the model, and the types module in place of the repository's
 * and the handlers'.
 *
 * It is what a client adapter needs and nothing more. A client takes types
 * from the modules a binding names and is not told what else is in them (see
 * `ClientAdapterInput`), so the binding here names the types module twice,
 * where `emitServerKit`'s names the repository and the handlers, and the
 * adapter writes the client it always writes. The model is the same file: it
 * holds the input validator, which a form asks in a browser as the routes ask
 * it on a server.
 *
 * The guard is settled as it is for the whole kit, so a client knows of a 401
 * and a 403 exactly where one written beside TypeScript routes would. Whether
 * the routes then answer them is their own language's emitter's to see to.
 *
 * No example is made and no description: the first is what a server's tests
 * write with and the second is of routes, and neither is written here.
 *
 * `adopted` is for a resource whose routes are not formation's in any
 * language: an API somebody else wrote, which a client was made for. The
 * page type is then the one that client builds, and says nothing of a
 * cursor, where beside formation's own routes it follows their rule for
 * which lists have one (`pageType`).
 */
export const emitWebKit = (
  input: Pick<
    ServerKitInput,
    "resource" | "schemaModule" | "schemaExport" | "schemaOrigin" | "guard"
  > &
    Readonly<{ adopted?: boolean }>,
): ServerKitOutput => {
  const names = serverNames(input.resource);
  const guard = settledGuard(input);
  const types = emitTypes(input.resource, names, input.adopted === true ? "adopted" : "ours");

  return {
    binding: {
      names,
      ...(guard === undefined ? {} : { guard }),
      modelModule: MODEL_MODULE,
      repositoryModule: TYPES_MODULE,
      handlersModule: TYPES_MODULE,
      publicValues: { [MODEL_MODULE]: [names.inputSchema] },
      publicTypes: {
        [MODEL_MODULE]: [names.recordType, names.inputType, names.keyType],
        [TYPES_MODULE]: typesExports(input.resource, names),
      },
    },
    files: [
      { path: `${MODEL_MODULE}.ts`, content: emitModel(input, names) },
      ...(types === undefined ? [] : [{ path: `${TYPES_MODULE}.ts`, content: types }]),
    ],
    diagnostics: modelDiagnostics(input, names),
  };
};
