package za.kaapspoor.server.web;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.Properties;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.YamlPropertiesFactoryBean;
import org.springframework.core.io.ClassPathResource;

/**
 * L7: production runs with no profile, so application.yml alone decides it. The endpoint map (Swagger UI and the
 * OpenAPI document) stays off there; the test and dev profiles turn it on.
 */
class ApiDocsProductionTest {

    private static Properties yaml(String file) {
        YamlPropertiesFactoryBean factory = new YamlPropertiesFactoryBean();
        factory.setResources(new ClassPathResource(file));
        return factory.getObject();
    }

    @Test
    void productionServesNoApiDocsOrSwaggerUi() {
        Properties prod = yaml("application.yml");
        assertThat(prod.getProperty("springdoc.api-docs.enabled")).isEqualTo("false");
        assertThat(prod.getProperty("springdoc.swagger-ui.enabled")).isEqualTo("false");
    }

    @Test
    void devAndTestProfilesKeepThem() {
        for (String file : new String[] {"application-dev.yml", "application-test.yml"}) {
            Properties p = yaml(file);
            assertThat(p.getProperty("springdoc.api-docs.enabled")).as(file).isEqualTo("true");
            assertThat(p.getProperty("springdoc.swagger-ui.enabled")).as(file).isEqualTo("true");
        }
    }
}
