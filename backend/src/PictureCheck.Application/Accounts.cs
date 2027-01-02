using System.Globalization;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using PictureCheck.Application.Abstractions;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Optionele accounts: inloggen met een wachtwoord. Een code per e-mail is er voor het eerste wachtwoord en om het te vervangen.</summary>
public sealed partial class Accounts(GameDb db, Caller caller, Guard guard, Members members, Names names, Passwords passwords, IMailSender mail, IAdminList admins, TimeProvider time, ILogger<Accounts> log)
{
    /// <summary>Elk toestel heeft een eigen geheim token.</summary>
    public string Device => caller.DeviceHash ?? throw new GameException(401, "unknownPlayer");

    public Task<Account?> CurrentAsync()
    {
        string device = Device;
        return db.Sessions.Where(s => s.TokenHash == device).Join(db.Accounts, s => s.AccountId, a => a.Id, (_, a) => a).FirstOrDefaultAsync();
    }

    /// <summary>Waar de spelers van dit toestel onder staan: het account als je bent ingelogd, anders het toestel zelf.</summary>
    public async Task<string> IdentityAsync() => await CurrentAsync() is { } account ? Owner(account.Id) : Device;

    /// <summary>Beheer kan alleen vanaf het eigen netwerk, met een account waarvan het adres op de lijst staat.</summary>
    public async Task<bool> IsAdminAsync() =>
        caller.AtHome && caller.DeviceHash is not null && await CurrentAsync() is { } account && await admins.HasAsync(account.Email);

    public async Task RenameAsync(string? input)
    {
        string name = Names.Valid(input);
        await names.SetAsync(await IdentityAsync(), name);
    }

    public async Task SendCodeAsync(string? input)
    {
        if (!mail.Enabled)
        {
            throw new GameException(404, "notFound");
        }

        if (await CurrentAsync() is not null)
        {
            throw new GameException(409, "loggedIn");
        }

        string email = Address(input), device = Device;
        long now = time.Now();
        // Eerst noteren, zodat ook een geweigerde aanvraag in Beheer staat.
        CodeRequest request = new() { Id = Input.NewId(), Email = email, At = now, Result = "refused", Version = caller.AppVersion };
        await db.TryInsertAsync(request);
        await db.Database.ExecuteSqlAsync(
            $"DELETE FROM code_requests WHERE id NOT IN (SELECT id FROM code_requests ORDER BY at DESC, rowid DESC LIMIT {Rules.CodeRequestsKept})");
        LoginCode? last = await db.Codes.FirstOrDefaultAsync(c => c.Email == email && c.TokenHash == device);
        if (last is not null && now - last.Sent < Rules.CodeWait)
        {
            throw new GameException(429, "codeWait");
        }

        await guard.LimitAsync($"mail:{await guard.IpKeyAsync()}", Rules.MailPerIp, "mailLimit");
        await guard.LimitAsync($"mail:{Input.Hash(email)}", Rules.MailPerAddress, "mailLimit");
        await guard.LimitAsync("mail:all", Rules.MailGlobal, "mailLimit");
        string code = RandomNumberGenerator.GetInt32(1_000_000).ToString("D6", CultureInfo.InvariantCulture);
        // De code hoort bij dit toestel: wie hem ergens anders invult, komt er niet in.
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO codes (email, token_hash, code_hash, sent) VALUES ({email}, {device}, {HashCode(code, email, device)}, {now})
            ON CONFLICT (email, token_hash) DO UPDATE SET code_hash = excluded.code_hash, sent = excluded.sent, tries = 0
            """);
        Dictionary<string, object?> values = new() { ["code"] = code };
        try
        {
            await mail.SendAsync(email, Texts.Translate(caller.Language, "mail.subject", values), Texts.Translate(caller.Language, "mail.text", values));
        }
        catch (Exception e)
        {
            log.LogError("Inlogcode niet verstuurd: {Reason}", e.Message);
            await db.Codes.Where(c => c.Email == email && c.TokenHash == device).ExecuteDeleteAsync();
            await SetResultAsync(request.Id, "failed");
            throw new GameException(502, "mailFailed");
        }

        await SetResultAsync(request.Id, "sent");
    }

    /// <summary>Is de laatste code van dit toestel voor dit adres door de mailprovider geweigerd?</summary>
    public async Task<bool> IsMailRefusedAsync(string? address)
    {
        string email = Address(address), device = Device;
        LoginCode? code = await db.Codes.FirstOrDefaultAsync(c => c.Email == email && c.TokenHash == device);
        return code is not null && await db.CodeRequests.AnyAsync(c => c.Email == email && c.At == code.Sent && c.Result == "bounced");
    }

    /// <summary>De mailserver meldt dat de laatste code aan dit adres niet is bezorgd.</summary>
    public async Task MailRefusedAsync(string? address)
    {
        string email = (address ?? "").Trim().ToLowerInvariant();
        long since = time.Now() - Rules.Day;
        await db.Database.ExecuteSqlAsync($"""
            UPDATE code_requests SET result = 'bounced'
            WHERE id = (SELECT id FROM code_requests WHERE email = {email} AND result = 'sent' AND at > {since} ORDER BY at DESC LIMIT 1)
            """);
    }

    /// <summary>Logt in met een wachtwoord. Geeft de namen terug van groepen waar dit toestel dubbel meedeed.</summary>
    public async Task<List<string>> LoginAsync(string? address, string? password)
    {
        if (await CurrentAsync() is not null)
        {
            throw new GameException(409, "loggedIn");
        }

        string email = Address(address), device = Device;
        await guard.LimitAsync($"password:{await guard.IpKeyAsync()}", Rules.PasswordPerIp, "passwordLimit");
        await guard.LimitAsync($"password:{Input.Hash(email)}", Rules.PasswordPerAddress, "passwordLimit");
        string? account = await db.Accounts.Where(a => a.Email == email).Select(a => a.Id).FirstOrDefaultAsync();
        return await passwords.MatchesAsync(account, password) ? await EnterAsync(account!, device) : throw new GameException(400, "passwordWrong");
    }

    /// <summary>Controleert de code, bewaart het nieuwe wachtwoord en logt in. Geeft de namen terug van groepen waar dit toestel dubbel meedeed.</summary>
    public async Task<List<string>> VerifyAsync(string? address, string? input, string? password)
    {
        if (await CurrentAsync() is not null)
        {
            throw new GameException(409, "loggedIn");
        }

        string email = Address(address), device = Device, chosen = Passwords.Valid(password); // een te kort wachtwoord kost geen poging
        long now = time.Now();
        List<string> row = await db.Database.SqlQuery<string>($"""
            UPDATE codes SET tries = tries + 1
            WHERE email = {email} AND token_hash = {device} AND sent > {now - Rules.CodeLifetime} AND tries < {Rules.CodeTries}
            RETURNING code_hash AS Value
            """).ToListAsync();
        if (row.Count == 0)
        {
            throw new GameException(400, "codeExpired");
        }

        string expected = row[0];
        if (expected != HashCode(Spaces().Replace(input ?? "", ""), email, device))
        {
            throw new GameException(400, "codeWrong");
        }

        if (await db.Codes.Where(c => c.Email == email && c.TokenHash == device && c.CodeHash == expected).ExecuteDeleteAsync() == 0)
        {
            throw new GameException(400, "codeExpired"); // net al gebruikt
        }

        await db.Database.ExecuteSqlAsync($"""
            UPDATE code_requests SET result = 'used'
            WHERE id = (SELECT id FROM code_requests WHERE email = {email} AND result = 'sent' ORDER BY at DESC LIMIT 1)
            """);
        await db.Database.ExecuteSqlAsync($"INSERT INTO accounts (id, email, created) VALUES ({Input.NewId()}, {email}, {now}) ON CONFLICT (email) DO NOTHING");
        string account = await db.Accounts.Where(a => a.Email == email).Select(a => a.Id).FirstAsync();
        if (await passwords.SetAsync(account, chosen))
        {
            // Wie zijn wachtwoord vervangt, logt daarmee alle andere toestellen uit.
            await db.Sessions.Where(s => s.AccountId == account).ExecuteDeleteAsync();
        }

        return await EnterAsync(account, device);
    }

    private Task SetResultAsync(string request, string result) =>
        db.CodeRequests.Where(c => c.Id == request).ExecuteUpdateAsync(set => set.SetProperty(c => c.Result, result));

    private async Task<List<string>> EnterAsync(string account, string device)
    {
        string owner = Owner(account);
        string? name = await names.OfAsync(owner) ?? await names.OfAsync(device);
        List<string> dropped = await LinkAsync(account, device, time.Now());
        await db.Names.Where(n => n.Owner == device).ExecuteDeleteAsync();
        if (name is not null)
        {
            await names.SetAsync(owner, name);
        }

        return dropped;
    }

    public async Task LogoutAsync(string? endpoint)
    {
        string owner = await IdentityAsync(), device = Device;
        // Dit toestel krijgt daarna geen meldingen meer, een ander toestel van hetzelfde account nog wel.
        if (!string.IsNullOrEmpty(endpoint))
        {
            await db.Database.ExecuteSqlAsync($"UPDATE players SET push = NULL WHERE token_hash = {owner} AND json_extract(push, '$.endpoint') = {endpoint}");
        }

        await db.Sessions.Where(s => s.TokenHash == device).ExecuteDeleteAsync();
    }

    /// <summary>Wist het e-mailadres en verlaat alle groepen. Foto's en reacties blijven van een speler zonder naam.</summary>
    public async Task DeleteAsync()
    {
        Account account = await CurrentAsync() ?? throw new GameException(401, "unknownPlayer");
        string owner = Owner(account.Id);
        foreach (Player player in await db.Players.Where(p => p.TokenHash == owner).ToListAsync())
        {
            if (player.Status == PlayerStatus.Active)
            {
                await members.LeaveAsync(await db.Groups.FirstAsync(g => g.Id == player.GroupId), player);
            }

            await db.Players.Where(p => p.Id == player.Id).ExecuteUpdateAsync(set => set
                .SetProperty(p => p.Name, "👤").SetProperty(p => p.Push, (string?)null).SetProperty(p => p.TokenHash, Retired(player.Id))
                .SetProperty(p => p.Status, p => p.Status == PlayerStatus.Pending ? PlayerStatus.Left : p.Status));
        }

        await db.AtomicAsync(async () =>
        {
            await db.Codes.Where(c => c.Email == account.Email).ExecuteDeleteAsync();
            await db.CodeRequests.Where(c => c.Email == account.Email).ExecuteDeleteAsync();
            await db.Sessions.Where(s => s.AccountId == account.Id).ExecuteDeleteAsync();
            await db.Names.Where(n => n.Owner == owner).ExecuteDeleteAsync();
            await db.Passwords.Where(p => p.AccountId == account.Id).ExecuteDeleteAsync();
            return await db.Accounts.Where(a => a.Id == account.Id).ExecuteDeleteAsync();
        });
    }

    // Zet de spelers van dit toestel onder het account.
    private async Task<List<string>> LinkAsync(string accountId, string device, long now)
    {
        string owner = Owner(accountId);
        Dictionary<string, Player> existing = await db.Players.Where(p => p.TokenHash == owner).ToDictionaryAsync(p => p.GroupId);
        List<string> dropped = [];
        foreach (Player mine in await db.Players.Where(p => p.TokenHash == device).ToListAsync())
        {
            if (!existing.TryGetValue(mine.GroupId, out Player? other))
            {
                await SetOwnerAsync(mine.Id, owner);
            }
            else if (other.Status != PlayerStatus.Active && mine.Status == PlayerStatus.Active)
            {
                await db.AtomicAsync(async () =>
                {
                    await SetOwnerAsync(other.Id, Retired(other.Id));
                    await CancelRequestAsync(other.Id);
                    return await SetOwnerAsync(mine.Id, owner);
                });
            }
            else
            {
                // Twee keer in dezelfde groep: de speler van het account gaat door en neemt de taken over.
                if (mine.Status == PlayerStatus.Active)
                {
                    await db.AtomicAsync(async () =>
                    {
                        await db.Groups.Where(g => g.Id == mine.GroupId && g.HostId == mine.Id).ExecuteUpdateAsync(set => set.SetProperty(g => g.HostId, other.Id));
                        return await db.Groups.Where(g => g.Id == mine.GroupId && g.PickerId == mine.Id).ExecuteUpdateAsync(set => set.SetProperty(g => g.PickerId, other.Id));
                    });
                    await members.TakeOutAsync(mine.GroupId, mine.Id, PlayerStatus.Left);
                    dropped.Add(await db.Groups.Where(g => g.Id == mine.GroupId).Select(g => g.Name).FirstAsync());
                }

                await CancelRequestAsync(mine.Id);
                await SetOwnerAsync(mine.Id, Retired(mine.Id));
            }
        }

        await db.TryInsertAsync(new Session { TokenHash = device, AccountId = accountId, Created = now });
        return dropped;
    }

    private Task<int> SetOwnerAsync(string playerId, string owner) =>
        db.Players.Where(p => p.Id == playerId).ExecuteUpdateAsync(set => set.SetProperty(p => p.TokenHash, owner));

    private Task<int> CancelRequestAsync(string playerId) =>
        db.Players.Where(p => p.Id == playerId && p.Status == PlayerStatus.Pending).ExecuteUpdateAsync(set => set.SetProperty(p => p.Status, PlayerStatus.Left));

    public static string Owner(string accountId) => $"account:{accountId}";

    private static string Retired(string playerId) => $"oud:{playerId}";

    private static string HashCode(string code, string email, string device) => Input.Hash($"{code}:{email}:{device}");

    private static string Address(string? value)
    {
        string email = Input.Clean(value, 254, "email").ToLowerInvariant();
        return EmailAddress().IsMatch(email) ? email : throw new GameException(400, "badEmail");
    }

    [GeneratedRegex(@"^[^\s@<>,;:""()[\]\\]+@[a-z0-9.-]+\.[a-z]{2,}\z")]
    private static partial Regex EmailAddress();

    [GeneratedRegex(@"\s")]
    private static partial Regex Spaces();
}
