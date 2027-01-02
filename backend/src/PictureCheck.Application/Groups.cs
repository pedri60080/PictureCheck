using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Abstractions;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Wat spelers in een groep kunnen doen.</summary>
public sealed class Groups(
    GameDb db, Caller caller, Accounts accounts, Names names, Guard guard, GameFlow flow, Members members, Cleanup cleanup, Notifier notifier,
    PushDelivery push, IPhotoStore photos, TimeProvider time)
{
    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web) { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    /// <summary>De speler moet actief lid zijn van de groep.</summary>
    public async Task<(Player Me, Group Group)> MemberAsync(string groupId)
    {
        string owner = await accounts.IdentityAsync();
        Player? me = await db.Players.FirstOrDefaultAsync(p => p.GroupId == groupId && p.TokenHash == owner);
        Group? group = me?.Status == PlayerStatus.Active ? await db.Groups.FirstOrDefaultAsync(g => g.Id == groupId) : null;
        if (group is null)
        {
            throw new GameException(403, "notMember");
        }

        long now = time.Now();
        if (now - me!.Seen >= Rules.SeenStep)
        {
            await db.Players.Where(p => p.Id == me.Id).ExecuteUpdateAsync(set => set.SetProperty(p => p.Seen, now));
        }

        return (me, group);
    }

    /// <summary>Zoals MemberAsync, maar werkt eerst de stand bij.</summary>
    public async Task<(Player Me, Group Group)> RefreshedMemberAsync(string groupId)
    {
        await MemberAsync(groupId);
        await flow.TickAsync(groupId);
        return await MemberAsync(groupId);
    }

    // Wie al een naam heeft, hoeft hem niet opnieuw op te geven.
    private async Task<string> NameAsync(string owner, string? input) =>
        Names.Valid(string.IsNullOrWhiteSpace(input) ? await names.OfAsync(owner) : input);

    private async Task<(Player Me, Group Group)> HostAsync(string groupId)
    {
        (Player me, Group group) = await MemberAsync(groupId);
        return group.HostId == me.Id ? (me, group) : throw new GameException(403, "hostOnly");
    }

    public async Task<string> CreateAsync(string? name, string? player, bool isPublic, string? turnstile)
    {
        string owner = await accounts.IdentityAsync();
        string groupName = Input.Clean(name, 40, "groupName"), playerName = await NameAsync(owner, player);
        await guard.CheckBotAsync(turnstile);
        await guard.LimitAsync($"create:{await guard.IpKeyAsync()}", Rules.CreatePerIp, "createLimit");
        await guard.LimitAsync("create:all", Rules.CreateGlobal, "createLimitAll");
        string groupId = Input.NewId(), playerId = Input.NewId();
        long now = time.Now();
        await db.AtomicAsync(async () =>
        {
            await db.TryInsertAsync(new Group
            {
                Id = groupId, Name = groupName, IsPublic = isPublic, Invite = NewInvite(), HostId = playerId, PickerId = playerId, PickerSince = now,
                Created = now, Active = now, Zone = caller.Zone ?? PlayClock.DefaultZone,
            });
            return await db.TryInsertAsync(new Player
            {
                Id = playerId, GroupId = groupId, Name = playerName, TokenHash = owner, Status = PlayerStatus.Active, Joined = now, Seen = now,
            });
        });
        await names.SetAsync(owner, playerName);
        return groupId;
    }

    public async Task<(string Status, bool Joined)> JoinAsync(string id, string? player, string? code)
    {
        string owner = await accounts.IdentityAsync(), name = await NameAsync(owner, player);
        Group group = await db.Groups.FirstOrDefaultAsync(g => g.Id == id) ?? throw new GameException(404, "groupGone");
        Player? me = await db.Players.FirstOrDefaultAsync(p => p.GroupId == id && p.TokenHash == owner);
        if (me?.Status == PlayerStatus.Removed)
        {
            throw new GameException(403, "removed");
        }

        bool invited = !string.IsNullOrEmpty(code) && code == group.Invite;
        // Wie op akkoord wacht en daarna de link krijgt, mag meteen naar binnen.
        if (me is not null && me.Status != PlayerStatus.Left && !(me.Status == PlayerStatus.Pending && invited))
        {
            return (me.Status, false);
        }

        await guard.LimitAsync($"join:{await guard.IpKeyAsync()}", Rules.JoinPerIp, "joinLimit");
        if (!group.IsPublic && group.LinkReset && !invited)
        {
            throw new GameException(403, "linkExpired");
        }

        string status = group.IsPublic && !invited ? PlayerStatus.Pending : PlayerStatus.Active;
        if (await db.ActivePlayers(id).CountAsync() >= Rules.MaxPlayers)
        {
            throw new GameException(409, "groupFull");
        }

        if (status == PlayerStatus.Pending && await db.Players.CountAsync(p => p.GroupId == id && p.Status == PlayerStatus.Pending) >= Rules.MaxRequests)
        {
            throw new GameException(409, "tooManyWaiting");
        }

        // Wie eerder zelf wegging, komt terug met zijn oude punten, maar sluit achteraan aan.
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO players (id, group_id, name, token_hash, status, joined, seen) VALUES ({Input.NewId()}, {id}, {await names.FreeAsync(id, name, me?.Id)}, {owner}, {status}, {time.Now()}, {time.Now()})
            ON CONFLICT (group_id, token_hash) DO UPDATE SET name = excluded.name, status = excluded.status, joined = excluded.joined, seen = excluded.seen WHERE status IN ('left', 'pending')
            """);
        await names.SetAsync(owner, name);
        if (status == PlayerStatus.Pending)
        {
            notifier.Only(group, group.HostId, "wantsIn", new() { ["name"] = name });
        }
        else
        {
            await db.TouchAsync(id, time.Now());
        }

        return (status, true);
    }

    public async Task ChooseWordAsync(string id, string? input)
    {
        (Player me, Group group) = await RefreshedMemberAsync(id);
        string text = Input.Clean(input, 40, "word");
        long now = time.Now();
        Word? last = await db.CurrentWordAsync(id);
        if (last?.Status == WordStatus.Open)
        {
            throw new GameException(409, "wordRunning", new() { ["word"] = last.Text });
        }

        if (!MayChoose(last, group, me, now))
        {
            throw new GameException(403, "notYourTurn");
        }

        // Er kan maar één onderwerp open staan: kiezen er twee tegelijk, dan wint de eerste.
        if (!await db.TryInsertAsync(new Word
            {
                Id = Input.NewId(), GroupId = id, Text = text, ChosenBy = me.Id, Created = now,
                Expires = PlayClock.AfterPlay(now, Rules.WordLifetime, group.Zone), Status = WordStatus.Open, Game = group.Game,
            }))
        {
            throw new GameException(409, "wordTooLate");
        }

        await db.TouchAsync(id, now);
        notifier.Except(group, [me.Id], "newWord", new() { ["word"] = text });
    }

    /// <summary>Wie aan de beurt is kiest een nieuw onderwerp. Mag iedereen, dan telt het eerste.</summary>
    public static bool MayChoose(Word? last, Group group, Player me, long now) => group.PickerId == me.Id || GameFlow.AnyoneChooses(last, group, now);

    /// <summary>Afkeuren kan in de eerste uren, zolang er geen foto op een oordeel wacht: wie het al vond, mag zijn kans houden.</summary>
    public async Task RefuseWordAsync(string id, string wordId, bool refuse)
    {
        (Player me, Group group) = await RefreshedMemberAsync(id);
        long now = time.Now();
        Word? word = await db.CurrentWordAsync(id);
        if (word?.Id != wordId || word.Status != WordStatus.Open)
        {
            throw new GameException(409, "wordNotRunning");
        }

        if (word.ChosenBy == me.Id)
        {
            throw new GameException(403, "ownWordRefuse");
        }

        if ((await db.PendingPhotosAsync(wordId)).Count > 0)
        {
            throw new GameException(409, "judgeFirst");
        }

        if (PlayClock.PlayTime(word.Created, now, group.Zone) >= Rules.RefuseWindow)
        {
            throw new GameException(409, "refuseTooLate");
        }

        if (refuse)
        {
            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO refusals (word_id, player_id, created) VALUES ({wordId}, {me.Id}, {now})
                ON CONFLICT (word_id, player_id) DO UPDATE SET created = excluded.created, withdrawn = 0 WHERE withdrawn
                """);
            await flow.TickAsync(id);
        }
        else
        {
            await db.Refusals.Where(r => r.WordId == wordId && r.PlayerId == me.Id).ExecuteUpdateAsync(set => set.SetProperty(r => r.Withdrawn, true));
        }

        await db.TouchAsync(id, now);
    }

    /// <summary>Wie dit onderwerp afkeurde, kan een tijd niets insturen, ook als de stem is ingetrokken. Null als er niets in de weg staat.</summary>
    public async Task<long?> BlockedUntilAsync(string wordId, string playerId, string zone, long now)
    {
        Refusal? refusal = await db.Refusals.FirstOrDefaultAsync(r => r.WordId == wordId && r.PlayerId == playerId);
        if (refusal is null || now - refusal.Created > 2 * Rules.Day)
        {
            return null;
        }

        long until = PlayClock.AfterPlay(refusal.Created, Rules.RefuseWait, zone);
        return now < until ? until : null;
    }

    /// <summary>Een fake telt ook als poging.</summary>
    public async Task<int> AttemptsLeftAsync(string wordId, string playerId) => Math.Max(0, Rules.MaxAttempts - await db.Photos.CountAsync(
        p => p.WordId == wordId && p.PlayerId == playerId && (p.Status == PhotoStatus.Rejected || p.Status == PhotoStatus.Fake)));

    /// <summary>Stuurt een foto in, of bewaart hem als de speler nog wacht. readPhoto leest de foto pas als hij mag worden ingestuurd.</summary>
    public async Task<string> AddPhotoAsync(string id, bool hold, Func<Task<byte[]>> readPhoto)
    {
        long received = time.Now();
        (Player me, Group group) = await MemberAsync(id);
        await flow.TickAsync(id);
        Word? word = await db.CurrentWordAsync(id);
        if (word?.Status != WordStatus.Open)
        {
            throw new GameException(409, "noWord");
        }

        if (word.ChosenBy == me.Id)
        {
            throw new GameException(403, "ownWordPlay");
        }

        if (received >= word.Expires)
        {
            throw new GameException(409, "wordExpired");
        }

        if (await BlockedUntilAsync(word.Id, me.Id, group.Zone, received) is not null)
        {
            throw new GameException(409, "refusedWait");
        }

        if (await AttemptsLeftAsync(word.Id, me.Id) == 0)
        {
            throw new GameException(409, "noAttempts");
        }

        byte[] bytes = await readPhoto();
        if (bytes is not [0xff, 0xd8, 0xff, ..])
        {
            throw new GameException(400, "notJpeg");
        }

        await guard.LimitAsync($"photo:{me.Id}", Rules.PhotosPerPlayer, "photoLimit");
        string photoId = Input.NewId();
        await photos.SaveAsync(photoId, bytes);
        if (!await db.TryInsertAsync(new Photo
            {
                Id = photoId, GroupId = id, WordId = word.Id, PlayerId = me.Id, Created = received, Status = hold ? PhotoStatus.Held : PhotoStatus.Pending,
            }))
        {
            photos.Delete([photoId]);
            throw new GameException(409, "photoExists");
        }

        await db.TouchAsync(id, received);
        await flow.TickAsync(id);
        return photoId;
    }

    /// <summary>De bewaarde foto insturen. Dit moment telt voor de punten en de volgorde.</summary>
    public async Task SubmitPhotoAsync(string id, string photoId)
    {
        long now = time.Now();
        (Player me, Group group) = await MemberAsync(id);
        await flow.TickAsync(id);
        Word? word = await db.CurrentWordAsync(id);
        bool open = word?.Status == WordStatus.Open;
        if (open && await BlockedUntilAsync(word!.Id, me.Id, group.Zone, now) is not null)
        {
            throw new GameException(409, "refusedWait");
        }

        if (!open || now >= word!.Expires || await db.Photos
                .Where(p => p.Id == photoId && p.WordId == word.Id && p.PlayerId == me.Id && p.Status == PhotoStatus.Held)
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PhotoStatus.Pending).SetProperty(p => p.Created, now)) == 0)
        {
            throw new GameException(409, "submitTooLate");
        }

        await db.TouchAsync(id, now);
        await flow.TickAsync(id);
    }

    public async Task DiscardPhotoAsync(string id, string photoId)
    {
        (Player me, _) = await MemberAsync(id);
        if (await db.Photos.Where(p => p.Id == photoId && p.GroupId == id && p.PlayerId == me.Id && p.Status == PhotoStatus.Held)
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PhotoStatus.Gone)) == 0)
        {
            throw new GameException(409, "heldOnly");
        }

        photos.Delete([photoId]);
    }

    public async Task<byte[]> ReadPhotoAsync(string id, string photoId)
    {
        string? me = await accounts.IsAdminAsync() ? null : (await MemberAsync(id)).Me.Id;
        bool visible = await db.Photos.AnyAsync(p => p.Id == photoId && p.GroupId == id && (p.Status != PhotoStatus.Held || p.PlayerId == me));
        return (visible ? await photos.ReadAsync(photoId) : null) ?? throw new GameException(404, "photoGone");
    }

    public async Task VoteAsync(string id, string photoId, bool up)
    {
        (Player me, _) = await MemberAsync(id);
        await flow.TickAsync(id);
        Word? word = await db.CurrentWordAsync(id);
        Photo? first = word?.Status == WordStatus.Open ? (await db.PendingPhotosAsync(word.Id)).FirstOrDefault() : null;
        if (first?.Id != photoId)
        {
            throw new GameException(409, "voteClosed");
        }

        if (first.PlayerId == me.Id)
        {
            throw new GameException(403, "ownPhotoVote");
        }

        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO votes (photo_id, player_id, up) VALUES ({photoId}, {me.Id}, {up})
            ON CONFLICT (photo_id, player_id) DO UPDATE SET up = excluded.up
            """);
        await db.TouchAsync(id, time.Now());
        await flow.TickAsync(id);
    }

    /// <summary>Een fake melden staat los van stemmen, en kan ook nog nadat de foto gewonnen heeft, tot het hele spel gewonnen is.</summary>
    public async Task ReportPhotoAsync(string id, string photoId, bool fake)
    {
        (Player me, Group group) = await RefreshedMemberAsync(id);
        Photo? photo = await db.Photos.FirstOrDefaultAsync(p => p.Id == photoId && p.GroupId == id
            && (p.Status == PhotoStatus.Pending || p.Status == PhotoStatus.Approved)
            && db.Words.Any(w => w.Id == p.WordId && w.Game == group.Game));
        if (photo is null)
        {
            throw new GameException(409, "reportClosed");
        }

        if (photo.PlayerId == me.Id)
        {
            throw new GameException(403, "ownPhotoReport");
        }

        if (fake)
        {
            await db.Database.ExecuteSqlAsync($"INSERT OR IGNORE INTO reports (photo_id, player_id) VALUES ({photoId}, {me.Id})");
            await flow.JudgeReportsAsync(group, photo);
        }
        else
        {
            await db.Reports.Where(r => r.PhotoId == photoId && r.PlayerId == me.Id).ExecuteDeleteAsync();
        }

        await db.TouchAsync(id, time.Now());
        await flow.TickAsync(id);
    }

    public async Task<string> CommentAsync(string id, string wordId, string? input)
    {
        (Player me, Group group) = await MemberAsync(id);
        Word word = await db.Words.FirstOrDefaultAsync(w => w.Id == wordId && w.GroupId == id) ?? throw new GameException(404, "wordGone");
        string text = Input.Clean(input, Rules.MaxComment, "comment");
        await guard.LimitAsync($"comment:{me.Id}", Rules.CommentsPerPlayer, "commentLimit");
        long now = time.Now();
        Comment comment = new() { Id = Input.NewId(), GroupId = id, WordId = wordId, PlayerId = me.Id, Text = text, Created = now };
        await db.TryInsertAsync(comment);
        await db.TouchAsync(id, now);
        // Alleen wie bij dit onderwerp betrokken is krijgt een melding, niet de hele groep.
        List<string> writers = await db.Comments.Where(c => c.WordId == wordId).Select(c => c.PlayerId).Distinct().ToListAsync();
        notifier.Only(group, writers.Append(word.ChosenBy).Append(word.WinnerId).Where(player => player != me.Id), "comment",
            new() { ["name"] = me.Name, ["word"] = word.Text, ["text"] = text }, $"{wordId}:reacties");
        return comment.Id;
    }

    public async Task DeleteCommentAsync(string id, string commentId)
    {
        (Player me, Group group) = await MemberAsync(id);
        Comment comment = await db.Comments.FirstOrDefaultAsync(c => c.Id == commentId && c.GroupId == id) ?? throw new GameException(404, "commentGone");
        if (comment.PlayerId != me.Id && group.HostId != me.Id)
        {
            throw new GameException(403, "ownCommentsOnly");
        }

        // De tekst gaat echt weg; wie hem verwijderde komt op de regel te staan.
        await db.Comments.Where(c => c.Id == commentId && c.DeletedBy == null)
            .ExecuteUpdateAsync(set => set.SetProperty(c => c.Text, "").SetProperty(c => c.DeletedBy, me.Id));
    }

    public async Task LeaveAsync(string id)
    {
        (Player me, Group group) = await MemberAsync(id);
        await members.LeaveAsync(group, me);
    }

    public async Task ManagePlayerAsync(string id, string playerId, string? action)
    {
        (Player me, Group group) = await HostAsync(id);
        if (playerId == me.Id)
        {
            throw new GameException(400, "notYourself");
        }

        switch (action)
        {
            case "accept":
                if (await db.ActivePlayers(id).CountAsync() >= Rules.MaxPlayers)
                {
                    throw new GameException(409, "groupFull");
                }

                await db.Players.Where(p => p.Id == playerId && p.GroupId == id && p.Status == PlayerStatus.Pending)
                    .ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PlayerStatus.Active));
                await db.TouchAsync(id, time.Now());
                break;
            case "remove":
                await members.TakeOutAsync(id, playerId, PlayerStatus.Removed);
                break;
            case "host":
                if (await db.Groups.Where(g => g.Id == id && g.HostId == me.Id
                            && db.Players.Any(p => p.Id == playerId && p.GroupId == id && p.Status == PlayerStatus.Active))
                        .ExecuteUpdateAsync(set => set.SetProperty(g => g.HostId, playerId)) == 0)
                {
                    throw new GameException(409, "notPlaying");
                }

                await db.TouchAsync(id, time.Now());
                notifier.Only(group, playerId, "madeHost", new() { ["name"] = me.Name }, $"{id}:spelleider");
                break;
            default:
                throw new GameException(400, "unknownAction");
        }
    }

    public async Task SetPushAsync(string id, JsonObject? subscription)
    {
        (Player me, _) = await MemberAsync(id);
        if (subscription is not null && !push.IsValid(subscription))
        {
            throw new GameException(400, "noPush");
        }

        if (subscription is not null)
        {
            subscription["lang"] = caller.Language;
        }

        string? stored = subscription?.ToJsonString(Json);
        await db.Players.Where(p => p.Id == me.Id).ExecuteUpdateAsync(set => set.SetProperty(p => p.Push, stored));
    }

    /// <summary>Andere taal gekozen: ook de meldingen die al aanstaan.</summary>
    public async Task SetLanguageAsync()
    {
        string owner = await accounts.IdentityAsync();
        await db.Database.ExecuteSqlAsync($"UPDATE players SET push = json_set(push, '$.lang', {caller.Language}) WHERE token_hash = {owner} AND push IS NOT NULL");
    }

    /// <summary>Opnieuw beginnen: iedereen op 0. Gewonnen spellen blijven staan en een lopend onderwerp gaat mee naar het nieuwe spel.</summary>
    /// <summary>De spelleider maakt een nieuwe uitnodigingslink; de oude werkt dan niet meer.</summary>
    public async Task ResetInviteAsync(string id)
    {
        await HostAsync(id);
        string code = NewInvite();
        await db.Groups.Where(g => g.Id == id)
            .ExecuteUpdateAsync(set => set.SetProperty(g => g.Invite, code).SetProperty(g => g.LinkReset, true));
    }

    private static string NewInvite() => System.Security.Cryptography.RandomNumberGenerator.GetHexString(16, true);

    public async Task RestartAsync(string id)
    {
        (Player me, Group group) = await HostAsync(id);
        await db.AtomicAsync(async () =>
        {
            await db.Players.Where(p => p.GroupId == id).ExecuteUpdateAsync(set => set.SetProperty(p => p.Score, 0));
            await db.Groups.Where(g => g.Id == id).ExecuteUpdateAsync(set => set.SetProperty(g => g.Game, g => g.Game + 1).SetProperty(g => g.ChampionId, (string?)null));
            int game = await db.Groups.Where(g => g.Id == id).Select(g => g.Game).FirstAsync();
            return await db.Words.Where(w => w.GroupId == id && w.Status == WordStatus.Open).ExecuteUpdateAsync(set => set.SetProperty(w => w.Game, game));
        });
        await db.TouchAsync(id, time.Now());
        notifier.Except(group, [me.Id], "restarted", new() { ["name"] = me.Name }, $"{id}:spel");
    }

    public async Task DeleteAsync(string id)
    {
        await HostAsync(id);
        await cleanup.DeleteGroupAsync(id);
    }
}
