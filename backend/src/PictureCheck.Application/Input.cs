using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using PictureCheck.Domain;

namespace PictureCheck.Application;

public static partial class Input
{
    public static string NewId() => Guid.NewGuid().ToString();

    public static string Hash(string text) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(text)));

    /// <summary>Tekst van een speler zonder onzichtbare tekens en dubbele spaties.</summary>
    public static string Clean(string? value, int max, string field)
    {
        StringBuilder visible = new();
        foreach (Rune rune in (value ?? "").EnumerateRunes())
        {
            if (Rune.GetUnicodeCategory(rune) is not (System.Globalization.UnicodeCategory.Control or System.Globalization.UnicodeCategory.Format))
            {
                visible.Append(rune);
            }
        }

        string text = Spaces().Replace(visible.ToString().Trim(), " ");
        if (text.Length == 0)
        {
            throw new GameException(400, $"empty.{field}");
        }

        return text.Length <= max ? text : throw new GameException(400, "tooLong", new() { ["max"] = max });
    }

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();
}
