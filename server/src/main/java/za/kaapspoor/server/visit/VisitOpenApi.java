package za.kaapspoor.server.visit;

import io.swagger.v3.oas.models.media.Schema;
import java.util.Set;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * A visit's visibility is null for one a hike ticked, and annotations cannot mark an enum as null-or-value
 * in 3.1; spelled out as oneOf [enum, null].
 */
@Configuration(proxyBeanMethods = false)
class VisitOpenApi {

    @Bean
    OpenApiCustomizer nullableVisitVisibility() {
        return openApi -> {
            for (String name : new String[] {"Visit", "VisitWrite"}) {
                Schema<?> schema = openApi.getComponents().getSchemas().get(name);
                if (schema == null || schema.getProperties() == null) {
                    continue;
                }
                Schema<?> inner = (Schema<?>) schema.getProperties().get("visibility");
                if (inner != null) {
                    schema.getProperties().put("visibility", new Schema<>()
                            .addOneOfItem(inner)
                            .addOneOfItem(new Schema<>().types(Set.of("null"))));
                }
            }
        };
    }
}
