using PictureCheck.Application.Abstractions;

namespace PictureCheck.Infrastructure;

/// <summary>De e-mailadressen van beheerders, één per regel. Een wijziging geldt meteen, zonder herstart.</summary>
public sealed class AdminFile(string path) : IAdminList
{
    public async Task<bool> HasAsync(string email)
    {
        try
        {
            return (await File.ReadAllLinesAsync(path)).Any(line => line.Trim().Equals(email, StringComparison.OrdinalIgnoreCase));
        }
        catch (IOException)
        {
            return false; // geen bestand, geen beheerder
        }
    }
}
