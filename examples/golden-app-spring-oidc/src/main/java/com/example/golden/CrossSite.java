package com.example.golden;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.List;
import java.util.Set;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import com.example.golden.kit.Json;

/**
 * A write from another site is refused, before any route is asked (cross-site request forgery).
 *
 * <p>A page on any site can have a browser send a request to an address it knows. The browser sends
 * it with whatever it holds for that address: a certificate, where a proxy in front asks for one,
 * and a cookie, in a project that comes to keep a session in one. So what arrives says it is from
 * somebody the service knows, and that person never asked for it.
 *
 * <p>A browser also says where a request comes from, in two headers no page can write or take off.
 * So the rule, for every method but GET, HEAD and OPTIONS:
 *
 * <ol>
 *   <li>It says {@code Sec-Fetch-Site}: it goes on where that is {@code same-origin} or {@code
 *       none}, and is refused for anything else. {@code same-site} is refused: a page on a sibling
 *       of this site's name is somebody else's page.
 *   <li>It does not, and says {@code Origin}: it goes on where that origin's host is the host the
 *       request is addressed to ({@code Host}). By the host and not the whole origin, since what
 *       ends TLS in front of this service is the only one that knows which scheme it came by.
 *   <li>It says neither: no browser sent it, and it goes on.
 * </ol>
 *
 * <p>A header that arrived twice is not one answer, and is refused. It is the rule of Go's {@code
 * http.CrossOriginProtection}. What stands in front has to hand on {@code Host} as the browser
 * wrote it.
 *
 * <p>No setting turns this off, and there is no list of other origins that may write. A project
 * that comes to need one adds it here, by name.
 *
 * <p>It is one of two things that each refuse such a write. The other is the routes', which read a
 * body as JSON only where its {@code Content-Type} says so: a type no page can have a browser send
 * to another site without the browser asking first.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
class CrossSite extends OncePerRequestFilter {
    /** For whoever reads the answer. The word beside it, {@code cross_site}, is for a program. */
    static final String MESSAGE =
            "A browser sent this request for a page of another site, and it would change something"
                    + " here. A write is taken from this app's own pages, and from a program that"
                    + " is no browser.";

    private static final Set<String> ONLY_ASKS = Set.of("GET", "HEAD", "OPTIONS");

    private static final Set<String> FROM_HERE = Set.of("same-origin", "none");

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain next)
            throws ServletException, IOException {
        if (!refuses(request)) {
            next.doFilter(request, response);
            return;
        }

        String body = "{\"error\":\"cross_site\",\"message\":" + Json.text(MESSAGE) + "}";

        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setHeader("Cache-Control", "no-store");
        response.setContentType("application/json");
        response.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
    }

    /** Whether a request is a write that a browser says a page of another site had it send. */
    static boolean refuses(HttpServletRequest request) {
        List<String> site = sent(request, "Sec-Fetch-Site");
        List<String> origin = sent(request, "Origin");
        List<String> host = sent(request, "Host");

        if (ONLY_ASKS.contains(request.getMethod())) {
            return false;
        }
        if (!site.isEmpty()) {
            return site.size() > 1 || !FROM_HERE.contains(site.get(0));
        }
        return !origin.isEmpty()
                && (origin.size() > 1
                        || host.size() != 1
                        || !isHere(lowered(origin.get(0)), lowered(host.get(0))));
    }

    private static List<String> sent(HttpServletRequest request, String name) {
        return Collections.list(request.getHeaders(name));
    }

    private static boolean isHere(String origin, String host) {
        return !host.isEmpty()
                && (origin.equals("http://" + host) || origin.equals("https://" + host));
    }

    /** The letters A to Z in lower case, and no other: a host is compared as it was sent. */
    private static String lowered(String text) {
        return text.chars()
                .map(unit -> unit >= 'A' && unit <= 'Z' ? unit + ('a' - 'A') : unit)
                .collect(
                        StringBuilder::new, StringBuilder::appendCodePoint, StringBuilder::append)
                .toString();
    }
}
