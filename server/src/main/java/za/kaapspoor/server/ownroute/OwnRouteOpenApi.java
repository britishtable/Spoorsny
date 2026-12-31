package za.kaapspoor.server.ownroute;

import io.swagger.v3.oas.models.media.Schema;
import java.util.Set;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The nullable bbox and line are arrays, which annotations cannot mark as null-or-array in 3.1; spelled out as oneOf [array, null]. */
@Configuration(proxyBeanMethods = false)
class OwnRouteOpenApi {

    @Bean
    OpenApiCustomizer nullableOwnRouteArrays() {
        return openApi -> {
            for (String name : new String[] {"OwnRoute", "OwnRouteWrite"}) {
                Schema<?> schema = openApi.getComponents().getSchemas().get(name);
                if (schema == null || schema.getProperties() == null) {
                    continue;
                }
                for (String property : new String[] {"bbox", "line"}) {
                    Schema<?> inner = (Schema<?>) schema.getProperties().get(property);
                    if (inner != null) {
                        schema.getProperties().put(property, new Schema<>()
                                .addOneOfItem(inner)
                                .addOneOfItem(new Schema<>().types(Set.of("null"))));
                    }
                }
            }
        };
    }
}
