import type { GeneratedFile } from "@formationjs/core";
import { CALLER_PATH } from "@formationjs/server-kit";

import { javaString } from "./java.js";
import { java } from "./kit/file.js";
import { KIT_FOLDER } from "./kit/index.js";

/**
 * The route that answers who the service takes a caller to be, in a project
 * that identifies its callers.
 *
 * In the kit's package, since what it answers with is the kit's, and written
 * apart from it: Spring serves whatever controller it finds, and a project
 * that asks nobody would be answering at an address one of its own resources
 * may have.
 */

const ROUTE = java`package %KIT%;

import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Profile;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Who this service takes the caller to be: nobody, for a request with no proof of who sent it or
 * with proof that does not hold, and otherwise the caller and the roles every other route goes by.
 *
 * <p>Not under the {@code migrate} profile, where no request is answered and nothing says how a
 * caller is identified.
 */
@RestController
@Profile("!migrate")
public class WhoAmI {
    public static final String PATH = %PATH%;

    private final Intake intake;

    /** Refuses to start a service that is said to identify its callers and has no way to. */
    public WhoAmI(Intake intake, ObjectProvider<Identify> identify) {
        if (identify.stream().findAny().isEmpty()) {
            throw new NotReady(
                    "This service is generated to identify its callers (\"auth\" under \"server\""
                            + " in formation.config.json), and has no Identify bean to do it.",
                    "Supply one. formation upgrade writes the class for the \"auth\" that is set.");
        }
        this.intake = intake;
    }

    /** For this caller and this moment: nothing on the way may answer another one with it. */
    @GetMapping(PATH)
    ResponseEntity<byte[]> whoAmI(HttpServletRequest request) {
        Caller caller = intake.whoSent(request);

        return new Answer(200, caller.tree(), Map.of("Cache-Control", "no-store")).response(null);
    }
}
`;

const TEST = java`package %KIT%;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.support.StaticListableBeanFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.mock.web.MockHttpServletRequest;

/** Who a caller is told they are, which is who every other route takes them for. */
class WhoAmITest {
    private static final Identify BY_NAME =
            headers -> {
                String name = headers.once("x-name");

                return name == null
                        ? Caller.NOBODY
                        : new Caller(name, List.of("clerk"), "CN=\"ONE\"");
            };

    @Test
    void answersWithTheCaller() {
        MockHttpServletRequest twice = named("ann");

        twice.addHeader("X-Name", "ann");
        assertEquals(
                "{\"kind\":\"identified\",\"subject\":\"ann\",\"roles\":[\"clerk\"],"
                        + "\"issuer\":\"CN=\\\"ONE\\\"\"}",
                said(BY_NAME, named("ann")));
        assertEquals("{\"kind\":\"anonymous\"}", said(BY_NAME, new MockHttpServletRequest()));
        assertEquals("{\"kind\":\"anonymous\"}", said(BY_NAME, twice));
        assertEquals("{\"kind\":\"anonymous\"}", said(headers -> null, named("ann")));
    }

    /** Not being able to tell is no answer that the caller is nobody. */
    @Test
    void failsWhereWhoIsCallingCannotBeFoundOut() {
        Identify broken =
                headers -> {
                    throw new IOException("no answer");
                };

        assertThrows(IllegalStateException.class, () -> said(broken, named("ann")));
    }

    @Test
    void doesNotStartWithNoWayToFindOut() {
        StaticListableBeanFactory none = new StaticListableBeanFactory();
        Intake intake = new Intake(BY_NAME, entry -> {});

        assertThrows(
                NotReady.class, () -> new WhoAmI(intake, none.getBeanProvider(Identify.class)));
    }

    private static MockHttpServletRequest named(String name) {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", WhoAmI.PATH);

        request.addHeader("X-Name", name);
        return request;
    }

    private static String said(Identify identify, MockHttpServletRequest request) {
        StaticListableBeanFactory beans = new StaticListableBeanFactory();
        // Nothing is put on record of it: who is calling is on that of what they do.
        Intake intake =
                new Intake(
                        identify,
                        entry -> {
                            throw new IOException("put on record");
                        });

        beans.addBean("identify", identify);

        ResponseEntity<byte[]> answer =
                new WhoAmI(intake, beans.getBeanProvider(Identify.class)).whoAmI(request);

        assertEquals(200, answer.getStatusCode().value());
        assertEquals("no-store", answer.getHeaders().getFirst("Cache-Control"));
        return new String(answer.getBody(), StandardCharsets.UTF_8);
    }
}
`;

export const whoAmIFiles = (basePackage: string): readonly GeneratedFile[] => {
  const kit = `${basePackage}.${KIT_FOLDER}`;
  const filled = (source: string): string =>
    source.replace("%KIT%", kit).replace("%PATH%", () => javaString(CALLER_PATH));

  return [
    { path: `src/main/java/${kit.replaceAll(".", "/")}/WhoAmI.java`, content: filled(ROUTE) },
    { path: `src/test/java/${kit.replaceAll(".", "/")}/WhoAmITest.java`, content: filled(TEST) },
  ];
};
