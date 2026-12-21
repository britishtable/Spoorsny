package za.kaapspoor.server.media;

import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

@Configuration
@EnableConfigurationProperties(MediaProperties.class)
public class MediaConfig {

    @Bean
    MediaStore mediaStore(MediaProperties properties) {
        return new R2MediaStore(properties);
    }
}
