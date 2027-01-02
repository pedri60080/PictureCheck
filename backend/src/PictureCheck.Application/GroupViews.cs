using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Wat een speler te zien krijgt. De namen van de velden zijn die van de API (zie frontend: core/models.ts).</summary>
public sealed class GroupViews(GameDb db, Caller caller, Accounts accounts, Names names, Groups groups, TimeProvider time)
{
    private const int ChatComments = 100; // per onderwerp

    public sealed record VoteView(string PlayerId, bool Up);

    public sealed record CommentView(string Id, string Text, long Created, string WordId, string PlayerId, string Name, string? DeletedBy);

    /// <summary>Open groepen, voor de openbare lijst. Alleen naam en aantal spelers.</summary>
    public async Task<object> PublicAsync() => await db.Groups.Where(g => g.IsPublic && db.Players.Any(p => p.GroupId == g.Id && p.Status == PlayerStatus.Active))
        .OrderByDescending(g => g.Active).Take(50)
        .Select(g => new { g.Id, g.Name, Players = db.Players.Count(p => p.GroupId == g.Id && p.Status == PlayerStatus.Active) }).ToListAsync();

    /// <summary>Het account van dit toestel, en de naam van wie erop speelt.</summary>
    public async Task<object> MeAsync()
    {
        Account? account = await accounts.CurrentAsync();
        return new { account?.Email, Name = await names.OfAsync(await accounts.IdentityAsync()), Admin = await accounts.IsAdminAsync() };
    }

    public async Task<object> MineAsync()
    {
        string owner = await accounts.IdentityAsync();
        return await db.Players.Where(p => p.TokenHash == owner && p.Status != PlayerStatus.Removed && p.Status != PlayerStatus.Left)
            .Join(db.Groups, p => p.GroupId, g => g.Id, (p, g) => new { Player = p, Group = g })
            .OrderByDescending(x => x.Group.Active)
            .Select(x => new
            {
                x.Group.Id,
                x.Group.Name,
                x.Player.Status,
                // Het onderwerp is alleen voor leden, niet voor wie nog op akkoord wacht.
                Word = db.Words.Where(w => w.GroupId == x.Group.Id && w.Status == WordStatus.Open && x.Player.Status == PlayerStatus.Active)
                    .Select(w => w.Text).FirstOrDefault(),
            }).ToListAsync();
    }

    /// <summary>Wat iemand met de link mag zien voordat hij meedoet.</summary>
    public async Task<object> InviteAsync(string id, string? code)
    {
        Group group = await db.Groups.FirstOrDefaultAsync(g => g.Id == id) ?? throw new GameException(404, "groupGone");
        string owner = await accounts.IdentityAsync();
        string? status = await db.Players.Where(p => p.GroupId == id && p.TokenHash == owner).Select(p => p.Status).FirstOrDefaultAsync();
        bool invited = !string.IsNullOrEmpty(code) && code == group.Invite;
        return new
        {
            group.Name, group.IsPublic,
            // Wie op akkoord wacht en nu de link heeft, krijgt de knop om meteen mee te doen.
            Status = status == PlayerStatus.Pending && invited ? null : status,
            NeedsApproval = group.IsPublic && !invited,
            Expired = !group.IsPublic && group.LinkReset && !invited,
        };
    }

    public async Task<object> GroupAsync(string id)
    {
        (Player me, Group group) = await groups.RefreshedMemberAsync(id);
        long now = time.Now();
        bool isHost = group.HostId == me.Id;
        List<Player> players = await db.Players.Where(p => p.GroupId == id && p.Status != PlayerStatus.Removed && p.Status != PlayerStatus.Left)
            .OrderByDescending(p => p.Score).ThenBy(p => p.Joined).ThenBy(p => p.RowId).ToListAsync();
        List<Player> active = [.. players.Where(p => p.Status == PlayerStatus.Active)];
        List<string> voters = await db.Voters(id, now).Select(p => p.Id).ToListAsync();
        Word? word = await db.CurrentWordAsync(id);
        bool open = word?.Status == WordStatus.Open;
        // De nachtrust volgt de tijdzone van de spelleider, maar verandert niet tijdens een onderwerp.
        if (isHost && !open && caller.Zone is { } zone && zone != group.Zone)
        {
            await db.Groups.Where(g => g.Id == id).ExecuteUpdateAsync(set => set.SetProperty(g => g.Zone, zone));
            group.Zone = zone;
        }

        List<PhotoView> photos = open ? await PhotosAsync(word!, me, group) : [];
        bool anyone = !open && group.PickerId != me.Id && GameFlow.AnyoneChooses(word, group, now);
        string? championName = !open && group.ChampionId is not null && (word is null || word.Game < group.Game)
            ? await db.Players.Where(p => p.Id == group.ChampionId).Select(p => p.Name).FirstOrDefaultAsync() : null;
        long? anyoneAt = open || GameFlow.AnyoneChooses(word, group, now) ? null : PlayClock.AfterPlay(group.PickerSince, Rules.PickTimeout, group.Zone);
        return new
        {
            Now = now,
            // Voor elke foto gelijk: iedereen die meetelt, behalve de maker (die stuurde net nog in, dus telt zelf mee).
            ReportsNeeded = Rules.ReportsNeeded(voters.Count - 1),
            Group = new { Id = id, group.Name, group.IsPublic, group.HostId, group.PickerId, group.Invite },
            Me = new { me.Id, IsHost = isHost, Push = me.Push is not null, (await accounts.CurrentAsync())?.Email },
            CanChoose = !open && Groups.MayChoose(word, group, me, now),
            // Waarom iedereen nu mag kiezen: het onderwerp is afgekeurd of niet gehaald, of wie aan de beurt is wacht te lang.
            Race = !open && word?.Status is WordStatus.Refused or WordStatus.Expired ? new Race(word.Status, word.Text) : anyone ? new Race("late", null) : null,
            AnyoneAt = anyoneAt,
            AnyoneNights = anyoneAt is long until ? PlayClock.NightsBetween(group.PickerSince, until, group.Zone) : [], // dan staat de klok stil
            Night = PlayClock.NightUntil(now, group.Zone),
            Rules.Goal,
            Champion = championName is null ? null : new { Id = group.ChampionId, Name = championName, Points = group.ChampionScore }, // van het spel dat net is gewonnen
            Word = open ? await WordAsync(word!, me, group, voters, photos, now) : null,
            Players = active.Select(p => PlayerView(p, !voters.Contains(p.Id))),
            Requests = isHost ? players.Where(p => p.Status == PlayerStatus.Pending).Select(p => PlayerView(p, idle: false)) : [],
            Photos = photos,
            Attempts = word is null ? [] : await AttemptsAsync(word.Id),
            History = await HistoryAsync(id, me, group),
            // Verandert bij het verwijderen van een reactie, zodat iedereen de chat opnieuw laadt.
            Deleted = await db.Comments.CountAsync(c => c.GroupId == id && c.DeletedBy != null),
        };
    }

    public async Task<object> CommentsAsync(string id, string wordId)
    {
        await groups.MemberAsync(id);
        if (!await db.Words.AnyAsync(w => w.Id == wordId && w.GroupId == id))
        {
            throw new GameException(404, "wordGone");
        }

        return await CommentsOnAsync(wordId);
    }

    public async Task<object> ChatAsync(string id, int size)
    {
        await groups.MemberAsync(id);
        return await ConversationAsync(id, size);
    }

    /// <summary>De doorlopende chat: de laatste onderwerpen met hun reacties, het oudste eerst.</summary>
    public async Task<object> ConversationAsync(string id, int size)
    {
        long fresh = time.Now() - Rules.PhotoLifetime;
        List<Word> words = await db.Words.Where(w => w.GroupId == id)
            .OrderByDescending(w => w.Created).ThenByDescending(w => w.RowId).Take(size + 1).ToListAsync();
        bool more = words.Count > size;
        words = [.. words.Take(size).Reverse()];
        List<string> ids = [.. words.Select(w => w.Id)];
        Dictionary<string, string> names = await db.Players.Where(p => p.GroupId == id).ToDictionaryAsync(p => p.Id, p => p.Name);
        List<Photo> judged = await db.Photos.Where(p => ids.Contains(p.WordId) && p.Created > fresh
            && (p.Status == PhotoStatus.Approved || p.Status == PhotoStatus.Rejected || p.Status == PhotoStatus.Fake)).ToListAsync();
        Dictionary<string, long> verdicts = await db.Verdicts
            .Where(v => db.Photos.Any(p => p.Id == v.PhotoId && ids.Contains(p.WordId))).ToDictionaryAsync(v => v.PhotoId, v => v.At);
        List<object> result = [];
        foreach (Word word in words)
        {
            string? shown = word.Status switch { WordStatus.Won => PhotoStatus.Approved, WordStatus.Fake => PhotoStatus.Fake, _ => null };
            string? photoId = judged.Where(p => p.WordId == word.Id && p.Status == shown).MaxBy(p => p.Created)?.Id;
            // Beoordeelde foto's staan tussen de reacties, op het moment van het oordeel.
            // Een fake-foto die al op de kaart staat, hoeft er niet nog eens bij; de winnende foto wel.
            List<object> photos = [];
            foreach (Photo photo in judged.Where(p => p.WordId == word.Id && (p.Status == PhotoStatus.Approved || p.Id != photoId))
                .OrderBy(p => verdicts.GetValueOrDefault(p.Id, p.Created)).ThenBy(p => p.RowId))
            {
                photos.Add(new
                {
                    photo.Id, photo.WordId, photo.Status, Name = names.GetValueOrDefault(photo.PlayerId),
                    Created = verdicts.GetValueOrDefault(photo.Id, photo.Created),
                    Votes = await VotesAsync(photo.Id),
                    Reporters = photo.Status == PhotoStatus.Fake ? await db.ReportsOnAsync(photo.Id) : [],
                });
            }

            result.Add(new
            {
                word.Id, Word = word.Text, word.Created, word.Status, word.Points, PhotoId = photoId,
                ChooserPoints = await db.ChooserPoints.Where(c => c.WordId == word.Id).Select(c => (int?)c.Points).FirstOrDefaultAsync(),
                ChosenBy = names.GetValueOrDefault(word.ChosenBy), Winner = word.WinnerId is null ? null : names.GetValueOrDefault(word.WinnerId),
                Comments = await CommentsOnAsync(word.Id), Photos = photos,
            });
        }

        return new { More = more, Words = result };
    }

    private sealed record Race(string Why, [property: System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)] string? Word);

    private sealed record PhotoView(
        string Id, string PlayerId, long Created, bool InReview, long? ReviewAt, long? AutoAt, List<long[]> Nights, int Points, int Up, int Down, List<VoteView> Votes,
        bool? MyVote, int Reports, bool MyReport, List<string>? Reporters, int Penalty);

    // Alleen of er een account achter zit, niet welk.
    private static object PlayerView(Player p, bool idle) => new
    {
        p.Id, p.Name, p.Score, p.Wins, p.Status, Guest = !p.TokenHash.StartsWith("account:", StringComparison.Ordinal), Idle = idle,
    };

    private async Task<object> WordAsync(Word word, Player me, Group group, List<string> voters, List<PhotoView> photos, long now)
    {
        long played = PlayClock.PlayTime(word.Created, now, group.Zone);
        int points = Rules.PointsFor(played);
        bool mine = word.ChosenBy == me.Id;
        long? blocked = await groups.BlockedUntilAsync(word.Id, me.Id, group.Zone, now);
        int attemptsLeft = await groups.AttemptsLeftAsync(word.Id, me.Id);
        string? held = await db.Photos.Where(p => p.WordId == word.Id && p.PlayerId == me.Id && p.Status == PhotoStatus.Held).Select(p => p.Id).FirstOrDefaultAsync();
        List<string> refusals = await db.RefusalsOnAsync(word.Id);
        return new
        {
            word.Id,
            Comments = await db.Comments.CountAsync(c => c.WordId == word.Id),
            Word = word.Text,
            word.ChosenBy,
            word.Created,
            word.Expires,
            Points = points,
            Bonus = Rules.BonusFor(points),
            TooHard = Rules.TooHardPenalty,
            Next = Rules.NextPoints(played) is { } next ? new { At = PlayClock.AfterPlay(word.Created, next.After, group.Zone), next.Points } : null,
            Nights = PlayClock.NightsBetween(word.Created, word.Expires, group.Zone), // dan staat de klok stil
            Blocked = blocked,
            AttemptsLeft = attemptsLeft,
            Rules.RejectedPenalty,
            Held = held, // alleen de maker weet dat hij nog wacht
            RefusalsNeeded = Rules.RefusalsNeeded(voters.Count(v => v != word.ChosenBy)),
            Refusals = refusals.Count,
            MyRefusal = refusals.Contains(me.Id),
            Refusers = refusals.Contains(me.Id) || mine ? refusals : null,
            CanRefuse = !mine && played < Rules.RefuseWindow && photos.Count == 0,
            CanSubmit = !mine && now < word.Expires && held is null && blocked is null && attemptsLeft > 0 && photos.All(p => p.PlayerId != me.Id),
        };
    }

    private async Task<List<PhotoView>> PhotosAsync(Word word, Player me, Group group)
    {
        List<PhotoView> views = [];
        foreach (Photo photo in await db.PendingPhotosAsync(word.Id))
        {
            List<VoteView> votes = await VotesAsync(photo.Id);
            List<string> reports = await db.ReportsOnAsync(photo.Id);
            bool reported = reports.Contains(me.Id);
            int points = GameFlow.Worth(word, photo.Created, group.Zone);
            // Zonder beslissende stemmen valt het oordeel na deze speeltijd; in de wachtrij loopt de klok nog niet.
            long? autoAt = photo.ReviewAt is long start ? PlayClock.AfterPlay(start, Rules.AutoApproveAfter, group.Zone) : null;
            views.Add(new PhotoView(photo.Id, photo.PlayerId, photo.Created, InReview: views.Count == 0, photo.ReviewAt,
                autoAt, autoAt is long end ? PlayClock.NightsBetween(photo.ReviewAt!.Value, end, group.Zone) : [], points,
                votes.Count(v => v.Up), votes.Count(v => !v.Up), votes, votes.FirstOrDefault(v => v.PlayerId == me.Id)?.Up,
                reports.Count, reported, reported || photo.PlayerId == me.Id ? reports : null,
                Rules.PenaltyFor(points)));
        }

        return views;
    }

    // Beoordeelde foto's van de laatste ronde blijven zichtbaar, ook als ze zijn afgekeurd of fake bleken.
    // Het oordeel is gevallen, dus nu mag iedereen zien wie wat stemde.
    private async Task<List<object>> AttemptsAsync(string wordId)
    {
        List<object> views = [];
        foreach (Photo photo in await db.Photos.Where(f => f.WordId == wordId
                && (f.Status == PhotoStatus.Rejected || f.Status == PhotoStatus.Fake || f.Status == PhotoStatus.Approved)
                && db.Players.Any(p => p.Id == f.PlayerId && p.Status == PlayerStatus.Active))
            .OrderByDescending(f => f.Created).ThenByDescending(f => f.RowId).Take(30).ToListAsync())
        {
            views.Add(new
            {
                photo.Id, photo.PlayerId, photo.Status, Votes = await VotesAsync(photo.Id),
                Reporters = photo.Status == PhotoStatus.Fake ? await db.ReportsOnAsync(photo.Id) : [],
            });
        }

        return views;
    }

    private async Task<List<object>> HistoryAsync(string id, Player me, Group group)
    {
        List<object> views = [];
        foreach (Word word in await db.Words.Where(w => w.GroupId == id && w.Status != WordStatus.Open).OrderByDescending(w => w.Created).Take(10).ToListAsync())
        {
            string shown = word.Status == WordStatus.Fake ? PhotoStatus.Fake : PhotoStatus.Approved;
            string? photoId = await db.Photos.Where(p => p.WordId == word.Id && p.Status == shown).OrderByDescending(p => p.Created).Select(p => p.Id).FirstOrDefaultAsync();
            List<string> reports = photoId is null ? [] : await db.ReportsOnAsync(photoId);
            bool reported = reports.Contains(me.Id), won = word.Status == WordStatus.Won;
            views.Add(new
            {
                word.Id, Word = word.Text, word.Status, word.WinnerId, word.Points, word.ChosenBy, PhotoId = photoId,
                ChooserPoints = await db.ChooserPoints.Where(c => c.WordId == word.Id).Select(c => (int?)c.Points).FirstOrDefaultAsync(),
                Comments = await db.Comments.CountAsync(c => c.WordId == word.Id),
                Reports = reports.Count,
                MyReport = reported,
                Reporters = reported || word.Status == WordStatus.Fake || word.WinnerId == me.Id ? reports : null,
                Refusers = word.Status == WordStatus.Refused ? await db.RefusalsOnAsync(word.Id) : null,
                Penalty = won ? Rules.PenaltyFor(word.Points ?? 0) : (int?)null,
                CanReport = won && word.Game == group.Game, // de uitslag van een gewonnen spel ligt vast
            });
        }

        return views;
    }

    private async Task<List<VoteView>> VotesAsync(string photoId) => [.. (await db.VotesOnAsync(photoId)).Select(v => new VoteView(v.PlayerId, v.Up))];

    private async Task<List<CommentView>> CommentsOnAsync(string wordId)
    {
        List<CommentView> latest = await db.Comments.Where(c => c.WordId == wordId)
            .OrderByDescending(c => c.Created).ThenByDescending(c => c.RowId).Take(ChatComments)
            .Join(db.Players, c => c.PlayerId, p => p.Id, (c, p) => new { Comment = c, p.Name })
            .OrderBy(x => x.Comment.Created).ThenBy(x => x.Comment.RowId)
            .Select(x => new CommentView(x.Comment.Id, x.Comment.Text, x.Comment.Created, x.Comment.WordId, x.Comment.PlayerId, x.Name,
                db.Players.Where(p => p.Id == x.Comment.DeletedBy).Select(p => p.Name).FirstOrDefault())).ToListAsync();
        return latest;
    }
}
