using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using PictureCheck.Application.Abstractions;

namespace PictureCheck.Infrastructure;

/// <summary>Web Push: versleuteling volgens RFC 8291 en afzender (VAPID) volgens RFC 8292.</summary>
public sealed partial class WebPush(IHttpClientFactory http, TimeProvider time) : IPushSender
{
    public const string HttpClientName = "push";

    public VapidKeys CreateKeys()
    {
        using ECDsa pair = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        ECParameters key = pair.ExportParameters(true);
        return new VapidKeys(Encode(Point(key)), new JsonObject
        {
            ["kty"] = "EC", ["crv"] = "P-256", ["x"] = Encode(key.Q.X), ["y"] = Encode(key.Q.Y), ["d"] = Encode(key.D),
        });
    }

    public bool IsValid(JsonObject subscription)
    {
        try
        {
            string endpoint = (string)subscription["endpoint"]!;
            return endpoint.Length < 1000 && Uri.TryCreate(endpoint, UriKind.Absolute, out Uri? url) && url.Scheme == Uri.UriSchemeHttps && url.IsDefaultPort
                && PushHost().IsMatch(url.Host) && Key(subscription, "p256dh").Length == 65 && Key(subscription, "auth").Length == 16;
        }
        catch (Exception e) when (e is FormatException or InvalidOperationException or ArgumentNullException or NullReferenceException)
        {
            return false;
        }
    }

    public async Task<int> SendAsync(JsonObject subscription, string payload, VapidKeys keys, string contact)
    {
        string endpoint = (string)subscription["endpoint"]!;
        using HttpRequestMessage request = new(HttpMethod.Post, endpoint);
        request.Headers.TryAddWithoutValidation("authorization", $"vapid t={Token(new Uri(endpoint), keys, contact)}, k={keys.PublicKey}");
        request.Headers.TryAddWithoutValidation("ttl", "86400");
        using ECDiffieHellman local = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        request.Content = new ByteArrayContent(Encrypt(Key(subscription, "p256dh"), Key(subscription, "auth"),
            Encoding.UTF8.GetBytes(payload), local, RandomNumberGenerator.GetBytes(16)));
        request.Content.Headers.ContentType = new("application/octet-stream");
        request.Content.Headers.ContentEncoding.Add("aes128gcm");
        using HttpResponseMessage response = await http.CreateClient(HttpClientName).SendAsync(request);
        return (int)response.StatusCode;
    }

    public static byte[] Encrypt(byte[] receiverPublic, byte[] auth, byte[] text, ECDiffieHellman local, byte[] salt)
    {
        byte[] localPublic = Point(local.ExportParameters(false));
        using ECDiffieHellman receiver = ECDiffieHellman.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256, Q = new ECPoint { X = receiverPublic[1..33], Y = receiverPublic[33..65] },
        });
        byte[] secret = local.DeriveRawSecretAgreement(receiver.PublicKey);
        byte[] input = HKDF.DeriveKey(HashAlgorithmName.SHA256, secret, 32, auth, [.. "WebPush: info\0"u8, .. receiverPublic, .. localPublic]);
        byte[] key = HKDF.DeriveKey(HashAlgorithmName.SHA256, input, 16, salt, "Content-Encoding: aes128gcm\0"u8.ToArray());
        byte[] nonce = HKDF.DeriveKey(HashAlgorithmName.SHA256, input, 12, salt, "Content-Encoding: nonce\0"u8.ToArray());

        byte[] plain = [.. text, 2]; // 2: het laatste blok
        byte[] cipher = new byte[plain.Length], tag = new byte[16];
        using AesGcm aes = new(key, tag.Length);
        aes.Encrypt(nonce, plain, cipher, tag);
        return [.. salt, 0, 0, 16, 0, (byte)localPublic.Length, .. localPublic, .. cipher, .. tag];
    }

    private string Token(Uri endpoint, VapidKeys keys, string contact)
    {
        string header = Encode("""{"typ":"JWT","alg":"ES256"}"""u8);
        string claims = Encode(JsonSerializer.SerializeToUtf8Bytes(new
        {
            aud = endpoint.GetLeftPart(UriPartial.Authority), exp = time.GetUtcNow().ToUnixTimeSeconds() + (12 * 3600), sub = contact,
        }));
        using ECDsa key = ECDsa.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256, D = Part("d"), Q = new ECPoint { X = Part("x"), Y = Part("y") },
        });
        return $"{header}.{claims}.{Encode(key.SignData(Encoding.ASCII.GetBytes($"{header}.{claims}"), HashAlgorithmName.SHA256))}";

        byte[] Part(string name) => Base64Url.DecodeFromChars((string)keys.PrivateJwk[name]!);
    }

    private static byte[] Key(JsonObject subscription, string name) => Base64Url.DecodeFromChars((string)subscription["keys"]![name]!);

    private static byte[] Point(ECParameters key) => [4, .. key.Q.X!, .. key.Q.Y!];

    private static string Encode(ReadOnlySpan<byte> bytes) => Base64Url.EncodeToString(bytes);

    [GeneratedRegex(@"^fcm\.googleapis\.com\z|^updates\.push\.services\.mozilla\.com\z|\.push\.apple\.com\z|\.notify\.windows\.com\z")]
    private static partial Regex PushHost();
}
