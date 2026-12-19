package de.foosball.tracker;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

@SpringBootApplication
@ConfigurationPropertiesScan
public class FoosballTrackerApplication {

    public static void main(String[] args) {
        SpringApplication.run(FoosballTrackerApplication.class, args);
    }
}
