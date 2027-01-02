import type { KitFile } from "./file.js";
import { java } from "./file.js";

/**
 * The classes only a subgraph has: what a gateway hands it, and what a field may
 * be called. The rest of a subgraph is the classes every graph has, with gaps
 * filled in (`graphFiles`).
 */
export const SUBGRAPH_FILES: readonly KitFile[] = [
  {
    name: "GraphEntities",
    source: java`package %KIT%;

import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;

import graphql.GraphQLContext;
import graphql.execution.CoercedVariables;
import graphql.language.IntValue;
import graphql.language.ObjectField;
import graphql.language.ObjectValue;
import graphql.language.StringValue;
import graphql.language.Value;
import graphql.schema.Coercing;
import graphql.schema.CoercingParseLiteralException;
import graphql.schema.GraphQLScalarType;
import graphql.schema.GraphQLType;

/**
 * The records a gateway may ask for by their keys, and what it may say to ask for one: its type,
 * its key, and nothing more.
 *
 * <p>Anything else refuses the whole request, before anything is asked for it. A gateway that sends
 * it has composed a schema this service does not have, and every answer it put together from the
 * rest would be a guess. What it is told is where, as of any variable that does not fit, and
 * nothing of what it sent.
 */
final class GraphEntities implements Coercing<GraphEntities.Named, GraphEntities.Named> {
    /** The field of Query a gateway reads the schema of a subgraph at. */
    static final String SERVICE = "_service";

    /** The field of Query it asks for records at. */
    static final String FIELD = "_entities";

    /** The type of what it says to ask for one. */
    static final String SCALAR = "_Any";

    /**
     * A record by its type and its key. The key is null where what was sent in its place is none,
     * which is so only of what was not held to the schema yet.
     */
    record Named(String type, String key) {}

    /** A record that was asked for so, and which type it is of: the field may answer several. */
    record Held(String type, Object record) {}

    private final Map<String, String> keys;

    /** @param keys the types a gateway may ask a record of, each with the field its key is in */
    GraphEntities(Map<String, String> keys) {
        this.keys = keys;
    }

    /** Whether a field of Query is one of the two that only a gateway has a use for. */
    static boolean isAskedByAGateway(String field) {
        return field.equals(SERVICE) || field.equals(FIELD);
    }

    /** What takes the values of a type, where it is the scalar of a representation, or null. */
    static GraphEntities of(GraphQLType type) {
        return type instanceof GraphQLScalarType scalar
                        && scalar.getCoercing() instanceof GraphEntities entities
                ? entities
                : null;
    }

    /**
     * What a value names, or null where it names no type this service answers for. It looks at two
     * names of whatever it is handed and no further, so it costs the same however much was sent.
     */
    Named named(Object value) {
        if (!(value instanceof Map<?, ?> fields)
                || !(fields.get("__typename") instanceof String type)
                || !keys.containsKey(type)) {
            return null;
        }
        return new Named(type, keyOf(fields.get(keys.get(type))));
    }

    /**
     * A key as an ID is read: text, or a whole number that is read as itself. Past 2^53 it is read
     * as the nearest there is, whose digits are another record's key.
     */
    private static String keyOf(Object key) {
        if (key instanceof String text) {
            return text;
        }
        return key instanceof Double number
                        && number == Math.rint(number)
                        && !GraphValues.isRounded(number)
                ? Numbers.text(number)
                : null;
    }

    /** What a value names, where it is a type, its key and nothing more, and null where not. */
    Named represented(Object value) {
        Named named = named(value);

        return named != null && named.key() != null && ((Map<?, ?>) value).size() == 2
                ? named
                : null;
    }

    /**
     * A representation written in the document, as the value it would have been sent as. One level
     * of it: a key is no more than that. A variable inside one is not read, and so is no key.
     */
    static Object inDocument(Value<?> value, Function<IntValue, String> digits) {
        if (!(value instanceof ObjectValue object)) {
            return null;
        }

        Map<String, Object> fields = new HashMap<>();

        for (ObjectField field : object.getObjectFields()) {
            fields.put(field.getName(), written(field.getValue(), digits));
        }
        return fields;
    }

    private static Object written(Value<?> value, Function<IntValue, String> digits) {
        if (value instanceof StringValue text) {
            return text.getValue();
        }
        return value instanceof IntValue number ? digits.apply(number) : null;
    }

    @Override
    public Named parseLiteral(
            Value<?> value, CoercedVariables variables, GraphQLContext context, Locale locale) {
        // Whether it is one. What its key is, is read where the text it was written in is known.
        Named named = represented(inDocument(value, number -> number.getValue().toString()));

        if (named == null) {
            throw new CoercingParseLiteralException("not a representation");
        }
        return named;
    }
}
`,
  },
  {
    name: "GraphRepresented",
    source: java`package %KIT%;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

import graphql.language.Argument;
import graphql.language.ArrayValue;
import graphql.language.Field;
import graphql.language.OperationDefinition;
import graphql.language.Value;
import graphql.language.VariableDefinition;
import graphql.language.VariableReference;

/**
 * The representations of one request, as the document and the variables give them, before either is
 * held to the schema: in a variable, which is how a gateway sends them, in that variable's default,
 * or in the document, where one of a list may be a variable too.
 *
 * <p>Each list is read once, and so is each default. A document has room for hundreds of fields
 * that name the same variable, which may hold as much as a body does, and for thousands of namings
 * of one variable in a list, whose default may be most of the document. This is done for any
 * request, before it is known who sent it.
 */
final class GraphRepresented {
    /**
     * A list, as it is counted.
     *
     * @param many how many there are, whether they can be read or not
     * @param counts how many of each type this service answers for
     * @param named what each of those names
     */
    record Listed(int many, Map<String, Integer> counts, List<GraphEntities.Named> named) {}

    private final GraphEntities entities;
    private final Map<String, Object> variables;
    private final GraphText text;
    private final Map<String, Listed> sent = new HashMap<>();
    private final Map<Value<?>, Listed> written = new IdentityHashMap<>();
    private final Map<Value<?>, Object> defaulted = new IdentityHashMap<>();

    GraphRepresented(GraphEntities entities, Map<String, Object> variables, GraphText text) {
        this.entities = entities;
        this.variables = variables;
        this.text = text;
    }

    /** What the variables of an operation are where they are not sent. */
    static Map<String, Value<?>> defaults(OperationDefinition operation) {
        Map<String, Value<?>> defaults = new HashMap<>();

        for (VariableDefinition variable : operation.getVariableDefinitions()) {
            if (variable.getDefaultValue() != null) {
                defaults.put(variable.getName(), variable.getDefaultValue());
            }
        }
        return defaults;
    }

    /** What a field is handed, with the defaults of the operation it is in. */
    Listed of(Field field, Map<String, Value<?>> defaults) {
        Value<?> value =
                field.getArguments().stream()
                        .filter(argument -> argument.getName().equals("representations"))
                        .findFirst()
                        .<Value<?>>map(Argument::getValue)
                        .orElse(null);

        if (value instanceof VariableReference variable) {
            String name = variable.getName();

            if (variables.containsKey(name)) {
                return sent.computeIfAbsent(name, each -> listed(itemsOf(variables.get(each))));
            }
            value = defaults.get(name);
        }
        return written.computeIfAbsent(value, each -> listed(writtenIn(each, defaults)));
    }

    /** A value that was sent, as a list. One that is none is a list of it: the language's rule. */
    private static List<?> itemsOf(Object value) {
        return value instanceof List<?> items ? items : Arrays.asList(value);
    }

    /** Likewise one that is written. Nothing at all is a list of nothing that can be read. */
    private List<?> writtenIn(Value<?> value, Map<String, Value<?>> defaults) {
        List<Object> items = new ArrayList<>();

        if (value instanceof ArrayValue list) {
            list.getValues().forEach(each -> items.add(one(each, defaults)));
        } else {
            items.add(one(value, defaults));
        }
        return items;
    }

    private Object one(Value<?> value, Map<String, Value<?>> defaults) {
        if (!(value instanceof VariableReference variable)) {
            return GraphEntities.inDocument(value, text::said);
        }
        if (variables.containsKey(variable.getName())) {
            return variables.get(variable.getName());
        }

        Value<?> written = defaults.get(variable.getName());

        // Read where it is first named. A whole number's digits are made from the number, which
        // takes longer the longer it is, and a key may be as long as a document.
        return written == null
                ? null
                : defaulted.computeIfAbsent(
                        written, each -> GraphEntities.inDocument(each, text::said));
    }

    private Listed listed(List<?> items) {
        List<GraphEntities.Named> named =
                items.stream().map(entities::named).filter(Objects::nonNull).toList();
        Map<String, Integer> counts = new HashMap<>();

        named.forEach(each -> counts.merge(each.type(), 1, Integer::sum));
        return new Listed(items.size(), counts, named);
    }
}
`,
  },
  {
    name: "GraphNames",
    source: java`package %KIT%;

import java.util.HashMap;
import java.util.Map;

import graphql.language.Field;

/**
 * What one place in the answer has been asked for so far: the name each field is answered under,
 * and the places below it, by the names they are under.
 *
 * <p>Below Query no field takes an argument, so the same field under a second name can only be the
 * same value again: one large value, asked for under a thousand names, would be an answer a
 * thousand times its size from one record. So a field of a record has one name: the first it is
 * asked for under in a place is the one it has there. Its key and {@code __typename} may have two:
 * a gateway asks for both of every record, beside whatever its caller called them. That is the
 * value twice at the most, since a third name is refused.
 *
 * <p>A place and not a selection. Fields of one name are merged into one record, from wherever in a
 * document they are, so two selections that each give a field one name may together give it two.
 * They find each other here.
 *
 * <p>Added to as a walk goes, and made for one walk. A visit costs a look in each of three tables,
 * whatever they hold, and there are no more places than there are visits.
 */
final class GraphNames {
    /** How long the other name of a field may be, in the units JavaScript counts text in. */
    static final int MAX_NAME = 64;

    private final Map<String, String> fields = new HashMap<>();
    private final Map<String, String> besides = new HashMap<>();
    private final Map<String, GraphNames> below = new HashMap<>();

    /** The place under this one by its name: the one there is, or a new one from now on. */
    GraphNames place(String name) {
        return below.computeIfAbsent(name, each -> new GraphNames());
    }

    /**
     * Whether a field of a record, or of a value inside one, is asked for here under a name it may
     * not have.
     *
     * @param isKey whether it is the record's key, which may have two
     */
    boolean isMisnamed(Field field, boolean isKey) {
        String name = field.getName();
        String under = field.getResultKey();
        boolean isLong = !under.equals(name) && under.length() > MAX_NAME;
        String first = fields.putIfAbsent(name, under);

        if (first == null || first.equals(under)) {
            return isLong;
        }
        if (!isKey && !name.equals("__typename")) {
            return true;
        }

        String second = besides.putIfAbsent(name, under);

        return isLong || (second != null && !second.equals(under));
    }
}
`,
  },
];
