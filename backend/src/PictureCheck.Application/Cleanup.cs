using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Abstractions;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

public sealed class Cleanup(GameDb db, IPhotoStore photos)
{
    public async Task DeleteGroupAsync(string id)
    {
        List<string> files = await db.Photos.Where(p => p.GroupId == id).Select(p => p.Id).ToListAsync();
        await db.AtomicAsync(async () =>
        {
            IQueryable<string> ofGroup = db.Photos.Where(p => p.GroupId == id).Select(p => p.Id);
            IQueryable<string> words = db.Words.Where(w => w.GroupId == id).Select(w => w.Id);
            await db.Votes.Where(v => ofGroup.Contains(v.PhotoId)).ExecuteDeleteAsync();
            await db.Reports.Where(r => ofGroup.Contains(r.PhotoId)).ExecuteDeleteAsync();
            await db.Verdicts.Where(v => ofGroup.Contains(v.PhotoId)).ExecuteDeleteAsync();
            await db.Photos.Where(p => p.GroupId == id).ExecuteDeleteAsync();
            await db.Comments.Where(c => c.GroupId == id).ExecuteDeleteAsync();
            await db.ChooserPoints.Where(c => words.Contains(c.WordId)).ExecuteDeleteAsync();
            await db.Refusals.Where(r => words.Contains(r.WordId)).ExecuteDeleteAsync();
            await db.Words.Where(w => w.GroupId == id).ExecuteDeleteAsync();
            await db.Outbox.Where(o => o.GroupId == id).ExecuteDeleteAsync();
            await db.Players.Where(p => p.GroupId == id).ExecuteDeleteAsync();
            await db.Groups.Where(g => g.Id == id).ExecuteDeleteAsync();
            return true;
        });
        photos.Delete(files);
    }

    public async Task RunAsync(long now)
    {
        long idle = now - Rules.IdleGroupLifetime, empty = now - Rules.EmptyGroupLifetime;
        List<string> stale = await db.Groups
            .Where(g => g.Active < idle || (g.Active < empty && db.Players.Count(p => p.GroupId == g.Id && p.Status == PlayerStatus.Active) < 2))
            .Select(g => g.Id).Take(5).ToListAsync();
        foreach (string id in stale)
        {
            await DeleteGroupAsync(id);
        }

        long expired = now - Rules.PhotoLifetime;
        List<string> old = await db.Photos
            .Where(p => p.Created < expired && p.Status != PhotoStatus.Pending && p.Status != PhotoStatus.Gone)
            .Select(p => p.Id).Take(20).ToListAsync();
        if (old.Count > 0)
        {
            photos.Delete(old);
            await db.Photos.Where(p => old.Contains(p.Id)).ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PhotoStatus.Gone));
        }

        // Een account houdt zijn naam, ook zonder groepen. Van een toestel zonder groepen blijft er niets bewaard.
        await db.Names.Where(n => !n.Owner.StartsWith("account:") && !db.Players.Any(p => p.TokenHash == n.Owner)).ExecuteDeleteAsync();
        long codes = now - Rules.CodeLifetime;
        await db.Codes.Where(c => c.Sent < codes).ExecuteDeleteAsync();
        long requests = now - Rules.CodeRequestLifetime;
        await db.CodeRequests.Where(c => c.At < requests).ExecuteDeleteAsync();
        string day = DateTimeOffset.FromUnixTimeMilliseconds(now - Rules.Day).ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
        await db.Database.ExecuteSqlAsync($"DELETE FROM limits WHERE day < {day}");
    }
}
