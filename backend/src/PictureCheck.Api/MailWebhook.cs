using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using PictureCheck.Application;
using PictureCheck.Application.Abstractions;
using PictureCheck.Domain;

namespace PictureCheck.Api;

/// <summary>Resend meldt hier dat een mail niet is bezorgd. De handtekening is die van Svix.</summary>
public static class MailWebhook
{
    private const int MaxBytes = 64 * 1024;
    private static readonly TimeSpan Tolerance = TimeSpan.FromMinutes(5);

    public static async Task<IResult> HandleAsync(HttpRequest request, IWebhookKey webhook, Accounts accounts, TimeProvider time)
    {
        if (await webhook.ReadAsync() is not { } key)
        {
            throw new GameException(404, "notFound");
        }

        byte[] body = await request.BytesAsync(MaxBytes, "tooBig");
        if (!Signed(key, request.Headers, body, time.GetUtcNow()))
        {
            throw new GameException(401, "badRequest");
        }

        try
        {
            using JsonDocument json = JsonDocument.Parse(body);
            JsonElement root = json.RootElement;
            if (root.GetProperty("type").GetString() is "email.bounced" or "email.suppressed" or "email.failed")
            {
                foreach (JsonElement to in root.GetProperty("data").GetProperty("to").EnumerateArray())
                {
                    await accounts.MailRefusedAsync(to.GetString());
                }
            }
        }
        catch (Exception e) when (e is JsonException or KeyNotFoundException or InvalidOperationException)
        {
            throw new GameException(400, "badRequest");
        }

        return Results.Json(new { ok = true });
    }

    private static bool Signed(byte[] key, IHeaderDictionary headers, byte[] body, DateTimeOffset now)
    {
        string id = headers["svix-id"].ToString(), stamp = headers["svix-timestamp"].ToString();
        if (id.Length == 0 || !long.TryParse(stamp, NumberStyles.None, CultureInfo.InvariantCulture, out long seconds)
            || Math.Abs(now.ToUnixTimeSeconds() - seconds) > Tolerance.TotalSeconds)
        {
            return false;
        }

        byte[] content = [.. Encoding.UTF8.GetBytes($"{id}.{stamp}."), .. body];
        byte[] expected = Encoding.ASCII.GetBytes($"v1,{Convert.ToBase64String(HMACSHA256.HashData(key, content))}");
        return headers["svix-signature"].ToString().Split(' ')
            .Any(given => CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(given), expected));
    }
}
