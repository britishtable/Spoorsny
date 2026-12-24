package za.kaapspoor.server.media;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.HexFormat;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/** Signs what stands in a link to this server's own files, with a key of its own for each purpose. */
public final class LinkSigner {

    private static final String HMAC = "HmacSHA256";

    private final SecretKeySpec key;

    /** The key is made from the server's secret, so a link's signature is never also a token's or another kind of link's. */
    public LinkSigner(String base64Secret, String purpose) {
        this.key = new SecretKeySpec(
                hmac(new SecretKeySpec(Base64.getDecoder().decode(base64Secret), HMAC), purpose), HMAC);
    }

    public String sign(String text) {
        return HexFormat.of().formatHex(hmac(key, text));
    }

    /** Whether {@code signature} is the text's, without its timing saying how nearly. */
    public boolean matches(String text, String signature) {
        return MessageDigest.isEqual(sign(text).getBytes(StandardCharsets.UTF_8),
                signature.getBytes(StandardCharsets.UTF_8));
    }

    private static byte[] hmac(SecretKeySpec key, String text) {
        try {
            Mac mac = Mac.getInstance(HMAC);
            mac.init(key);
            return mac.doFinal(text.getBytes(StandardCharsets.UTF_8));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("HmacSHA256 unavailable", e);
        }
    }
}
