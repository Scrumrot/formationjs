// Who is calling, and where entries go, in this example alone, and the rules the
// Rust example's spec is run under. A project
// supplies both as beans, and what it supplies depends on how its people sign
// in. Here nobody does: a request says who it is from, in words the spec
// chose, and is believed. So this is written by the example's own generator
// and by nothing that a project is made with.

/** Said in place of a caller, where finding out who is calling is to fail. */
const BOOM = "boom";

/** Said by name in place of a caller, in the headers of the Rust example's spec, for the same. */
const OUT_OF_REACH = "out-of-reach";

/** Sent as X-Request-Id, where putting the request on record is to fail. */
const FULL = "record-is-full";

export const callersClass = (base) => ({
  path: `src/main/java/${base}/callers/TestCallers.java`,
  content: `package ${base}.callers;

import java.io.IOException;
import java.util.List;
import java.util.Map;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import ${base}.kit.Audit;
import ${base}.kit.Caller;
import ${base}.kit.Headers;
import ${base}.kit.Identify;
import ${base}.kit.Json;
import ${base}.kit.ToOutput;

/**
 * For this example's spec and for nothing else: it believes whatever a request says of its sender.
 * The Authorization header is a caller as JSON, so that a subject may hold any character at all.
 * Without one, a caller is said as the Rust example's spec says them: a name and roles, each in a
 * header of its own.
 */
@Configuration
public class TestCallers {
    private static final String PASSWORD = "password=hunter2";

    @Bean
    Identify identify() {
        return TestCallers::caller;
    }

    /** The output, until a request says that there is no more room in it. */
    @Bean
    Audit audit() {
        ToOutput output = new ToOutput();

        return entry -> {
            if ("${FULL}".equals(entry.arrival().claimed().get("requestId"))) {
                throw new IOException(PASSWORD);
            }
            output.put(entry);
        };
    }

    private static Caller caller(Headers headers) throws IOException {
        String said = headers.once("Authorization");

        if (said == null) {
            return named(headers);
        }
        if (said.equals("${BOOM}")) {
            throw new IOException(PASSWORD);
        }

        Map<?, ?> caller = (Map<?, ?>) Json.parse(said);
        List<String> roles =
                ((List<?>) caller.get("roles")).stream().map(Object::toString).toList();

        return new Caller((String) caller.get("subject"), roles, (String) caller.get("issuer"));
    }

    private static Caller named(Headers headers) throws IOException {
        String subject = headers.once("x-golden-caller");
        String roles = headers.once("x-golden-roles");

        if (subject == null) {
            return Caller.NOBODY;
        }
        if (subject.equals("${OUT_OF_REACH}")) {
            throw new IOException(PASSWORD);
        }
        return Caller.of(
                subject, roles == null || roles.isEmpty() ? new String[0] : roles.split(","));
    }
}
`,
});

/** What is between a bracket and the one that closes it, with what stands before it. */
const closed = (text, from) => {
  const end = [...text.slice(from)].reduce(
    ({ depth, at }, mark, here) =>
      at !== undefined
        ? { depth, at }
        : mark === "("
          ? { depth: depth + 1 }
          : mark === ")"
            ? { depth: depth - 1, ...(depth === 1 ? { at: from + here + 1 } : {}) }
            : { depth },
    { depth: 0 },
  ).at;

  if (from < 0 || end === undefined)
    throw new Error("a resource that has rules is written without");
  return text.slice(from, end);
};

/** One resource under rules: its guard as the emitter wrote it, and what its handlers are of. */
const ruledOne = ({ name, files }) => {
  const source = (end) => {
    const found = files.find(
      ({ path }) => path.endsWith(`/main/java/${end}`) || path.endsWith(end),
    );

    if (found === undefined) throw new Error(`no ${end} was written`);
    return found.content;
  };
  const resource = source(`/${name}Resource.java`);
  const at = resource.indexOf("new Guard(");
  const indent = at - resource.lastIndexOf("\n", at) - 1;
  const types = /Handlers<([^>]+)> handlers;/.exec(source(`/${name}Routes.java`))?.[1];

  if (types === undefined) throw new Error(`the routes of ${name} have no handlers`);
  return {
    name,
    types,
    folder: /^package .*\.(\w+);$/m.exec(resource)?.[1],
    guard: closed(resource, at)
      .split("\n")
      .map((line, row) => (row === 0 ? line : line.slice(indent - 12)))
      .join("\n"),
  };
};

/**
 * Seven of the resources that are open here, under the rules the Rust example's
 * GraphQL is held under, where the service is started with the profile "ruled".
 * So the spec that holds that service to the TypeScript one holds this one too,
 * request for request, and nothing of those rules is written here by hand.
 */
export const ruledClass = (base, resources) => {
  const all = resources.map(ruledOne);
  const imports = [
    ...["Access", "Grant", "Guard", "Handlers", "Intake", "Keeping", "Operation"].map(
      (name) => `${base}.kit.${name}`,
    ),
    ...all.flatMap(({ name, folder }) =>
      ["", "Input", "Repository", "Resource", "Routes"].map(
        (end) => `${base}.${folder}.${name}${end}`,
      ),
    ),
  ].sort();

  return {
    path: `src/main/java/${base}/callers/Ruled.java`,
    content: `package ${base}.callers;

import java.util.UUID;

import org.springframework.beans.factory.ListableBeanFactory;
import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;

${imports.map((name) => `import ${name};`).join("\n")}

/**
 * For this example's spec and for nothing else. Under the profile "ruled" the resources here, which
 * are anyone's, have the rules of the Rust example's guarded project: each a guard as the emitter
 * writes it for a resource with those rules.
 */
@Configuration(proxyBeanMethods = false)
@Profile("ruled")
public class Ruled {
${all
  .map(
    ({ name, guard }) => `    private static final Guard ${name.toUpperCase()} =
            ${guard};
`,
  )
  .join("\n")}
    /** The routes of each, which ask handlers under those rules in place of their own. */
    @Bean
    static BeanPostProcessor underRules(ListableBeanFactory beans) {
        return new BeanPostProcessor() {
            @Override
            public Object postProcessAfterInitialization(Object bean, String name) {
                return under(beans, bean);
            }
        };
    }

    private static Object under(ListableBeanFactory beans, Object bean) {
${all
  .map(
    ({ name }) => `        if (bean.getClass() == ${name}Routes.class) {
            return new ${name}Ruled(
                    beans.getBean(${name}Repository.class), beans.getBean(Intake.class));
        }
`,
  )
  .join("")}        return bean;
    }

${all
  .map(
    ({ name, types }) => `    private static final class ${name}Ruled extends ${name}Routes {
        private final Handlers<${types}> ruled;

        ${name}Ruled(${name}Repository repository, Intake intake) {
            super(repository, intake);
            this.ruled =
                    new Handlers<>(
                            ${name}Resource.RESOURCE.guarded(${name.toUpperCase()}),
                            repository,
                            intake);
        }

        @Override
        public Handlers<?, ?, ?> handlers() {
            return ruled;
        }
    }
`,
  )
  .join("\n")}}
`,
  };
};
