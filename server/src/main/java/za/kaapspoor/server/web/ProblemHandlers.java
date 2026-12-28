package za.kaapspoor.server.web;

import java.io.EOFException;
import java.net.SocketTimeoutException;
import java.time.Duration;
import org.apache.catalina.connector.ClientAbortException;
import org.apache.tomcat.util.http.fileupload.FileUploadException;
import org.apache.tomcat.util.http.fileupload.MultipartStream;
import org.apache.tomcat.util.http.fileupload.impl.IOFileUploadException;
import org.hibernate.exception.ConstraintViolationException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import za.kaapspoor.server.auth.InvalidTokenException;
import za.kaapspoor.server.auth.PasswordAuthService;
import za.kaapspoor.server.forecast.ForecastLimitedException;
import za.kaapspoor.server.forecast.MetUnavailableException;

/** Extends the base handler so Spring's own 400s (bad JSON, failed validation) are ProblemDetail too. */
@RestControllerAdvice
public class ProblemHandlers extends ResponseEntityExceptionHandler {

    /** The unique index on app_user(email), from V3. */
    static final String EMAIL_INDEX = "app_user_email_idx";

    /** The only detail a 500 ever carries; the cause stays in the log. */
    static final String INTERNAL_ERROR = "Internal server error";

    private static final Logger log = LoggerFactory.getLogger(ProblemHandlers.class);

    @ExceptionHandler(BadRequestException.class)
    ProblemDetail badRequest(BadRequestException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, e.getMessage());
    }

    /**
     * A form that broke off or cannot be read is a 400: the signal went, or it was never one. (One too large is a 413,
     * above.) Anything else that stops a form being read, such as a missing or full temporary folder, is the server's
     * own fault: logged, and a 500.
     */
    @ExceptionHandler(MultipartException.class)
    ProblemDetail brokenForm(MultipartException e) {
        if (!sentBroken(e)) {
            log.error("An upload could not be read", e);
            return ProblemDetail.forStatusAndDetail(HttpStatus.INTERNAL_SERVER_ERROR, INTERNAL_ERROR);
        }
        return ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "The upload did not arrive whole. Try again.");
    }

    @ExceptionHandler(InvalidTokenException.class)
    ProblemDetail invalidToken(InvalidTokenException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, "Invalid or expired token");
    }

    @ExceptionHandler(PasswordAuthService.BadCredentialsException.class)
    ProblemDetail badCredentials(PasswordAuthService.BadCredentialsException e) {
        return ProblemDetail.forStatusAndDetail(HttpStatus.UNAUTHORIZED, e.getMessage());
    }

    @ExceptionHandler(MetUnavailableException.class)
    ResponseEntity<ProblemDetail> forecastUnavailable(MetUnavailableException e) {
        return retryLater(HttpStatus.SERVICE_UNAVAILABLE, "The forecast is not available right now", e.retryAfter());
    }

    @ExceptionHandler(ForecastLimitedException.class)
    ResponseEntity<ProblemDetail> forecastLimited(ForecastLimitedException e) {
        return retryLater(
                HttpStatus.TOO_MANY_REQUESTS, "Too many forecasts asked for. Try again in a minute.", e.retryAfter());
    }

    /** Retry-After is in whole seconds, rounded up and never zero. */
    private static ResponseEntity<ProblemDetail> retryLater(HttpStatus status, String detail, Duration wait) {
        long seconds = Math.max(1, wait.plusNanos(999_999_999).toSeconds());
        return ResponseEntity.status(status)
                .header(HttpHeaders.RETRY_AFTER, Long.toString(seconds))
                .body(ProblemDetail.forStatusAndDetail(status, detail));
    }

    /** Only the email unique index is the caller's conflict; any other violation is a server bug. */
    @ExceptionHandler(DataIntegrityViolationException.class)
    ProblemDetail dataIntegrity(DataIntegrityViolationException e) {
        if (violates(e, EMAIL_INDEX)) {
            return ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, "An account with this email already exists");
        }
        log.error("Unexpected data integrity violation", e);
        return ProblemDetail.forStatusAndDetail(HttpStatus.INTERNAL_SERVER_ERROR, INTERNAL_ERROR);
    }

    /**
     * Anything unhandled is a server bug: log it, and answer with a generic 500 rather than the
     * exception's message, which may carry internals. Security's own exceptions are rethrown so its
     * filters still turn them into 401 and 403.
     */
    @ExceptionHandler(Exception.class)
    ProblemDetail unexpected(Exception e) throws Exception {
        if (e instanceof AuthenticationException || e instanceof AccessDeniedException) {
            throw e;
        }
        log.error("Unhandled exception", e);
        return ProblemDetail.forStatusAndDetail(HttpStatus.INTERNAL_SERVER_ERROR, INTERNAL_ERROR);
    }

    private static boolean sentBroken(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            // Tomcat wraps every IOException met on the way in an IOFileUploadException: its cause says whose fault it was.
            if (t instanceof FileUploadException && !(t instanceof IOFileUploadException)
                    || t instanceof MultipartStream.MalformedStreamException || t instanceof EOFException
                    || t instanceof ClientAbortException || t instanceof SocketTimeoutException) {
                return true;
            }
        }
        return false;
    }

    private static boolean violates(Throwable e, String constraint) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            if (t instanceof ConstraintViolationException c && constraint.equals(c.getConstraintName())) {
                return true;
            }
        }
        return false;
    }
}
