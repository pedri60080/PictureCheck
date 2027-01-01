using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>De weergavenaam: één per speler, in al zijn groepen. Is hij in een groep al bezet, dan krijg je daar een cijfer: "Bob 2".</summary>
public sealed class Names(GameDb db)
{
    public static string Valid(string? input) => Input.Clean(input, Rules.MaxName, "name");

    /// <summary>De naam, of null voor wie er nog geen koos. Van voor de algemene naam telt die in de nieuwste groep.</summary>
    public async Task<string?> OfAsync(string owner) =>
        await db.Names.Where(n => n.Owner == owner).Select(n => n.Name).FirstOrDefaultAsync()
        ?? await db.Players.Where(p => p.TokenHash == owner).OrderByDescending(p => p.Joined).Select(p => p.Name).FirstOrDefaultAsync();

    public Task SetAsync(string owner, string name) => db.AtomicAsync(async () =>
    {
        await db.Database.ExecuteSqlAsync($"INSERT INTO names (owner, name) VALUES ({owner}, {name}) ON CONFLICT (owner) DO UPDATE SET name = excluded.name");
        foreach (Player player in await db.Players.Where(p => p.TokenHash == owner).ToListAsync())
        {
            string free = await FreeAsync(player.GroupId, name, player.Id);
            await db.Players.Where(p => p.Id == player.Id).ExecuteUpdateAsync(set => set.SetProperty(p => p.Name, free));
        }

        return true;
    });

    /// <summary>De naam zoals hij in deze groep nog vrij is.</summary>
    public async Task<string> FreeAsync(string groupId, string name, string? playerId)
    {
        List<string> others = await db.Players
            .Where(p => p.GroupId == groupId && p.Id != playerId && (p.Status == PlayerStatus.Active || p.Status == PlayerStatus.Pending)).Select(p => p.Name).ToListAsync();
        HashSet<string> taken = new(others, StringComparer.InvariantCultureIgnoreCase);
        string free = name;
        for (int n = 2; taken.Contains(free); n++)
        {
            string number = $" {n}";
            int length = Math.Min(name.Length, Rules.MaxName - number.Length);
            free = name[..(char.IsHighSurrogate(name[length - 1]) ? length - 1 : length)].TrimEnd() + number;
        }

        return free;
    }
}
