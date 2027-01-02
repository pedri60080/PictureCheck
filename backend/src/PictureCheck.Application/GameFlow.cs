using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Het spelverloop: beoordelen, punten toekennen en onderwerpen laten vervallen.</summary>
public sealed class GameFlow(GameDb db, Notifier notifier, TimeProvider time)
{
    /// <summary>Wat een foto waard is die op dit moment wordt ingestuurd.</summary>
    public static int Worth(Word word, long at, string zone) => Rules.PointsFor(PlayClock.PlayTime(word.Created, at, zone));

    /// <summary>Iedereen mag kiezen als het vorige onderwerp niets opleverde, of als wie aan de beurt is te lang wacht.</summary>
    public static bool AnyoneChooses(Word? last, Group group, long now) => last?.Status is WordStatus.Refused or WordStatus.Expired
        || PlayClock.PlayTime(group.PickerSince, now, group.Zone, Rules.PickTimeout) >= Rules.PickTimeout;

    /// <summary>Werkt de stand van een groep bij. Veilig om vaak en gelijktijdig aan te roepen.</summary>
    public async Task TickAsync(string groupId)
    {
        long now = time.Now();
        for (int i = 0; i < 40; i++)
        {
            Group? group = await db.Groups.FirstOrDefaultAsync(g => g.Id == groupId);
            if (group is null)
            {
                return;
            }

            Word? word = await db.CurrentWordAsync(groupId);
            if (word?.Status != WordStatus.Open)
            {
                await FinishGameAsync(group, now);
                await OpenChoiceAsync(groupId, word, now);
                return;
            }

            List<Photo> pending = await db.PendingPhotosAsync(word.Id);
            // Vertrekt er een speler of is iemand lang weg, dan kunnen de meldingen en stemmen die er al liggen ineens genoeg zijn.
            bool faked = false;
            foreach (Photo photo in pending)
            {
                faked |= await JudgeReportsAsync(group, photo);
            }

            if (faked)
            {
                continue;
            }

            if (pending.Count == 0)
            {
                if (now >= word.Expires)
                {
                    await ExpireAsync(group, word);
                }
                else if (PlayClock.PlayTime(word.Created, now, group.Zone) < Rules.RefuseWindow)
                {
                    // Na de eerste uren ligt het vast, ook als er met minder spelers ineens genoeg stemmen zijn.
                    await JudgeRefusalsAsync(group, word);
                }

                return;
            }

            if (!await JudgePhotoAsync(group, word, pending[0], now))
            {
                return;
            }
        }
    }

    /// <summary>Telt de meldingen en geeft minpunten zodra het er genoeg zijn (dan is het antwoord true).
    /// Punten die de foto al opleverde vervallen ook.</summary>
    public async Task<bool> JudgeReportsAsync(Group group, Photo photo)
    {
        int others = await db.Voters(group.Id, time.Now()).CountAsync(p => p.Id != photo.PlayerId);
        if ((await db.ReportsOnAsync(photo.Id)).Count < Rules.ReportsNeeded(others))
        {
            return false;
        }

        Word word = await db.Words.FirstAsync(w => w.Id == photo.WordId);
        bool won = photo.Status == PhotoStatus.Approved;
        int points = word.Points ?? 0;
        int penalty = Rules.PenaltyFor(won ? points : Worth(word, photo.Created, group.Zone));
        bool done = await db.AtomicAsync(async () =>
        {
            if (!await db.Photos.AnyAsync(p => p.Id == photo.Id && p.Status == photo.Status))
            {
                return false;
            }

            await db.TakePointsAsync(photo.PlayerId, penalty + (won ? points : 0));
            if (won)
            {
                await db.Words.Where(w => w.Id == word.Id).ExecuteUpdateAsync(set => set
                    .SetProperty(w => w.Status, WordStatus.Fake).SetProperty(w => w.Points, -penalty));
                // Het onderwerp is dan toch niet gehaald, dus ook de kiezer levert de punten weer in.
                if (await db.ChooserPoints.FirstOrDefaultAsync(c => c.WordId == word.Id) is { } bonus)
                {
                    await db.TakePointsAsync(word.ChosenBy, bonus.Points);
                    await db.ChooserPoints.Where(c => c.WordId == word.Id).ExecuteDeleteAsync();
                }
            }

            await SaveVerdictAsync(photo.Id);
            await SetStatusAsync(photo.Id, PhotoStatus.Fake);
            return true;
        });
        if (!done)
        {
            return false;
        }

        string faker = await NameOfAsync(photo.PlayerId);
        notifier.Except(group, [photo.PlayerId], "faked", new() { ["name"] = faker, ["word"] = word.Text, ["penalty"] = penalty });
        notifier.Only(group, photo.PlayerId, won ? "youFakedWon" : "youFaked", new() { ["word"] = word.Text, ["penalty"] = penalty });
        return true;
    }

    // Niemand haalde het. Straf voor de kiezer, maar niet als er niemand was om het onderwerp te raden.
    private async Task ExpireAsync(Group group, Word word)
    {
        (bool expired, bool punished) = await db.AtomicAsync(async () =>
        {
            if (!await IsUndecidedAsync(word.Id))
            {
                return (false, false);
            }

            bool punish = await db.ActivePlayers(group.Id).AnyAsync(p => p.Id != word.ChosenBy);
            if (punish)
            {
                await ChargeChooserAsync(word, Rules.TooHardPenalty);
            }

            await CloseWordAsync(group.Id, word.Id, WordStatus.Expired);
            return (true, punish);
        });
        if (!expired)
        {
            return;
        }

        Dictionary<string, object?> values = new() { ["word"] = word.Text, ["penalty"] = Rules.TooHardPenalty };
        notifier.Except(group, punished ? [word.ChosenBy] : [], "expired", values);
        if (punished)
        {
            notifier.Only(group, word.ChosenBy, "tooHard", values);
        }
    }

    // Genoeg afkeuringen: het onderwerp vervalt, de kiezer krijgt een kleine straf en iedereen mag een nieuw kiezen.
    private async Task JudgeRefusalsAsync(Group group, Word word)
    {
        int others = await db.Voters(group.Id, time.Now()).CountAsync(p => p.Id != word.ChosenBy);
        if ((await db.RefusalsOnAsync(word.Id)).Count < Rules.RefusalsNeeded(others))
        {
            return;
        }

        bool refused = await db.AtomicAsync(async () =>
        {
            if (!await IsUndecidedAsync(word.Id))
            {
                return false;
            }

            await ChargeChooserAsync(word, Rules.RefusedPenalty);
            await CloseWordAsync(group.Id, word.Id, WordStatus.Refused);
            return true;
        });
        if (!refused)
        {
            return;
        }

        notifier.Except(group, [word.ChosenBy], "refused", new() { ["word"] = word.Text });
        notifier.Only(group, word.ChosenBy, "refusedYours", new() { ["word"] = word.Text, ["penalty"] = Rules.RefusedPenalty });
    }

    /// <summary>Beoordeelt de foto die aan de beurt is. True als er iets veranderde en de groep opnieuw bekeken moet worden.</summary>
    private async Task<bool> JudgePhotoAsync(Group group, Word word, Photo photo, long now)
    {
        if (photo.ReviewAt is not long reviewAt)
        {
            int started = await db.Photos.Where(p => p.Id == photo.Id && p.ReviewAt == null)
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.ReviewAt, now));
            if (started > 0)
            {
                notifier.Except(group, [photo.PlayerId], "newPhoto", new() { ["word"] = word.Text });
            }

            return true;
        }

        List<Vote> votes = await db.VotesOnAsync(photo.Id);
        int voters = await db.Voters(group.Id, now).CountAsync(p => p.Id != photo.PlayerId);
        string? verdict = Rules.Verdict(votes.Count(v => v.Up), votes.Count(v => !v.Up), voters, PlayClock.PlayTime(reviewAt, now, group.Zone));
        if (verdict is null)
        {
            return false;
        }

        if (verdict == PhotoStatus.Rejected)
        {
            await RejectAsync(group, word, photo);
        }
        else
        {
            await ApproveAsync(group, word, photo, now);
        }

        return true;
    }

    private async Task RejectAsync(Group group, Word word, Photo photo)
    {
        bool done = await db.AtomicAsync(async () =>
        {
            if (!await IsPendingAsync(photo.Id))
            {
                return false;
            }

            await db.TakePointsAsync(photo.PlayerId, Rules.RejectedPenalty);
            await SaveVerdictAsync(photo.Id);
            await SetStatusAsync(photo.Id, PhotoStatus.Rejected);
            return true;
        });
        if (done)
        {
            notifier.Only(group, photo.PlayerId, "rejected", new() { ["word"] = word.Text, ["penalty"] = Rules.RejectedPenalty });
        }
    }

    private async Task ApproveAsync(Group group, Word word, Photo photo, long now)
    {
        int points = Worth(word, photo.Created, group.Zone), bonus = Rules.BonusFor(points);
        bool done = await db.AtomicAsync(async () =>
        {
            if (!await IsPendingAsync(photo.Id))
            {
                return false;
            }

            await db.GivePointsAsync(photo.PlayerId, points);
            await db.GivePointsAsync(word.ChosenBy, bonus);
            await SaveChooserPointsAsync(word.Id, bonus);
            await db.Words.Where(w => w.Id == word.Id).ExecuteUpdateAsync(set => set
                .SetProperty(w => w.Status, WordStatus.Won).SetProperty(w => w.WinnerId, photo.PlayerId).SetProperty(w => w.Points, points));
            await db.Groups.Where(g => g.Id == group.Id).ExecuteUpdateAsync(set => set
                .SetProperty(g => g.PickerId, photo.PlayerId).SetProperty(g => g.PickerSince, now).SetProperty(g => g.PickerOpen, false));
            await SaveVerdictAsync(photo.Id);
            await SetStatusAsync(photo.Id, PhotoStatus.Approved);
            await db.Photos.Where(p => p.WordId == word.Id && (p.Status == PhotoStatus.Pending || p.Status == PhotoStatus.Held))
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PhotoStatus.Late));
            return true;
        });
        if (!done)
        {
            return;
        }

        string winner = await NameOfAsync(photo.PlayerId);
        notifier.Except(group, [photo.PlayerId, word.ChosenBy], "won", new() { ["name"] = winner, ["word"] = word.Text, ["points"] = points });
        notifier.Only(group, word.ChosenBy, "wonYours", new() { ["name"] = winner, ["word"] = word.Text, ["bonus"] = bonus });
        notifier.Only(group, photo.PlayerId, "youWon", new() { ["points"] = points });
    }

    // Heeft iemand genoeg Pinkies, dan is het spel uit: een beker erbij en iedereen weer op 0.
    // Komen er twee tegelijk over de grens, dan wint de hoogste, en bij gelijke stand de fotograaf (die is nu aan de beurt).
    private async Task FinishGameAsync(Group group, long now)
    {
        Player? top = await db.ActivePlayers(group.Id).Where(p => p.Score >= Rules.Goal)
            .OrderByDescending(p => p.Score).ThenByDescending(p => p.Id == group.PickerId).FirstOrDefaultAsync();
        if (top is null)
        {
            return;
        }

        bool done = await db.AtomicAsync(async () =>
        {
            if (!await db.Groups.AnyAsync(g => g.Id == group.Id && g.Game == group.Game))
            {
                return false;
            }

            await db.Players.Where(p => p.Id == top.Id).ExecuteUpdateAsync(set => set.SetProperty(p => p.Wins, p => p.Wins + 1));
            await db.Players.Where(p => p.GroupId == group.Id).ExecuteUpdateAsync(set => set.SetProperty(p => p.Score, 0));
            await db.Groups.Where(g => g.Id == group.Id).ExecuteUpdateAsync(set => set
                .SetProperty(g => g.Game, g => g.Game + 1).SetProperty(g => g.ChampionId, top.Id).SetProperty(g => g.ChampionScore, top.Score)
                .SetProperty(g => g.PickerId, top.Id).SetProperty(g => g.PickerSince, now).SetProperty(g => g.PickerOpen, false));
            return true;
        });
        if (!done)
        {
            return;
        }

        string tag = $"{group.Id}:spel";
        notifier.Except(group, [top.Id], "gameWon", new() { ["name"] = top.Name, ["points"] = top.Score }, tag);
        notifier.Only(group, top.Id, "youWonGame", new() { ["points"] = top.Score }, tag);
    }

    // Kiest wie aan de beurt is niet op tijd, dan krijgt de rest een keer bericht dat iedereen mag.
    private async Task OpenChoiceAsync(string groupId, Word? word, long now)
    {
        Group? group = await db.Groups.FirstOrDefaultAsync(g => g.Id == groupId);
        if (group is null || group.PickerOpen || !AnyoneChooses(word, group, now))
        {
            return;
        }

        int opened = await db.Groups.Where(g => g.Id == groupId && !g.PickerOpen).ExecuteUpdateAsync(set => set.SetProperty(g => g.PickerOpen, true));
        bool known = word?.Status is WordStatus.Refused or WordStatus.Expired; // dat stond al in de melding over dat onderwerp
        if (opened > 0 && !known)
        {
            notifier.Except(group, [group.PickerId], "anyone", []);
        }
    }

    private Task<bool> IsPendingAsync(string photoId) => db.Photos.AnyAsync(p => p.Id == photoId && p.Status == PhotoStatus.Pending);

    private async Task<bool> IsUndecidedAsync(string wordId) =>
        await db.Words.AnyAsync(w => w.Id == wordId && w.Status == WordStatus.Open)
        && !await db.Photos.AnyAsync(p => p.WordId == wordId && p.Status == PhotoStatus.Pending);

    private async Task ChargeChooserAsync(Word word, int penalty)
    {
        await db.TakePointsAsync(word.ChosenBy, penalty);
        await SaveChooserPointsAsync(word.Id, -penalty);
    }

    private async Task CloseWordAsync(string groupId, string wordId, string status)
    {
        await db.Words.Where(w => w.Id == wordId).ExecuteUpdateAsync(set => set.SetProperty(w => w.Status, status));
        // Wie te lang wacht met insturen, is te laat.
        await db.Photos.Where(p => p.WordId == wordId && p.Status == PhotoStatus.Held)
            .ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PhotoStatus.Late));
        // De melding over het onderwerp zegt al dat iedereen mag kiezen.
        await db.Groups.Where(g => g.Id == groupId).ExecuteUpdateAsync(set => set.SetProperty(g => g.PickerOpen, true));
    }

    private Task SetStatusAsync(string photoId, string status) =>
        db.Photos.Where(p => p.Id == photoId).ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, status));

    private Task SaveVerdictAsync(string photoId) =>
        db.Database.ExecuteSqlAsync($"INSERT OR REPLACE INTO verdicts (photo_id, at) VALUES ({photoId}, {time.Now()})");

    private Task SaveChooserPointsAsync(string wordId, int points) =>
        db.Database.ExecuteSqlAsync($"INSERT OR IGNORE INTO chooser_points (word_id, points) VALUES ({wordId}, {points})");

    private Task<string> NameOfAsync(string playerId) => db.Players.Where(p => p.Id == playerId).Select(p => p.Name).FirstAsync();
}
