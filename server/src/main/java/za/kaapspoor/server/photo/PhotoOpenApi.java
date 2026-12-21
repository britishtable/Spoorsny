package za.kaapspoor.server.photo;

import io.swagger.v3.oas.models.media.Schema;
import java.util.Set;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The nullable pin is an array, which annotations cannot mark as null-or-array in 3.1; spelled out as oneOf [array, null]. */
@Configuration(proxyBeanMethods = false)
class PhotoOpenApi {

    @Bean
    OpenApiCustomizer nullablePhotoPin() {
        return openApi -> {
            for (String name : new String[] {"Photo", "PhotoWrite"}) {
                Schema<?> schema = openApi.getComponents().getSchemas().get(name);
                if (schema == null || schema.getProperties() == null) {
                    continue;
                }
                Schema<?> inner = (Schema<?>) schema.getProperties().get("pin");
                if (inner != null) {
                    schema.getProperties().put("pin", new Schema<>()
                            .addOneOfItem(inner)
                            .addOneOfItem(new Schema<>().types(Set.of("null"))));
                }
            }
        };
    }
}
