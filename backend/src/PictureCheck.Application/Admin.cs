using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Wat de beheerder ziet en kan: alle gebruikers en groepen, met onderwerpen, foto's en chats. Hij kan alleen een hele groep verwijderen.</summary>
public sealed class Admin(GameDb db, Accounts accounts, Cleanup cleanup)
{
    public async Task<object> OverviewAsync()
    {
        await RequireAdminAsync();
        // Wie zijn account verwijderde of dubbel meedeed, is geen gebruiker meer.
        List<Player> players = await db.Players.Where(p => !p.TokenHash.StartsWith("oud:")).OrderBy(p => p.Joined).ThenBy(p => p.RowId).ToListAsync();
        ILookup<string, Player> byOwner = players.ToLookup(p => p.TokenHash);
        List<Account> known = await db.Accounts.OrderBy(a => a.Created).ToListAsync();
        Dictionary<string, string> names = await db.Names.ToDictionaryAsync(n => n.Owner, n => n.Name);
        List<Group> groups = await db.Groups.OrderByDescending(g => g.Active).ToListAsync();
        Dictionary<string, string> groupNames = groups.ToDictionary(g => g.Id, g => g.Name);
        Dictionary<string, string> topics = await db.Words.Where(w => w.Status == WordStatus.Open).ToDictionaryAsync(w => w.GroupId, w => w.Text);

        object User(string id, string owner, string? email, long created) => new
        {
            Id = id, Email = email, Created = created,
            Name = names.GetValueOrDefault(owner) ?? byOwner[owner].LastOrDefault()?.Name,
            Groups = byOwner[owner].Where(p => groupNames.ContainsKey(p.GroupId)).Select(p => new { Id = p.GroupId, Name = groupNames[p.GroupId], p.Status }),
        };
        List<CodeRequest> requests = await db.CodeRequests.OrderByDescending(c => c.At).ToListAsync();
        return new
        {
            CodeRequests = requests.Select(c => new { c.Id, c.Email, c.At, c.Result, c.Version }),
            Users = known.Select(a => User(a.Id, Accounts.Owner(a.Id), a.Email, a.Created))
                .Concat(byOwner.Where(o => !o.Key.StartsWith("account:", StringComparison.Ordinal)).Select(o => User(o.First().Id, o.Key, null, o.First().Joined))),
            Groups = groups.Select(g => new
            {
                g.Id, g.Name, g.IsPublic, g.Active, Word = topics.GetValueOrDefault(g.Id),
                Players = players.Count(p => p.GroupId == g.Id && p.Status == PlayerStatus.Active),
            }),
        };
    }

    /// <summary>Eén groep, met het nieuwste onderwerp eerst.</summary>
    public async Task<object> GroupAsync(string id, int size)
    {
        await RequireAdminAsync();
        Group group = await db.Groups.FirstOrDefaultAsync(g => g.Id == id) ?? throw new GameException(404, "groupGone");
        List<Player> players = await db.Players.Where(p => p.GroupId == id).OrderByDescending(p => p.Score).ThenBy(p => p.Joined).ThenBy(p => p.RowId).ToListAsync();
        Dictionary<string, string> names = players.ToDictionary(p => p.Id, p => p.Name);
        List<Word> words = await db.Words.Where(w => w.GroupId == id).OrderByDescending(w => w.Created).ThenByDescending(w => w.RowId).Take(size + 1).ToListAsync();
        bool more = words.Count > size;
        words = [.. words.Take(size)];
        List<string> ids = [.. words.Select(w => w.Id)];
        // Wie nog wacht met insturen, houdt zijn foto geheim tot hij hem instuurt, ook voor een beheerder die zelf meespeelt.
        ILookup<string, Photo> photos = (await db.Photos.Where(p => ids.Contains(p.WordId) && p.Status != PhotoStatus.Held)
            .OrderBy(p => p.Created).ThenBy(p => p.RowId).ToListAsync()).ToLookup(p => p.WordId);
        ILookup<string, Comment> comments = (await db.Comments.Where(c => ids.Contains(c.WordId))
            .OrderBy(c => c.Created).ThenBy(c => c.RowId).ToListAsync()).ToLookup(c => c.WordId);
        return new
        {
            group.Id, group.Name, group.IsPublic, group.Created,
            Players = players.Select(p => new { p.Id, p.Name, p.Score, p.Status, IsHost = p.Id == group.HostId }),
            More = more,
            Words = words.Select(w => new
            {
                w.Id, Word = w.Text, w.Created, w.Status, w.Points,
                ChosenBy = names.GetValueOrDefault(w.ChosenBy), Winner = w.WinnerId is null ? null : names.GetValueOrDefault(w.WinnerId),
                Photos = photos[w.Id].Select(p => new { p.Id, p.Status, p.Created, Name = names.GetValueOrDefault(p.PlayerId) }),
                Comments = comments[w.Id].Select(c => new
                {
                    c.Id, c.Text, c.Created, Name = names.GetValueOrDefault(c.PlayerId),
                    DeletedBy = c.DeletedBy is null ? null : names.GetValueOrDefault(c.DeletedBy),
                }),
            }),
        };
    }

    /// <summary>Wist de groep voor iedereen, met alle foto's en Pinkies. Dit is niet terug te draaien.</summary>
    public async Task DeleteGroupAsync(string id)
    {
        await RequireAdminAsync();
        if (!await db.Groups.AnyAsync(g => g.Id == id))
        {
            throw new GameException(404, "groupGone");
        }

        await cleanup.DeleteGroupAsync(id);
    }

    private async Task RequireAdminAsync()
    {
        if (!await accounts.IsAdminAsync())
        {
            throw new GameException(404, "notFound"); // een ander hoeft niet te weten dat dit er is
        }
    }
}
