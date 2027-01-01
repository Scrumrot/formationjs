import type { Diagnostic, GeneratedFile } from "@formationjs/core";
import type { Resource } from "@formationjs/resource";
import { closedWhereUnstated, isGuarded } from "@formationjs/resource";
import type { Guard } from "@formationjs/server-kit";
import {
  CALLER_DESCRIBED,
  CALLER_PATH,
  SECURITY_SCHEME,
  componentNames,
  describeResource,
  serverNames,
} from "@formationjs/server-kit";

import { javaString } from "./java.js";
import { java } from "./kit/file.js";
import { KIT_FOLDER } from "./kit/index.js";
import { folderClashes } from "./model.js";

/**
 * The project's routes as one OpenAPI 3.1 document, and the route that serves
 * it.
 *
 * Worked out here and not by the service as it runs, as the Rust target does
 * it and by the same function: each resource's part is `describeResource`'s,
 * put together as those apps put theirs together. So a client generated from
 * one service's document fits the others. What differs is what differs: no
 * files of records as CSV, and no write that loses a race.
 *
 * In the jar it is laid out in lines, for whoever reviews a change to it. It
 * is sent on one line, as the others send theirs.
 */

const DOCUMENT = "openapi.json";

export type SpringOpenApiInput = Readonly<{
  /** Every resource of the project, in the order they are to be described. */
  resources: readonly Resource[];
  /** What the document calls the service, and which version of it. */
  name: string;
  version: string;
  basePackage: string;
  /** Where it is served. */
  path?: string;
  /** The rules each resource was generated with, by its slug. One that is not here is open. */
  guards?: Readonly<Record<string, Guard>>;
  /** How a caller proves who they are, as an OpenAPI Security Scheme Object. */
  securityScheme?: unknown;
  /** Whether the project answers who is calling at a route of its own: see `emitSpringApp`. */
  identifies?: boolean;
}>;

/** The rules a resource's routes are described with: the ones it was generated with, or none. */
const guardOf = ({ guards = {} }: SpringOpenApiInput, resource: Resource): Guard | undefined => {
  const guard = Object.hasOwn(guards, resource.slug) ? guards[resource.slug] : undefined;

  if (guard === undefined) return undefined;

  const access = closedWhereUnstated(guard.access, resource.operations);

  return isGuarded(access) ? { ...guard, access } : undefined;
};

export type SpringOpenApiOutput = Readonly<{
  files: readonly GeneratedFile[];
  diagnostics: readonly Diagnostic[];
}>;

/** The document, as data. */
const documentOf = (input: SpringOpenApiInput): unknown => {
  const { resources, name, version, securityScheme } = input;
  const parts = resources.map((resource) => ({
    slug: resource.slug,
    // A write holds its record while it decides, and so never loses a race.
    part: describeResource(resource, serverNames(resource), guardOf(input, resource), {
      reviseConflicts: false,
      files: false,
    }),
  }));

  return {
    openapi: "3.1.0",
    info: { title: name, version },
    tags: parts.map(({ part }) => part.tag),
    paths: Object.fromEntries([
      // The service's own route, which no resource describes.
      ...(input.identifies === true ? [[CALLER_PATH, CALLER_DESCRIBED] as const] : []),
      ...parts.flatMap(({ slug, part }) => [
        ...(part.collection === undefined ? [] : [[`/${slug}`, part.collection] as const]),
        ...(part.one === undefined ? [] : [[`/${slug}/{${part.keyParameter}}`, part.one] as const]),
      ]),
    ]),
    components: {
      schemas: Object.fromEntries(parts.flatMap(({ part }) => Object.entries(part.schemas))),
      // Declared only where an operation points at it, as the other targets do.
      ...(resources.some((resource) => guardOf(input, resource) !== undefined)
        ? { securitySchemes: { [SECURITY_SCHEME]: securityScheme } }
        : {}),
    },
  };
};

const ROUTE = java`package %KIT%;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Map;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * The description of every route, as an OpenAPI 3.1 document. It was written with the routes, and
 * is a file of the jar. All that is put in as the service starts is what it is called, which is
 * {@code spring.application.name}.
 */
@RestController
public class OpenApi {
    public static final String PATH = %PATH%;

    private final byte[] document;

    public OpenApi(@Value("${"$"}{spring.application.name:}") String name) throws IOException {
        try (InputStream file = OpenApi.class.getResourceAsStream("/${DOCUMENT}")) {
            String read = new String(file.readAllBytes(), StandardCharsets.UTF_8);

            // Laid out in lines in the file, to be read there, and on one line to be sent.
            document = Json.text(called(name, Json.parse(read))).getBytes(StandardCharsets.UTF_8);
        }
    }

    /** The document with the service's own name for its title, where it has one. */
    @SuppressWarnings("unchecked")
    private static Object called(String name, Object read) {
        if (!name.isBlank()) {
            ((Map<String, Map<String, Object>>) read).get("info").put("title", name);
        }
        return read;
    }

    @GetMapping(PATH)
    ResponseEntity<byte[]> document() {
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(document);
    }
}
`;

const ROUTE_TEST = java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** The document is served where it is said to be, whole and on one line. */
class OpenApiTest {
    @Test
    void servesTheDocument() throws Exception {
        assertEquals("a \"name\"", titleOf(served("a \"name\"")));
        assertNotEquals("", titleOf(served("")));
    }

    private static Object titleOf(Map<?, ?> document) {
        return ((Map<?, ?>) document.get("info")).get("title");
    }

    private static Map<?, ?> served(String name) throws Exception {
        MockHttpServletResponse answer =
                MockMvcBuilders.standaloneSetup(new OpenApi(name))
                        .build()
                        .perform(MockMvcRequestBuilders.get(OpenApi.PATH))
                        .andReturn()
                        .getResponse();

        answer.setCharacterEncoding("UTF-8");

        String sent = answer.getContentAsString();
        Map<?, ?> document = (Map<?, ?>) Json.parse(sent);

        assertEquals(200, answer.getStatus());
        assertTrue(answer.getContentType().startsWith("application/json"));
        assertEquals("3.1.0", document.get("openapi"));
        assertTrue(document.get("paths") instanceof Map);
        assertFalse(sent.contains("\n"));
        return document;
    }
}
`;

/** Each name that two resources would both file a schema under, of which one would be lost. */
const clashes = (resources: readonly Resource[]): readonly Diagnostic[] => {
  const filed = resources.flatMap((resource) =>
    componentNames(resource, serverNames(resource)).map((name) => ({ name, by: resource.name })),
  );

  return filed.flatMap(({ name, by }, at) => {
    const before = filed.slice(0, at).find((other) => other.name === name);

    return before === undefined
      ? []
      : [
          {
            severity: "error" as const,
            code: "emit/capability-unsupported" as const,
            message: `"${before.by}" and "${by}" each describe a schema named "${name}", and an OpenAPI document has one schema to a name. Rename one of the two.`,
          },
        ];
  });
};

/** A guarded operation says it takes a scheme, and a document that does not say which is no use. */
const unproven = (input: SpringOpenApiInput): readonly Diagnostic[] =>
  input.securityScheme !== undefined
    ? []
    : input.resources
        .filter((resource) => guardOf(input, resource) !== undefined)
        .slice(0, 1)
        .map((resource) => ({
          severity: "error" as const,
          code: "emit/capability-unsupported" as const,
          message: `"${resource.name}" asks who is calling, and the document is not told how a caller proves it. Give it a "securityScheme".`,
        }));

export const emitSpringOpenApi = (input: SpringOpenApiInput): SpringOpenApiOutput => {
  const { resources, basePackage, path = `/${DOCUMENT}` } = input;
  const diagnostics = [...folderClashes(resources), ...clashes(resources), ...unproven(input)];
  const kit = `${basePackage}.${KIT_FOLDER}`;
  const at = (source: "main" | "test", name: string): string =>
    `src/${source}/java/${kit.replaceAll(".", "/")}/${name}.java`;
  const filled = (source: string): string =>
    source.replace("%KIT%", kit).replace("%PATH%", () => javaString(path));

  return diagnostics.length > 0
    ? { files: [], diagnostics }
    : {
        files: [
          {
            path: `src/main/resources/${DOCUMENT}`,
            content: `${JSON.stringify(documentOf(input), null, 2)}\n`,
          },
          { path: at("main", "OpenApi"), content: filled(ROUTE) },
          { path: at("test", "OpenApiTest"), content: filled(ROUTE_TEST) },
        ],
        diagnostics,
      };
};
