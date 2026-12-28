package za.kaapspoor.server.hike;

import io.swagger.v3.oas.models.media.Schema;
import java.util.Map;
import java.util.Set;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** The shared hike's nullable arrays and its nullable review, spelled out as oneOf [it, null] (see HikeOpenApi). */
@Configuration(proxyBeanMethods = false)
class SharedHikeOpenApi {

    private static final Map<String, String[]> NULLABLE = Map.of(
            "SharedHike", new String[] {"line", "bbox"},
            "HikeAsFriends", new String[] {"line"},
            "SharedPhoto", new String[] {"pin"});

    @Bean
    OpenApiCustomizer nullableSharedHikeFields() {
        return openApi -> {
            NULLABLE.forEach((name, properties) -> {
                Schema<?> schema = openApi.getComponents().getSchemas().get(name);
                if (schema == null || schema.getProperties() == null) {
                    return;
                }
                for (String property : properties) {
                    Schema<?> inner = (Schema<?>) schema.getProperties().get(property);
                    if (inner != null) {
                        schema.getProperties().put(property, orNull(inner));
                    }
                }
            });
            for (String name : new String[] {"SharedHike", "FriendHike"}) {
                Schema<?> schema = openApi.getComponents().getSchemas().get(name);
                if (schema != null && schema.getProperties() != null) {
                    schema.getProperties().put("mapPicture", orNull(new Schema<>().$ref("#/components/schemas/MapPicture")));
                }
            }
            Schema<?> hike = openApi.getComponents().getSchemas().get("SharedHike");
            if (hike != null && hike.getProperties() != null) {
                hike.getProperties().put("review", orNull(new Schema<>().$ref("#/components/schemas/Review")));
            }
        };
    }

    private static Schema<?> orNull(Schema<?> inner) {
        return new Schema<>().addOneOfItem(inner).addOneOfItem(new Schema<>().types(Set.of("null")));
    }
}
