package golden;

import java.time.Clock;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.ComponentScan;
import org.springframework.context.annotation.ComponentScan.Filter;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.FilterType;
import org.springframework.context.annotation.Profile;

import golden.kit.Memory;
import golden.kit.MemoryRepository;
import golden.kit.PostgresRepository;

/**
 * Not generated. The smallest app that serves the generated resources: the controllers and the kit
 * are found because they are under this package, and what is left to say is where records are kept.
 */
@SpringBootApplication
public class GoldenApplication {
    /** The kit's own repositories are left out: its tests have one. */
    private static final String KIT = "golden\\.kit\\..*";

    /** Every resource's repository in Postgres. */
    @Configuration
    @Profile("!memory")
    @ComponentScan(
            useDefaultFilters = false,
            includeFilters =
                    @Filter(type = FilterType.ASSIGNABLE_TYPE, classes = PostgresRepository.class),
            excludeFilters = @Filter(type = FilterType.REGEX, pattern = KIT))
    static class InPostgres {}

    /** Every resource's in memory, in the one memory. */
    @Configuration
    @Profile("memory")
    @ComponentScan(
            useDefaultFilters = false,
            includeFilters =
                    @Filter(type = FilterType.ASSIGNABLE_TYPE, classes = MemoryRepository.class),
            excludeFilters = @Filter(type = FilterType.REGEX, pattern = KIT))
    static class InMemory {
        @Bean
        Memory memory() {
            return new Memory(Clock.systemUTC());
        }
    }

    /** With no argument it hands out services on demand, for the spec: see {@link Services}. */
    public static void main(String[] args) {
        if (args.length == 0) {
            new Services(System.in, System.out).serve();
        } else {
            SpringApplication.run(GoldenApplication.class, args);
        }
    }
}
