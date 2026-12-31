// Who is calling, and where entries go, in this example alone. A project
// supplies both as beans, and what it supplies depends on how its people sign
// in. Here nobody does: a request says who it is from, in words the spec
// chose, and is believed. So this is written by the example's own generator
// and by nothing that a project is made with.

/** Said in place of a caller, where finding out who is calling is to fail. */
const BOOM = "boom";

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
            return Caller.NOBODY;
        }
        if (said.equals("${BOOM}")) {
            throw new IOException(PASSWORD);
        }

        Map<?, ?> caller = (Map<?, ?>) Json.parse(said);
        List<String> roles =
                ((List<?>) caller.get("roles")).stream().map(Object::toString).toList();

        return new Caller((String) caller.get("subject"), roles, (String) caller.get("issuer"));
    }
}
`,
});
