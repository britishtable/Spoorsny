package za.kaapspoor.server.hike;

import io.swagger.v3.oas.models.OpenAPI;
import io.swagger.v3.oas.models.media.Schema;
import java.util.Set;
import org.springdoc.core.customizers.OpenApiCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * OpenAPI 3.1 cannot say "a $ref or null" through annotations (a sibling type next to a $ref is
 * ignored by the client generator), so the nullable plan, review, line and part are spelled out as oneOf
 * [Ref, null]; and so are a line's nullable arrays, as oneOf [array, null].
 */
@Configuration(proxyBeanMethods = false)
class HikeOpenApi {

    @Bean
    OpenApiCustomizer nullablePlan() {
        return openApi -> {
            for (String name : new String[] {"Hike", "HikeWrite", "RouteNote", "RouteNoteWrite"}) {
                Schema<?> schema = openApi.getComponents().getSchemas().get(name);
                if (schema == null || schema.getProperties() == null) {
                    continue;
                }
                schema.getProperties().put("plan", nullableRef("HikePlan"));
                // Route notes have a plan but no review.
                if (name.startsWith("Hike")) {
                    schema.getProperties().put("review", nullableRef("Review"));
                }
            }
            nullable(openApi, "Hike", "line", "HikeLine");
            nullable(openApi, "HikeWrite", "line", "HikeLineWrite");
            nullable(openApi, "Hike", "part", "LinePart");
            nullable(openApi, "HikeLine", "part", "LinePart");
            nullable(openApi, "HikeLineWrite", "part", "LinePart");
            for (String name : new String[] {"HikeLine", "HikeLineWrite"}) {
                for (String property : new String[] {"bbox", "line"}) {
                    Schema<?> line = openApi.getComponents().getSchemas().get(name);
                    line.getProperties().put(property, new Schema<>()
                            .addOneOfItem((Schema<?>) line.getProperties().get(property))
                            .addOneOfItem(new Schema<>().types(Set.of("null"))));
                }
            }
        };
    }

    /** The description stays, beside the choice of the two. */
    private static void nullable(OpenAPI openApi, String name, String property, String component) {
        Schema<?> schema = openApi.getComponents().getSchemas().get(name);
        String description = ((Schema<?>) schema.getProperties().get(property)).getDescription();
        schema.getProperties().put(property, nullableRef(component).description(description));
    }

    private static Schema<?> nullableRef(String component) {
        return new Schema<>()
                .addOneOfItem(new Schema<>().$ref("#/components/schemas/" + component))
                .addOneOfItem(new Schema<>().types(Set.of("null")));
    }
}
