using System.Globalization;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Application;

/// <summary>Wachtwoorden van accounts, alleen gehasht bewaard (PBKDF2): "rondes.zout.hash".</summary>
public sealed class Passwords(GameDb db)
{
    private const int Rounds = 600_000, Size = 32;

    // Zonder account of wachtwoord wordt er net zo lang gerekend, zodat niemand ziet welke adressen een account hebben.
    private static readonly string Nobody = Hash(Convert.ToHexString(RandomNumberGenerator.GetBytes(Size)));

    public static string Valid(string? password) => password switch
    {
        null or { Length: < Rules.MinPassword } => throw new GameException(400, "passwordShort", new() { ["min"] = Rules.MinPassword }),
        { Length: > Rules.MaxPassword } => throw new GameException(400, "tooLong", new() { ["max"] = Rules.MaxPassword }),
        _ => password,
    };

    public async Task<bool> MatchesAsync(string? accountId, string? password)
    {
        string? stored = await db.Passwords.Where(p => p.AccountId == accountId).Select(p => p.Hash).FirstOrDefaultAsync();
        bool same = password is { Length: <= Rules.MaxPassword } && Check(password, stored ?? Nobody);
        return same && stored is not null;
    }

    /// <summary>Geeft terug of dit een ander wachtwoord vervangt.</summary>
    public async Task<bool> SetAsync(string accountId, string password)
    {
        string? stored = await db.Passwords.Where(p => p.AccountId == accountId).Select(p => p.Hash).FirstOrDefaultAsync();
        if (stored is not null && Check(password, stored))
        {
            return false;
        }

        string hash = Hash(password);
        await db.Database.ExecuteSqlAsync($"INSERT INTO passwords (account_id, hash) VALUES ({accountId}, {hash}) ON CONFLICT (account_id) DO UPDATE SET hash = excluded.hash");
        return stored is not null;
    }

    private static string Hash(string password)
    {
        byte[] salt = RandomNumberGenerator.GetBytes(16);
        return $"{Rounds}.{Convert.ToBase64String(salt)}.{Convert.ToBase64String(Derive(password, salt, Rounds))}";
    }

    private static bool Check(string password, string stored)
    {
        string[] parts = stored.Split('.');
        return CryptographicOperations.FixedTimeEquals(
            Derive(password, Convert.FromBase64String(parts[1]), int.Parse(parts[0], CultureInfo.InvariantCulture)), Convert.FromBase64String(parts[2]));
    }

    private static byte[] Derive(string password, byte[] salt, int rounds) => Rfc2898DeriveBytes.Pbkdf2(password, salt, rounds, HashAlgorithmName.SHA256, Size);
}
