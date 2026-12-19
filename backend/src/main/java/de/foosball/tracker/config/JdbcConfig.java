package de.foosball.tracker.config;

import org.springframework.beans.factory.config.BeanPostProcessor;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.data.jdbc.core.mapping.JdbcMappingContext;

@Configuration
public class JdbcConfig {

    /**
     * Unquoted identifiers. Quoted, the explicit lower-case names ({@code @Table("app_user")}) and
     * the derived names (upper-cased for H2) would not match the tables in H2 (dev, tests);
     * unquoted, H2 and PostgreSQL resolve both the same way.
     */
    @Bean
    static BeanPostProcessor unquotedIdentifiers() {
        return new BeanPostProcessor() {
            @Override
            public Object postProcessBeforeInitialization(Object bean, String beanName) {
                if (bean instanceof JdbcMappingContext context) {
                    context.setForceQuote(false);
                }
                return bean;
            }
        };
    }
}
