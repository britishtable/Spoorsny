package za.kaapspoor.server.media;

import java.net.URI;
import java.time.Duration;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.checksums.RequestChecksumCalculation;
import software.amazon.awssdk.core.checksums.ResponseChecksumValidation;
import software.amazon.awssdk.http.urlconnection.UrlConnectionHttpClient;
import software.amazon.awssdk.http.SdkHttpMethod;
import software.amazon.awssdk.http.SdkHttpRequest;
import software.amazon.awssdk.http.auth.aws.signer.AwsV4FamilyHttpSigner;
import software.amazon.awssdk.http.auth.aws.signer.AwsV4HttpSigner;
import software.amazon.awssdk.http.auth.spi.signer.HttpSigner;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3Configuration;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadObjectRequest;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Request;
import software.amazon.awssdk.services.s3.model.ListObjectsV2Response;
import software.amazon.awssdk.services.s3.model.NoSuchKeyException;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;
import software.amazon.awssdk.services.s3.model.S3Exception;
import software.amazon.awssdk.services.s3.presigner.S3Presigner;
import software.amazon.awssdk.services.s3.presigner.model.GetObjectPresignRequest;
import software.amazon.awssdk.services.s3.presigner.model.PutObjectPresignRequest;

/**
 * Cloudflare R2 through the S3 API: region {@code auto}, path-style. When the endpoint or keys are
 * unset the bean still starts and every call fails with "media storage is not configured".
 */
public class R2MediaStore implements MediaStore, AutoCloseable {

    private static final Region REGION = Region.of("auto");

    private static final Duration STABLE_TTL = Duration.ofHours(2);

    private final MediaProperties properties;
    private final S3Presigner presigner;
    private final S3Client client;
    private final AwsBasicCredentials credentials;

    public R2MediaStore(MediaProperties properties) {
        this.properties = properties;
        if (properties.configured()) {
            this.credentials = AwsBasicCredentials.create(properties.accessKeyId(), properties.secretAccessKey());
            var credentials = StaticCredentialsProvider.create(this.credentials);
            var pathStyle = S3Configuration.builder().pathStyleAccessEnabled(true).build();
            URI endpoint = URI.create(properties.endpoint());
            this.presigner = S3Presigner.builder()
                    .region(REGION)
                    .endpointOverride(endpoint)
                    .credentialsProvider(credentials)
                    .serviceConfiguration(pathStyle)
                    .build();
            this.client = S3Client.builder()
                    .region(REGION)
                    .endpointOverride(endpoint)
                    .credentialsProvider(credentials)
                    .serviceConfiguration(pathStyle)
                    .requestChecksumCalculation(RequestChecksumCalculation.WHEN_REQUIRED)
                    .responseChecksumValidation(ResponseChecksumValidation.WHEN_REQUIRED)
                    .httpClientBuilder(UrlConnectionHttpClient.builder())
                    .build();
        } else {
            this.presigner = null;
            this.client = null;
            this.credentials = null;
        }
    }

    @Override
    public void close() {
        if (presigner != null) presigner.close();
        if (client != null) client.close();
    }

    private void requireConfigured() {
        if (client == null) throw new IllegalStateException("media storage is not configured");
    }

    @Override
    public Signed signPut(String key, String contentType, long contentLength, Duration ttl) {
        requireConfigured();
        var put = PutObjectRequest.builder().bucket(properties.bucket()).key(key).contentType(contentType)
                .contentLength(contentLength).build();
        var signed = presigner.presignPutObject(
                PutObjectPresignRequest.builder().signatureDuration(ttl).putObjectRequest(put).build());
        return new Signed(signed.url().toString(), Map.of("Content-Type", contentType), signed.expiration());
    }

    @Override
    public Signed signGet(String key, Duration ttl) {
        requireConfigured();
        var get = GetObjectRequest.builder()
                .bucket(properties.bucket()).key(key).build();
        var signed = presigner.presignGetObject(
                GetObjectPresignRequest.builder().signatureDuration(ttl).getObjectRequest(get).build());
        return new Signed(signed.url().toString(), Map.of(), signed.expiration());
    }

    @Override
    public Signed signGetStable(String key, Instant now) {
        requireConfigured();
        Instant top = now.truncatedTo(ChronoUnit.HOURS);
        return new Signed(signGetAt(key, top, STABLE_TTL), Map.of(), top.plus(STABLE_TTL));
    }

    /** What {@link #signGet} makes, signed as of a given moment: S3Presigner only signs as of now. */
    String signGetAt(String key, Instant at, Duration ttl) {
        var request = SdkHttpRequest.builder()
                .method(SdkHttpMethod.GET)
                .uri(URI.create(properties.endpoint()))
                .encodedPath("/" + properties.bucket() + "/" + key)
                .build();
        return AwsV4HttpSigner.create().sign(r -> r.identity(credentials).request(request)
                .putProperty(AwsV4FamilyHttpSigner.SERVICE_SIGNING_NAME, "s3")
                .putProperty(AwsV4HttpSigner.REGION_NAME, REGION.id())
                .putProperty(AwsV4FamilyHttpSigner.AUTH_LOCATION, AwsV4FamilyHttpSigner.AuthLocation.QUERY_STRING)
                .putProperty(AwsV4FamilyHttpSigner.EXPIRATION_DURATION, ttl)
                .putProperty(AwsV4FamilyHttpSigner.PAYLOAD_SIGNING_ENABLED, false)
                .putProperty(AwsV4FamilyHttpSigner.DOUBLE_URL_ENCODE, false)
                .putProperty(AwsV4FamilyHttpSigner.NORMALIZE_PATH, false)
                .putProperty(HttpSigner.SIGNING_CLOCK, Clock.fixed(at, ZoneOffset.UTC)))
                .request().getUri().toString();
    }

    @Override
    public Optional<StoredObject> head(String key) {
        requireConfigured();
        try {
            var head = client.headObject(HeadObjectRequest.builder().bucket(properties.bucket()).key(key).build());
            return Optional.of(new StoredObject(key, head.contentLength(), head.lastModified()));
        } catch (NoSuchKeyException e) {
            return Optional.empty();
        } catch (S3Exception e) {
            if (e.statusCode() == 404) return Optional.empty();
            throw e;
        }
    }

    @Override
    public byte[] firstBytes(String key, int n) {
        requireConfigured();
        try {
            return client.getObjectAsBytes(GetObjectRequest.builder()
                    .bucket(properties.bucket()).key(key).range("bytes=0-" + (n - 1)).build()).asByteArray();
        } catch (NoSuchKeyException e) {
            return new byte[0];
        } catch (S3Exception e) {
            // 404: absent. 416: an empty object has no first byte to give.
            if (e.statusCode() == 404 || e.statusCode() == 416) return new byte[0];
            throw e;
        }
    }

    @Override
    public Optional<StoredFile> open(String key) {
        requireConfigured();
        try {
            var body = client.getObject(GetObjectRequest.builder().bucket(properties.bucket()).key(key).build());
            return Optional.of(new StoredFile(body, body.response().contentLength()));
        } catch (NoSuchKeyException e) {
            return Optional.empty();
        } catch (S3Exception e) {
            if (e.statusCode() == 404) return Optional.empty();
            throw e;
        }
    }

    @Override
    public void delete(String key) {
        requireConfigured();
        client.deleteObject(DeleteObjectRequest.builder().bucket(properties.bucket()).key(key).build());
    }

    @Override
    public List<StoredObject> list(String prefix) {
        requireConfigured();
        List<StoredObject> found = new ArrayList<>();
        String token = null;
        do {
            ListObjectsV2Response page = client.listObjectsV2(ListObjectsV2Request.builder()
                    .bucket(properties.bucket()).prefix(prefix).continuationToken(token).build());
            page.contents().forEach(o -> found.add(new StoredObject(o.key(), o.size(), o.lastModified())));
            token = Boolean.TRUE.equals(page.isTruncated()) ? page.nextContinuationToken() : null;
        } while (token != null);
        return found;
    }
}
