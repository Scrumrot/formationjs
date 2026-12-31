package golden;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;

import golden.kit.Json;
import golden.kit.Numbers;
import golden.kit.TextPattern;

/** What JavaScript answered when the project was generated, asked of Java: see tables.mjs. */
class TablesTest {
    static Stream<Map<?, ?>> patterns() throws IOException {
        return rows("patterns");
    }

    @ParameterizedTest
    @MethodSource("patterns")
    void findsAPatternWhereJavaScriptDoes(Map<?, ?> row) {
        String expression = row.get("expression").toString();
        TextPattern pattern =
                (boolean) row.get("byUnit")
                        ? TextPattern.byUnit(expression)
                        : TextPattern.byCharacter(expression);
        List<?> found = (List<?>) row.get("found");
        List<?> not = (List<?>) row.get("not");

        assertTrue(found.size() + not.size() > 50);
        assertEquals(found, found.stream().filter(text -> pattern.found(text.toString())).toList());
        assertEquals(not, not.stream().filter(text -> !pattern.found(text.toString())).toList());
    }

    @Test
    void writesANumberAsJavaScriptDoes() throws IOException {
        List<Map<?, ?>> all = rows("numbers").toList();

        assertTrue(all.size() > 1000);
        for (Map<?, ?> row : all) {
            long bits = Long.parseUnsignedLong(row.get("bits").toString(), 16);

            assertEquals(row.get("text"), Numbers.text(Double.longBitsToDouble(bits)));
        }
    }

    private static Stream<Map<?, ?>> rows(String table) throws IOException {
        String text = Files.readString(Path.of("src/test/resources/" + table + ".json"));

        return ((List<?>) Json.parse(text)).stream().map(row -> (Map<?, ?>) row);
    }
}
