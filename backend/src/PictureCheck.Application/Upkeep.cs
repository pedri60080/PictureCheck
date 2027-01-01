using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Draait elke 5 minuten: automatische goedkeuring, vervallen onderwerpen, wachtende meldingen en opruimen.</summary>
public sealed class Upkeep(GameDb db, GameFlow flow, PushDelivery push, Cleanup cleanup, TimeProvider time)
{
    public async Task RunAsync()
    {
        long now = time.Now(), review = now - Rules.AutoApproveAfter, choice = now - Rules.PickTimeout;
        List<string> due = await db.Words.Where(w => w.Status == WordStatus.Open && (w.Expires <= now
                || db.Photos.Any(p => p.WordId == w.Id && p.Status == PhotoStatus.Pending && p.ReviewAt <= review)))
            .Select(w => w.GroupId).Take(50).ToListAsync();
        // En groepen waar wie aan de beurt is misschien te lang wacht.
        List<string> stalled = await db.Groups.Where(g => !g.PickerOpen && g.PickerSince <= choice
                && !db.Words.Any(w => w.GroupId == g.Id && w.Status == WordStatus.Open))
            .Select(g => g.Id).Take(50).ToListAsync();
        foreach (string id in due.Concat(stalled))
        {
            await flow.TickAsync(id);
        }

        await push.SendWaitingAsync(now);
        await cleanup.RunAsync(now);
    }
}
