using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Spelers die een groep verlaten.</summary>
public sealed class Members(GameDb db, GameFlow flow, Notifier notifier, Cleanup cleanup, TimeProvider time)
{
    /// <summary>Haalt een speler uit de groep. Is het de spelleider, dan neemt de langst deelnemende speler het over.</summary>
    public async Task TakeOutAsync(string groupId, string playerId, string status)
    {
        long now = time.Now();
        await db.AtomicAsync(async () =>
        {
            await db.Players.Where(p => p.Id == playerId && p.GroupId == groupId).ExecuteUpdateAsync(set => set
                .SetProperty(p => p.Status, status).SetProperty(p => p.Push, (string?)null));
            await db.Photos.Where(p => p.PlayerId == playerId && p.GroupId == groupId && (p.Status == PhotoStatus.Pending || p.Status == PhotoStatus.Held))
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PhotoStatus.Late));
            string? heir = await db.ActivePlayers(groupId).OrderBy(p => p.Joined).ThenBy(p => p.RowId).Select(p => p.Id).FirstOrDefaultAsync();
            if (heir is not null)
            {
                await db.Groups.Where(g => g.Id == groupId && g.HostId == playerId).ExecuteUpdateAsync(set => set.SetProperty(g => g.HostId, heir));
            }

            await db.Groups.Where(g => g.Id == groupId && g.PickerId == playerId).ExecuteUpdateAsync(set => set
                .SetProperty(g => g.PickerId, g => g.HostId).SetProperty(g => g.PickerSince, now).SetProperty(g => g.PickerOpen, false));
            return true;
        });
        await flow.TickAsync(groupId); // met minder spelers zijn er minder stemmen nodig
    }

    /// <summary>Een speler vertrekt zelf. De laatste ruimt de groep op.</summary>
    public async Task LeaveAsync(Group group, Player me)
    {
        await TakeOutAsync(group.Id, me.Id, PlayerStatus.Left);
        if (!await db.ActivePlayers(group.Id).AnyAsync())
        {
            await cleanup.DeleteGroupAsync(group.Id);
            return;
        }

        await db.TouchAsync(group.Id, time.Now());
        string host = await db.Groups.Where(g => g.Id == group.Id).Select(g => g.HostId).FirstAsync();
        if (host != group.HostId)
        {
            notifier.Only(group, host, "hostLeft", new() { ["name"] = me.Name }, $"{group.Id}:spelleider");
        }
    }
}
