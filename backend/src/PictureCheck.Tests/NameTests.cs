namespace PictureCheck.Tests;

/// <summary>Eén naam per speler, in al zijn groepen.</summary>
public sealed class NameTests : IDisposable
{
    private readonly Game game = new();
    private readonly string anna = Guid.NewGuid().ToString(), bob = Guid.NewGuid().ToString();

    public void Dispose() => game.Dispose();

    [Fact]
    public async Task A_new_name_counts_in_every_group()
    {
        string one = await CreateAsync(anna, "Anna"), two = await CreateAsync(anna, null); // de naam is al bekend
        Assert.Equal(200, (await game.CallAsync(anna, HttpMethod.Post, "/name", new { name = " Annie " })).Status);
        Assert.Equal(["Annie"], await NamesAsync(anna, one));
        Assert.Equal(["Annie"], await NamesAsync(anna, two));
        Assert.Equal("Annie", await MyNameAsync(anna));
        Assert.Equal(400, (await game.CallAsync(anna, HttpMethod.Post, "/name", new { name = " " })).Status);
        Assert.Equal(400, (await game.CallAsync(anna, HttpMethod.Post, "/name", new { name = new string('x', 21) })).Status);
    }

    [Fact]
    public async Task A_taken_name_gets_a_number_in_that_group_only()
    {
        string shared = await CreateAsync(anna, "Maximiliaan van Oran"), own = await CreateAsync(bob, "Bob");
        await JoinAsync(bob, shared, "MAXIMILIAAN van Oran");
        Assert.Equal(["Maximiliaan van Oran", "MAXIMILIAAN van Or 2"], await NamesAsync(anna, shared));
        Assert.Equal(["MAXIMILIAAN van Oran"], await NamesAsync(bob, own));
        Assert.Equal("MAXIMILIAAN van Oran", await MyNameAsync(bob));
        await game.CallAsync(anna, HttpMethod.Post, "/name", new { name = "Anna" });
        await game.CallAsync(bob, HttpMethod.Post, "/name", new { name = "Maximiliaan van Oran" });
        Assert.Equal(["Anna", "Maximiliaan van Oran"], await NamesAsync(anna, shared)); // de naam is weer vrij
    }

    [Fact]
    public async Task Someone_new_must_choose_a_name() =>
        Assert.Equal(400, (await game.CallAsync(bob, HttpMethod.Post, $"/groups/{await CreateAsync(anna, "Anna")}/join", new { })).Status);

    private async Task<string> CreateAsync(string who, string? player) =>
        (string)(await game.CallAsync(who, HttpMethod.Post, "/groups", new { name = "Test", player })).Body["id"]!;

    private async Task JoinAsync(string who, string group, string player) =>
        Assert.Equal(201, (await game.CallAsync(who, HttpMethod.Post, $"/groups/{group}/join", new { player })).Status);

    private async Task<string[]> NamesAsync(string who, string group) =>
        [.. (await game.CallAsync(who, HttpMethod.Get, $"/groups/{group}")).Body["players"]!.AsArray().Select(p => (string)p!["name"]!)];

    private async Task<string?> MyNameAsync(string who) => (string?)(await game.CallAsync(who, HttpMethod.Get, "/me")).Body["name"];
}
