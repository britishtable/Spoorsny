package za.kaapspoor.server.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.ProblemDetail;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.multipart.MultipartException;
import za.kaapspoor.server.TestData;
import za.kaapspoor.server.TestcontainersConfig;
import za.kaapspoor.server.account.AppUser;
import za.kaapspoor.server.account.AppUserRepository;
import za.kaapspoor.server.auth.Identity;
import za.kaapspoor.server.auth.IdentityRepository;
import za.kaapspoor.server.auth.OidcProvider;

/** Feeds real Postgres constraint violations to the handler: only the email index is a 409. */
@SpringBootTest
@Import(TestcontainersConfig.class)
@ActiveProfiles("test")
class ProblemHandlersTest {

    @Autowired ProblemHandlers handlers;
    @Autowired AppUserRepository users;
    @Autowired IdentityRepository identities;
    @Autowired JdbcTemplate jdbc;

    @BeforeEach
    void clean() {
        TestData.wipe(jdbc);
    }

    @Test
    void duplicateEmailIs409() {
        users.saveAndFlush(new AppUser("sam@example.com", false, null, "Sam", Instant.now()));
        DataIntegrityViolationException e = catchThrowableOfType(DataIntegrityViolationException.class,
                () -> users.saveAndFlush(new AppUser("sam@example.com", false, null, "Other", Instant.now())));
        ProblemDetail problem = handlers.dataIntegrity(e);
        assertThat(problem.getStatus()).isEqualTo(409);
        assertThat(problem.getDetail()).isEqualTo("An account with this email already exists");
    }

    @Test
    void anUploadThatBrokeOffIs400AndOneTheServerCouldNotTakeIs500() {
        for (Exception theirs : new Exception[] {new java.io.EOFException(), new java.net.SocketTimeoutException(),
            new org.apache.tomcat.util.http.fileupload.FileUploadException("no boundary")}) {
            assertThat(handlers.brokenForm(new MultipartException("x", theirs)).getStatus()).isEqualTo(400);
        }
        ProblemDetail ours = handlers.brokenForm(new MultipartException("x", new java.io.IOException("The folder /tmp/x is not valid")));
        assertThat(ours.getStatus()).isEqualTo(500);
        assertThat(ours.getDetail()).doesNotContain("/tmp");
        assertThat(handlers.brokenForm(new MultipartException("x", new org.apache.tomcat.util.http.fileupload.impl.IOFileUploadException(
                "failed", new java.io.IOException("No space left on device")))).getStatus()).isEqualTo(500);
    }

    @Test
    void otherViolationIsNotReportedAsDuplicateEmail() {
        DataIntegrityViolationException e = catchThrowableOfType(DataIntegrityViolationException.class,
                () -> identities.saveAndFlush(new Identity(OidcProvider.GOOGLE, "g-1", UUID.randomUUID())));
        ProblemDetail problem = handlers.dataIntegrity(e);
        assertThat(problem.getStatus()).isEqualTo(500);
        assertThat(problem.getDetail()).doesNotContain("email");
    }
}
