using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using PictureCheck.Application.Abstractions;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Pushberichten. Elke ontvanger krijgt de tekst push.&lt;key&gt; in de eigen taal. Een nieuwe melding vervangt
/// de vorige met dezelfde tag. Tijdens de nachtrust wacht hij tot de ochtend.</summary>
public sealed class Notifier(BackgroundJobs jobs)
{
    public void Only(Group group, IEnumerable<string?> players, string key, Dictionary<string, object?> values, string? tag = null)
    {
        HashSet<string?> chosen = [.. players];
        Send(group, chosen.Contains, key, values, tag);
    }

    public void Only(Group group, string player, string key, Dictionary<string, object?> values, string? tag = null) =>
        Send(group, id => id == player, key, values, tag);

    public void Except(Group group, IEnumerable<string> players, string key, Dictionary<string, object?> values, string? tag = null)
    {
        HashSet<string> skipped = [.. players];
        Send(group, id => !skipped.Contains(id), key, values, tag);
    }

    private void Send(Group group, Func<string, bool> who, string key, Dictionary<string, object?> values, string? tag) =>
        jobs.Run(services => services.GetRequiredService<PushDelivery>().SendAsync(group, who, key, values, tag ?? group.Id));
}

public sealed class PushDelivery(GameDb db, IPushSender sender, GameOptions options, TimeProvider time, ILogger<PushDelivery> log)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    private sealed record Delivery(string PlayerId, string Push, string GroupId, string GroupName, string Tag, string Key, Dictionary<string, object?> Values);

    public async Task<VapidKeys> KeysAsync() =>
        JsonSerializer.Deserialize<VapidKeys>(await db.MetaAsync("vapid", () => JsonSerializer.Serialize(sender.CreateKeys(), Json)), Json)!;

    public bool IsValid(JsonObject subscription) => sender.IsValid(subscription);

    public async Task SendAsync(Group group, Func<string, bool> who, string key, Dictionary<string, object?> values, string tag)
    {
        List<Player> targets = [.. (await db.ActivePlayers(group.Id).Where(p => p.Push != null).ToListAsync()).Where(p => who(p.Id))];
        if (targets.Count == 0)
        {
            return;
        }

        if (PlayClock.NightUntil(time.Now(), group.Zone) is not null)
        {
            string stored = JsonSerializer.Serialize(values, Json);
            foreach (Player player in targets)
            {
                await db.Database.ExecuteSqlAsync($"""
                    INSERT INTO outbox (player_id, tag, group_id, key, params) VALUES ({player.Id}, {tag}, {group.Id}, {key}, {stored})
                    ON CONFLICT (player_id, tag) DO UPDATE SET key = excluded.key, params = excluded.params
                    """);
            }

            return;
        }

        await DeliverAsync([.. targets.Select(p => new Delivery(p.Id, p.Push!, group.Id, group.Name, tag, key, values))]);
    }

    /// <summary>Stuurt na de nachtrust wat er is blijven liggen.</summary>
    public async Task SendWaitingAsync(long now)
    {
        foreach (Group group in await db.Groups.Where(g => db.Outbox.Any(o => o.GroupId == g.Id)).ToListAsync())
        {
            if (PlayClock.NightUntil(now, group.Zone) is not null)
            {
                continue;
            }

            var waiting = await db.Outbox.Where(o => o.GroupId == group.Id)
                .Join(db.Players, o => o.PlayerId, p => p.Id, (o, p) => new { o.Tag, o.Key, o.Params, p.Id, p.Push }).ToListAsync();
            await db.Outbox.Where(o => o.GroupId == group.Id).ExecuteDeleteAsync();
            await DeliverAsync([.. waiting.Where(m => m.Push is not null).Select(m => new Delivery(m.Id, m.Push!, group.Id, group.Name, m.Tag, m.Key,
                JsonSerializer.Deserialize<Dictionary<string, object?>>(m.Params)!))]);
        }
    }

    private async Task DeliverAsync(List<Delivery> deliveries)
    {
        if (deliveries.Count == 0)
        {
            return;
        }

        VapidKeys keys = await KeysAsync();
        int[] results = await Task.WhenAll(deliveries.Select(async delivery =>
        {
            try
            {
                JsonObject subscription = JsonNode.Parse(delivery.Push)!.AsObject();
                string body = Texts.Translate((string?)subscription["lang"], $"push.{delivery.Key}", delivery.Values);
                string payload = JsonSerializer.Serialize(new { title = delivery.GroupName, body, group = delivery.GroupId, tag = delivery.Tag }, Json);
                return await sender.SendAsync(subscription, payload, keys, options.PushContact);
            }
            catch (Exception e)
            {
                log.LogWarning("Melding niet verstuurd: {Reason}", e.Message);
                return 0;
            }
        }));
        // De browser heeft dit abonnement opgezegd.
        List<string> gone = [.. deliveries.Where((_, i) => results[i] is 404 or 410).Select(d => d.PlayerId)];
        if (gone.Count > 0)
        {
            await db.Players.Where(p => gone.Contains(p.Id)).ExecuteUpdateAsync(set => set.SetProperty(p => p.Push, (string?)null));
        }
    }
}
