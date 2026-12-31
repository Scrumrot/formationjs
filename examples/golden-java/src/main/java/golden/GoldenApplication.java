package golden;

import java.time.Clock;

import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;

import golden.orders.OrderMemoryRepository;
import golden.orders.OrderRepository;

/**
 * Not generated. The smallest app that serves the generated resource: the controller and the kit
 * are found because they are under this package, and what is left to say is where records are kept.
 */
@SpringBootApplication
public class GoldenApplication {
    @Bean
    OrderRepository orders() {
        return new OrderMemoryRepository(Clock.systemUTC());
    }

    /** Hands out services on demand, for the spec: see {@link Services}. */
    public static void main(String[] args) {
        new Services(System.in, System.out).serve();
    }
}
