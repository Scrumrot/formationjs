package golden;

import java.time.Clock;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.transaction.support.TransactionOperations;

import golden.orders.OrderMemoryRepository;
import golden.orders.OrderPostgresRepository;
import golden.orders.OrderRepository;

/**
 * Not generated. The smallest app that serves the generated resource: the controller and the kit
 * are found because they are under this package, and what is left to say is where records are kept.
 */
@SpringBootApplication
public class GoldenApplication {
    @Bean
    @Profile("!memory")
    OrderRepository orders(JdbcClient client, TransactionOperations transactions) {
        return new OrderPostgresRepository(client, transactions);
    }

    @Bean
    @Profile("memory")
    OrderRepository ordersInMemory() {
        return new OrderMemoryRepository(Clock.systemUTC());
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
