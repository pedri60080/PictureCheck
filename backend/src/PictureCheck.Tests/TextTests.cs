using System.Text.Json;
using System.Text.RegularExpressions;
using PictureCheck.Application;

namespace PictureCheck.Tests;

/// <summary>Alle talen hebben dezelfde teksten met dezelfde invulplekken, en elke tekst wordt gebruikt.</summary>
public partial class TextTests
{
    private static readonly string Root = FindRoot();
    private static readonly string Screens = Path.Combine(Root, "frontend/picturecheck-web/src/app");

    [Fact]
    public void Server_texts_are_the_same_in_all_languages() => AssertSame(Texts.Tables);

    [Fact]
    public void Screen_texts_are_the_same_in_all_languages() => AssertSame(ScreenTables());

    [Fact]
    public void Every_server_text_exists_and_is_used()
    {
        string code = Code(Path.Combine(Root, "backend/src"), "*.cs", "PictureCheck.Tests");
        Dictionary<string, string> nl = Texts.Tables["nl"];
        foreach (Match match in ThrownError().Matches(code))
        {
            Assert.Contains($"error.{match.Groups[1].Value}", nl.Keys);
        }

        Assert.All(nl.Keys, key => Assert.Contains(Prefix().Replace(key, ""), code));
    }

    /// <summary>Dat elke gebruikte schermtekst bestaat, controleert de compiler al (TextKey).</summary>
    [Fact]
    public void Every_screen_text_is_used()
    {
        string code = Code(Screens, "*.ts", "i18n") + Code(Screens, "*.html", "i18n");
        string[] unused = [.. ScreenTables()["nl"].Keys.Where(key =>
            !code.Contains($"'{Plural().Replace(key, "")}'") && !code.Contains($"'{key}'") && !(key.StartsWith("chat.") && Results.Contains(key[5..]))
            && !(key.StartsWith("admin.code.") && CodeResults.Contains(key[11..])))];
        Assert.Empty(unused);
    }

    private static readonly string[] Results = ["won", "fake", "refused", "expired", "open"]; // `chat.${word.status}`
    private static readonly string[] CodeResults = ["refused", "failed", "bounced", "sent", "used"]; // `admin.code.${request.result}`

    [Fact]
    public void Names_and_words_are_never_filled_in() =>
        Assert.Equal("New topic: \"{{name}}\". Who will get it?", Texts.Translate("en", "push.newWord", new Dictionary<string, object?> { ["word"] = "{{name}}" }));

    [Fact]
    public void Unknown_languages_become_Dutch() => Assert.Equal(Texts.Translate("nl", "error.generic"), Texts.Translate("constructor", "error.generic"));

    [Theory]
    [InlineData(0, "0")]
    [InlineData(1, "1")]
    [InlineData(19, "19")]
    [InlineData(20, "20 de")]
    [InlineData(100, "100 de")]
    [InlineData(101, "101")]
    [InlineData(119, "119")]
    [InlineData(120, "120 de")]
    public void Romanian_puts_de_after_some_numbers(int points, string expected) =>
        Assert.Contains($"cu {expected} Pinkies", Texts.Translate("ro", "push.youWonGame", new Dictionary<string, object?> { ["points"] = points }));

    private static void AssertSame(IReadOnlyDictionary<string, Dictionary<string, string>> tables)
    {
        Dictionary<string, string> nl = tables["nl"];
        Assert.Equal(6, tables.Count);
        foreach ((string language, Dictionary<string, string> table) in tables)
        {
            Assert.Equal(nl.Keys, table.Keys);
            Assert.All(nl.Keys, key => Assert.Equal($"{language} {key} {Slots(nl[key])}", $"{language} {key} {Slots(table[key])}"));
            Assert.All(table.Values, text => Assert.NotEqual("", text.Trim()));
        }
    }

    private static string Slots(string text) => string.Join(",", Slot().Matches(text).Select(m => m.Value).Order()) + text.Split("**").Length;

    private static Dictionary<string, Dictionary<string, string>> ScreenTables() => Directory.GetFiles(Path.Combine(Screens, "i18n"), "*.json")
        .ToDictionary(file => Path.GetFileNameWithoutExtension(file), file => JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(file))!);

    private static string Code(string folder, string pattern, string except) => string.Join("\n", Directory.GetFiles(folder, pattern, SearchOption.AllDirectories)
        .Where(file => !file.Contains($"/{except}/") && !file.Contains("/obj/") && !file.Contains("/bin/")).Select(File.ReadAllText));

    private static string FindRoot()
    {
        DirectoryInfo? folder = new(AppContext.BaseDirectory);
        while (folder is not null && !Directory.Exists(Path.Combine(folder.FullName, "frontend")))
        {
            folder = folder.Parent;
        }

        return folder?.FullName ?? throw new DirectoryNotFoundException("frontend");
    }

    [GeneratedRegex(@"\{\{\w+\}\}")]
    private static partial Regex Slot();

    [GeneratedRegex(@"GameException\(\d+, ""([\w.]+)""")]
    private static partial Regex ThrownError();

    [GeneratedRegex(@"^(error|push|mail)\.(empty\.)?")]
    private static partial Regex Prefix();

    [GeneratedRegex(@"\.(one|other)$")]
    private static partial Regex Plural();
}
