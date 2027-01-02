using System.Text.RegularExpressions;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using PictureCheck.Domain;
using Group = PictureCheck.Domain.Group;

namespace PictureCheck.Application.Data;

public sealed partial class GameDb(DbContextOptions<GameDb> options) : DbContext(options)
{
    public DbSet<Group> Groups => Set<Group>();
    public DbSet<Player> Players => Set<Player>();
    public DbSet<Word> Words => Set<Word>();
    public DbSet<Photo> Photos => Set<Photo>();
    public DbSet<Vote> Votes => Set<Vote>();
    public DbSet<Report> Reports => Set<Report>();
    public DbSet<Refusal> Refusals => Set<Refusal>();
    public DbSet<ChooserPoints> ChooserPoints => Set<ChooserPoints>();
    public DbSet<Verdict> Verdicts => Set<Verdict>();
    public DbSet<Comment> Comments => Set<Comment>();
    public DbSet<CodeRequest> CodeRequests => Set<CodeRequest>();
    public DbSet<DisplayName> Names => Set<DisplayName>();
    public DbSet<Account> Accounts => Set<Account>();
    public DbSet<AccountPassword> Passwords => Set<AccountPassword>();
    public DbSet<Session> Sessions => Set<Session>();
    public DbSet<LoginCode> Codes => Set<LoginCode>();
    public DbSet<OutboxMessage> Outbox => Set<OutboxMessage>();

    /// <summary>Alles of niets, en niemand schrijft ertussendoor (BEGIN IMMEDIATE).</summary>
    public async Task<T> AtomicAsync<T>(Func<Task<T>> work)
    {
        await using IDbContextTransaction transaction = await Database.BeginTransactionAsync();
        T result = await work();
        await transaction.CommitAsync();
        return result;
    }

    /// <summary>Voegt een rij toe; false als die botst met een unieke sleutel.</summary>
    public async Task<bool> TryInsertAsync<T>(T row) where T : class
    {
        Add(row);
        try
        {
            await SaveChangesAsync();
            return true;
        }
        catch (DbUpdateException e) when (e.InnerException is SqliteException { SqliteErrorCode: 19 })
        {
            return false;
        }
        finally
        {
            ChangeTracker.Clear();
        }
    }

    public IQueryable<Player> ActivePlayers(string groupId) =>
        Players.Where(p => p.GroupId == groupId && p.Status == PlayerStatus.Active);

    /// <summary>Wie meetelt voor het aantal benodigde stemmen: spelers met een account, en gasten die pas nog keken.</summary>
    public IQueryable<Player> Voters(string groupId, long now) =>
        ActivePlayers(groupId).Where(p => p.TokenHash.StartsWith("account:") || p.Seen > now - Rules.GuestIdle);

    public Task<Word?> CurrentWordAsync(string groupId) =>
        Words.Where(w => w.GroupId == groupId).OrderByDescending(w => w.Created).ThenByDescending(w => w.RowId).FirstOrDefaultAsync();

    public Task<List<Photo>> PendingPhotosAsync(string wordId) =>
        Photos.Where(p => p.WordId == wordId && p.Status == PhotoStatus.Pending).OrderBy(p => p.Created).ThenBy(p => p.RowId).ToListAsync();

    // Stemmen, afkeuringen en meldingen van verwijderde spelers tellen nooit mee.
    public Task<List<Vote>> VotesOnAsync(string photoId) =>
        Votes.Where(v => v.PhotoId == photoId && Players.Any(p => p.Id == v.PlayerId && p.Status == PlayerStatus.Active)).ToListAsync();

    public Task<List<string>> RefusalsOnAsync(string wordId) =>
        Refusals.Where(r => r.WordId == wordId && !r.Withdrawn && Players.Any(p => p.Id == r.PlayerId && p.Status == PlayerStatus.Active))
            .Select(r => r.PlayerId).ToListAsync();

    public Task<List<string>> ReportsOnAsync(string photoId) =>
        Reports.Where(r => r.PhotoId == photoId && Players.Any(p => p.Id == r.PlayerId && p.Status == PlayerStatus.Active))
            .Select(r => r.PlayerId).ToListAsync();

    public Task TouchAsync(string groupId, long now) =>
        Groups.Where(g => g.Id == groupId).ExecuteUpdateAsync(set => set.SetProperty(g => g.Active, now));

    /// <summary>Trekt Pinkies af; een score komt nooit onder 0.</summary>
    public Task TakePointsAsync(string playerId, int points) =>
        Players.Where(p => p.Id == playerId).ExecuteUpdateAsync(set => set.SetProperty(p => p.Score, p => p.Score > points ? p.Score - points : 0));

    public Task GivePointsAsync(string playerId, int points) =>
        Players.Where(p => p.Id == playerId).ExecuteUpdateAsync(set => set.SetProperty(p => p.Score, p => p.Score + points));

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<Group>().ToTable("groups");
        model.Entity<Player>().ToTable("players");
        model.Entity<Word>().ToTable("words").Property(w => w.Text).HasColumnName("word");
        model.Entity<Photo>().ToTable("photos");
        model.Entity<Vote>().ToTable("votes").HasKey(v => new { v.PhotoId, v.PlayerId });
        model.Entity<Report>().ToTable("reports").HasKey(r => new { r.PhotoId, r.PlayerId });
        model.Entity<Refusal>().ToTable("refusals").HasKey(r => new { r.WordId, r.PlayerId });
        model.Entity<ChooserPoints>().ToTable("chooser_points").HasKey(c => c.WordId);
        model.Entity<Verdict>().ToTable("verdicts").HasKey(v => v.PhotoId);
        model.Entity<Comment>().ToTable("comments");
        model.Entity<CodeRequest>().ToTable("code_requests");
        model.Entity<DisplayName>().ToTable("names").HasKey(n => n.Owner);
        model.Entity<Account>().ToTable("accounts");
        model.Entity<AccountPassword>().ToTable("passwords").HasKey(p => p.AccountId);
        model.Entity<Session>().ToTable("sessions").HasKey(s => s.TokenHash);
        model.Entity<LoginCode>().ToTable("codes").HasKey(c => new { c.Email, c.TokenHash });
        model.Entity<OutboxMessage>().ToTable("outbox").HasKey(o => new { o.PlayerId, o.Tag });

        foreach (var entity in model.Model.GetEntityTypes())
        {
            foreach (var property in entity.GetProperties())
            {
                if (property.Name == "RowId")
                {
                    property.SetColumnName("rowid"); // de volgorde van toevoegen, van SQLite zelf
                    property.ValueGenerated = Microsoft.EntityFrameworkCore.Metadata.ValueGenerated.OnAdd;
                }
                else if (property.Name != nameof(Word.Text) || entity.ClrType != typeof(Word))
                {
                    property.SetColumnName(WordStart().Replace(property.Name, "_$0").ToLowerInvariant());
                }
            }
        }
    }

    [GeneratedRegex("(?<!^)[A-Z]")]
    private static partial Regex WordStart();
}
