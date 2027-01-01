using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using PictureCheck.Infrastructure;

namespace PictureCheck.Tests;

public class WebPushTests
{
    /// <summary>Het voorbeeld uit RFC 8291, bijlage A.</summary>
    [Fact]
    public void Encrypts_as_the_standard_says()
    {
        byte[] point = Decode("BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
        using ECDiffieHellman local = ECDiffieHellman.Create(new ECParameters
        {
            Curve = ECCurve.NamedCurves.nistP256,
            Q = new ECPoint { X = point[1..33], Y = point[33..] },
            D = Decode("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"),
        });
        byte[] message = WebPush.Encrypt(
            Decode("BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4"), Decode("BTBZMqHH6r4Tts7J_aSIgg"),
            Encoding.UTF8.GetBytes("When I grow up, I want to be a watermelon"), local, Decode("DGv6ra1nlYgDCS1FRnbzlw"));
        Assert.Equal("DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
            Base64Url.EncodeToString(message));
    }

    [Theory]
    [InlineData("https://fcm.googleapis.com/fcm/send/x", true)]
    [InlineData("https://web.push.apple.com/x", true)]
    [InlineData("https://evil.example/x", false)]
    [InlineData("http://fcm.googleapis.com/fcm/send/x", false)]
    [InlineData("https://fcm.googleapis.com.evil.example/x", false)]
    public void Only_sends_to_known_push_services(string endpoint, bool valid) =>
        Assert.Equal(valid, new WebPush(null!, TimeProvider.System).IsValid(Subscription(endpoint)));

    public static JsonObject Subscription(string endpoint)
    {
        using ECDiffieHellman key = ECDiffieHellman.Create(ECCurve.NamedCurves.nistP256);
        ECPoint q = key.ExportParameters(false).Q;
        return new JsonObject
        {
            ["endpoint"] = endpoint,
            ["keys"] = new JsonObject
            {
                ["p256dh"] = Base64Url.EncodeToString([4, .. q.X!, .. q.Y!]),
                ["auth"] = Base64Url.EncodeToString(new byte[16]),
            },
        };
    }

    private static byte[] Decode(string text) => Base64Url.DecodeFromChars(text);
}
