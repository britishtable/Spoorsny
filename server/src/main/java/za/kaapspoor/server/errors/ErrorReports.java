package za.kaapspoor.server.errors;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.LoggerContext;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.classic.spi.ThrowableProxy;
import ch.qos.logback.core.AppenderBase;
import io.sentry.Sentry;
import io.sentry.SentryEvent;
import io.sentry.SentryLevel;
import io.sentry.SentryOptions;
import io.sentry.protocol.Message;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import java.net.URI;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Set;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Sends the server's own faults to Sentry: whatever is logged as an error, which is every unhandled exception
 * (a 500) and every scheduled job that failed. Off unless {@code kaapspoor.sentry.dsn} is set, and off with a
 * DSN outside Sentry's EU region, because the privacy page says reports are stored in the European Union.
 *
 * <p>Nothing about a request is ever collected: no URL, header, cookie, body, address or user. What is left
 * goes through {@link Scrub}.
 */
@Component
public class ErrorReports {

    private static final org.slf4j.Logger log = LoggerFactory.getLogger(ErrorReports.class);

    private static final String EU_HOST = ".ingest.de.sentry.io";
    /**
     * Hibernate logs every refused write as an error before throwing it, an ordinary duplicate email included,
     * and quotes the row. When the exception is a fault it is reported where it is caught.
     */
    private static final Set<String> NOT_FAULTS = Set.of("org.hibernate.engine.jdbc.spi.SqlExceptionHelper");
    /** A database outage fails every request: enough reports to know, without spending the month's allowance. */
    static final int MAX_AN_HOUR = 20;

    private final String dsn;
    private final Clock clock;
    private Appender appender;

    @Autowired
    ErrorReports(@Value("${kaapspoor.sentry.dsn:}") String dsn, Clock clock) {
        this.dsn = dsn.trim();
        this.clock = clock;
    }

    @PostConstruct
    void start() {
        if (dsn.isEmpty()) {
            return;
        }
        if (!inTheEu(dsn)) {
            log.warn("Error reports are off: kaapspoor.sentry.dsn is not the DSN of a project in Sentry's EU region");
            return;
        }
        start(options -> configure(options, dsn));
    }

    void start(Sentry.OptionsConfiguration<SentryOptions> options) {
        // One scope for the whole server: nothing is ever put in it, so requests need none of their own.
        Sentry.init(options, true);
        LoggerContext context = (LoggerContext) LoggerFactory.getILoggerFactory();
        appender = new Appender(clock);
        appender.setContext(context);
        appender.start();
        context.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME).addAppender(appender);
    }

    @PreDestroy
    void stop() {
        if (appender == null) {
            return;
        }
        ((LoggerContext) LoggerFactory.getILoggerFactory())
                .getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME).detachAppender(appender);
        appender.stop();
        appender = null;
        Sentry.close();
    }

    static boolean inTheEu(String dsn) {
        try {
            String host = URI.create(dsn).getHost();
            return host != null && host.endsWith(EU_HOST);
        } catch (IllegalArgumentException malformed) {
            return false;
        }
    }

    static void configure(SentryOptions o, String dsn) {
        o.setDsn(dsn);
        o.setEnvironment("production");
        // Only what is set here counts: no SENTRY_* variable or sentry.properties changes it.
        o.setEnableExternalConfiguration(false);
        o.setSendDefaultPii(false);
        o.setAttachServerName(false);
        // Errors only: no tracing, no sessions, no trail of what came before.
        o.setTracesSampleRate(null);
        o.setEnableAutoSessionTracking(false);
        o.setMaxBreadcrumbs(0);
        o.setBeforeBreadcrumb((breadcrumb, hint) -> null);
        o.addInAppInclude("za.kaapspoor");
        o.setBeforeSend((event, hint) -> Scrub.event(event));
    }

    /** Hands every error-level log line to Sentry. */
    static final class Appender extends AppenderBase<ILoggingEvent> {
        private final Clock clock;
        private final Deque<Instant> sent = new ArrayDeque<>();

        Appender(Clock clock) {
            this.clock = clock;
        }

        @Override
        protected void append(ILoggingEvent line) {
            String logger = line.getLoggerName();
            if (!line.getLevel().isGreaterOrEqual(Level.ERROR) || NOT_FAULTS.contains(logger)
                    || logger.startsWith("io.sentry") || !underTheLimit()) {
                return;
            }
            SentryEvent event = line.getThrowableProxy() instanceof ThrowableProxy t
                    ? new SentryEvent(t.getThrowable()) : new SentryEvent();
            Message message = new Message();
            message.setFormatted(line.getFormattedMessage());
            event.setMessage(message);
            event.setLogger(logger);
            event.setLevel(SentryLevel.ERROR);
            Sentry.captureEvent(event);
        }

        /** Appends are already one at a time (AppenderBase). */
        private boolean underTheLimit() {
            Instant now = clock.instant();
            Instant cutoff = now.minus(Duration.ofHours(1));
            while (!sent.isEmpty() && !sent.peekFirst().isAfter(cutoff)) {
                sent.pollFirst();
            }
            if (sent.size() >= MAX_AN_HOUR) {
                return false;
            }
            sent.addLast(now);
            return true;
        }
    }
}
