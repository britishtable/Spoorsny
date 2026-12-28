package za.kaapspoor.server.web;

import com.fasterxml.jackson.core.StreamReadConstraints;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ReadListener;
import jakarta.servlet.ServletException;
import jakarta.servlet.ServletInputStream;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletRequestWrapper;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.URI;
import org.springframework.boot.autoconfigure.jackson.Jackson2ObjectMapperBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Caps request bodies before anything reads them: 16 KB on {@code /api/v1/auth/**} (emails, passwords, tokens)
 * and 1 MB elsewhere (the largest real body, a track with its 2,000-point line, is under 100 KB), with a little over it for a
 * hike's map picture, which may be 1 MB itself and comes in a form. A declared
 * length over the cap is a 413 at once; a body sent without one is cut off at the cap, which fails its parse.
 * Jackson is bounded the same way, so no single string or document can grow past 1 MB in memory.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class RequestSizeLimit extends OncePerRequestFilter {

    static final long AUTH_MAX_BYTES = 16 * 1024;
    static final long MAX_BYTES = 1_000_000;
    static final long MAP_PICTURE_MAX_BYTES = MAX_BYTES + 16 * 1024;

    private final ObjectMapper json;

    public RequestSizeLimit(ObjectMapper json) {
        this.json = json;
    }

    @Configuration(proxyBeanMethods = false)
    static class JacksonLimits {
        @Bean
        Jackson2ObjectMapperBuilderCustomizer boundedParsing() {
            StreamReadConstraints limits = StreamReadConstraints.builder()
                    .maxStringLength((int) MAX_BYTES).maxDocumentLength(MAX_BYTES).build();
            return builder -> builder.postConfigurer(mapper -> mapper.getFactory().setStreamReadConstraints(limits));
        }
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        long max = path.startsWith("/api/v1/auth/") ? AUTH_MAX_BYTES
                : path.startsWith("/api/v1/hikes/") && path.endsWith("/map-picture") ? MAP_PICTURE_MAX_BYTES : MAX_BYTES;
        long declared = request.getContentLengthLong();
        if (declared > max) {
            ProblemDetail problem = ProblemDetail.forStatusAndDetail(HttpStatus.PAYLOAD_TOO_LARGE, "The request is too large.");
            problem.setInstance(URI.create(request.getRequestURI()));
            response.setStatus(HttpStatus.PAYLOAD_TOO_LARGE.value());
            response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
            json.writeValue(response.getOutputStream(), problem);
            return;
        }
        chain.doFilter(declared >= 0 ? request : new Capped(request, max), response);
    }

    /** A body without a declared length, cut off after {@code max} bytes. */
    private static final class Capped extends HttpServletRequestWrapper {
        private final long max;
        private ServletInputStream stream;

        Capped(HttpServletRequest request, long max) {
            super(request);
            this.max = max;
        }

        @Override
        public ServletInputStream getInputStream() throws IOException {
            if (stream == null) {
                ServletInputStream in = super.getInputStream();
                stream = new ServletInputStream() {
                    private long read;

                    @Override
                    public int read() throws IOException {
                        int b = in.read();
                        if (b >= 0 && ++read > max) throw new IOException("Request body is too large");
                        return b;
                    }

                    @Override
                    public int read(byte[] buf, int off, int len) throws IOException {
                        int n = in.read(buf, off, len);
                        if (n > 0 && (read += n) > max) throw new IOException("Request body is too large");
                        return n;
                    }

                    @Override public boolean isFinished() { return in.isFinished(); }
                    @Override public boolean isReady() { return in.isReady(); }
                    @Override public void setReadListener(ReadListener l) { in.setReadListener(l); }
                };
            }
            return stream;
        }
    }
}
