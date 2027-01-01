using System.Globalization;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace PictureCheck.Application;

/// <summary>Teksten die de server maakt: foutmeldingen in de taal van het verzoek, pushberichten in die van de ontvanger.
/// Woorden, namen en reacties van spelers worden nooit vertaald.</summary>
public static partial class Texts
{
    public const string DefaultLanguage = "nl";

    public static readonly IReadOnlyDictionary<string, Dictionary<string, string>> Tables =
        new[] { "nl", "en", "de", "fr", "es", "ro" }.ToDictionary(language => language, Load);

    public static string ValidLanguage(string? language) => language is not null && Tables.ContainsKey(language) ? language : DefaultLanguage;

    public static string Translate(string? language, string key, IReadOnlyDictionary<string, object?>? values = null)
    {
        string code = ValidLanguage(language);
        // In één keer invullen, zodat {{…}} in een naam of woord nooit als plek wordt gezien. Zelfde regel als in de schermen.
        return Slot().Replace(Tables[code].GetValueOrDefault(key, key), match =>
        {
            object? value = values?.GetValueOrDefault(match.Groups[1].Value);
            long? number = value switch { int i => i, long l => l, JsonElement { ValueKind: JsonValueKind.Number } e => e.GetInt64(), _ => null };
            string text = number?.ToString(CultureInfo.InvariantCulture) ?? value?.ToString() ?? "";
            // Roemeens zet "de" tussen een getal en het woord erna, behalve als het getal op 1 tot en met 19 eindigt: 5 Pinkies, 20 de Pinkies.
            bool dropDe = code == "ro" && match.Groups[2].Success && number is long n && (n == 0 || Math.Abs(n) % 100 is > 0 and < 20);
            return text + (dropDe ? " " : match.Groups[2].Value);
        });
    }

    [GeneratedRegex(@"\{\{(\w+)\}\}( de )?")]
    private static partial Regex Slot();

    private static Dictionary<string, string> Load(string language)
    {
        using Stream stream = typeof(Texts).Assembly.GetManifestResourceStream($"{language}.json")
            ?? throw new InvalidOperationException($"Geen teksten voor {language}.");
        return JsonSerializer.Deserialize<Dictionary<string, string>>(stream)!;
    }
}
