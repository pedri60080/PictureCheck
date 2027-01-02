using System.Text.Json;
using System.Text.RegularExpressions;
using PictureCheck.Application;
using PictureCheck.Domain;

namespace PictureCheck.Api;

public static partial class ApiRequest
{
    private const int MaxJson = 5000;

    public static void Identify(HttpContext context, Caller caller)
    {
        IHeaderDictionary headers = context.Request.Headers;
        Match token = BearerToken().Match(headers.Authorization.ToString());
        caller.DeviceHash = token.Success ? Input.Hash(token.Groups[1].Value) : null;
        caller.Language = Texts.ValidLanguage(headers["x-lang"]);
        caller.Zone = PlayClock.ValidZone(headers["x-zone"]);
        string version = headers["x-app-version"].ToString();
        caller.AppVersion = AppVersion().IsMatch(version) ? version : null;
        // Achter Cloudflare staat het adres van de speler in een header. Zonder Cloudflare ervoor telt de verbinding.
        string forwarded = headers["cf-connecting-ip"].ToString();
        caller.AtHome = forwarded.Length == 0;
        caller.IpAddress = forwarded.Length > 0 ? forwarded : context.Connection.RemoteIpAddress?.ToString() ?? "";
    }

    /// <summary>Leest JSON, ook als de browser er geen JSON-type bij zet.</summary>
    public static async Task<T> JsonAsync<T>(this HttpRequest request) where T : class
    {
        byte[] body = await request.BytesAsync(MaxJson, "tooBig");
        try
        {
            return JsonSerializer.Deserialize<T>(body, JsonSerializerOptions.Web) ?? throw new GameException(400, "badRequest");
        }
        catch (JsonException)
        {
            throw new GameException(400, "badRequest");
        }
    }

    public static async Task<byte[]> BytesAsync(this HttpRequest request, int max, string tooBig)
    {
        if (request.ContentLength > max)
        {
            throw new GameException(413, tooBig);
        }

        using MemoryStream body = new();
        byte[] buffer = new byte[16 * 1024];
        int read;
        while ((read = await request.Body.ReadAsync(buffer)) > 0)
        {
            body.Write(buffer, 0, read);
            if (body.Length > max)
            {
                throw new GameException(413, tooBig);
            }
        }

        return body.ToArray();
    }

    [GeneratedRegex(@"^Bearer ([0-9a-f-]{36})\z")]
    private static partial Regex BearerToken();

    [GeneratedRegex(@"^[A-Za-z0-9._\-]{1,30}\z")]
    private static partial Regex AppVersion();
}
