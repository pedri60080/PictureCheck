using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Misbruikbeperking: dagtellers en Turnstile.</summary>
public sealed class Guard(GameDb db, Caller caller, GameOptions options, TimeProvider time, IHttpClientFactory http)
{
    public async Task LimitAsync(string key, int max, string error)
    {
        string day = time.GetUtcNow().ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        int used = (await db.Database.SqlQuery<int>($"""
            INSERT INTO limits (key, day, n) VALUES ({key}, {day}, 1)
            ON CONFLICT (key) DO UPDATE SET n = CASE WHEN day = excluded.day THEN n + 1 ELSE 1 END, day = excluded.day
            RETURNING n AS Value
            """).ToListAsync())[0];
        if (used > max)
        {
            throw new GameException(429, error);
        }
    }

    /// <summary>IP-adressen worden alleen gehasht bewaard. Bij IPv6 telt het /64-blok, anders is elk adres nieuw.</summary>
    public async Task<string> IpKeyAsync()
    {
        string ip = caller.IpAddress;
        if (IPAddress.TryParse(ip, out IPAddress? address) && address.AddressFamily == System.Net.Sockets.AddressFamily.InterNetworkV6)
        {
            ip = address.IsIPv4MappedToIPv6 ? address.MapToIPv4().ToString() : Convert.ToHexStringLower(address.GetAddressBytes().AsSpan(0, 8));
        }

        string salt = await db.MetaAsync("salt", Input.NewId);
        return Input.Hash(salt + ip)[..32];
    }

    public async Task CheckBotAsync(string? token)
    {
        if (!options.TurnstileEnabled)
        {
            return;
        }

        using FormUrlEncodedContent form = new(new Dictionary<string, string>
        {
            ["secret"] = options.TurnstileSecret!, ["response"] = token ?? "", ["remoteip"] = caller.IpAddress,
        });
        using HttpResponseMessage response = await http.CreateClient().PostAsync("https://challenges.cloudflare.com/turnstile/v0/siteverify", form);
        JsonElement result = await response.Content.ReadFromJsonAsync<JsonElement>();
        if (!result.GetProperty("success").GetBoolean())
        {
            throw new GameException(403, "bot");
        }
    }
}
