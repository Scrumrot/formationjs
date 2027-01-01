package com.example.golden;

import org.apache.commons.logging.Log;
import org.apache.commons.logging.LogFactory;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.core.env.ConfigurableEnvironment;

import com.example.golden.kit.GivenSettings;
import com.example.golden.kit.Identify;

/**
 * How this service finds out who is calling: by the client certificate the proxy in front of it
 * checked. See {@link ByCertificate}, which is yours to change, as this is.
 *
 * <p>Not under the {@code migrate} profile, which answers nobody: a migration is started with a
 * database's settings and none of these. A service started under it all the same has no way to find
 * out who is calling, and closes every route that is not open to anyone.
 */
@Configuration(proxyBeanMethods = false)
@Profile("!migrate")
class SignIn {
    private static final Log LOG = LogFactory.getLog(SignIn.class);

    @Bean
    Identify identify(ConfigurableEnvironment environment) {
        return ByCertificate.from(name -> GivenSettings.given(environment, name), LOG::warn);
    }
}
