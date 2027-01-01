using System.Text.Json.Nodes;

namespace PictureCheck.Tests;

/// <summary>De beheerder ziet alles, en niemand anders.</summary>
public sealed class AdminTests : IDisposable
{
    private readonly Game game = new();
    private readonly string admin = Guid.NewGuid().ToString(), player = Guid.NewGuid().ToString();

    public void Dispose() => game.Dispose();

    [Fact]
    public async Task Only_an_admin_on_the_home_network_gets_in()
    {
        Game.TestGroup group = await game.GroupAsync("Anna", "Bob");
        await group.WordAsync("Anna");
        string photo = await group.PhotoAsync("Bob");
        string[] paths = ["/admin", $"/admin/groups/{group.Id}", $"/groups/{group.Id}/photos/{photo}"];
        await game.LoginAsync(admin, "baas@example.com");
        await game.LoginAsync(player, "speler@example.com");
        game.AtHome = true;
        Assert.Equal("404, 404, 403", await StatusesAsync(admin, paths)); // er is nog geen lijst
        game.SetAdmins("ander@example.com\n Baas@example.com \n");
        Assert.Equal("200, 200", await StatusesAsync(admin, paths[..2]));
        Assert.True((bool)(await GetAsync(admin, "/me"))["admin"]!);
        Assert.Equal("404, 404, 403", await StatusesAsync(player, paths));
        Assert.Equal("404, 404, 403", await StatusesAsync(Guid.NewGuid().ToString(), paths));
        Assert.False((bool)(await GetAsync(player, "/me"))["admin"]!);
        game.AtHome = false; // via internet
        Assert.Equal("404, 404, 403", await StatusesAsync(admin, paths));
        Assert.False((bool)(await GetAsync(admin, "/me"))["admin"]!);
    }

    [Fact]
    public async Task An_admin_sees_users_groups_topics_photos_and_chats()
    {
        Game.TestGroup group = await game.GroupAsync("Anna", "Bob", "Cas");
        await group.WordAsync("Anna", "eend");
        string sent = await group.PhotoAsync("Bob"), held = await group.PhotoAsync("Cas", hold: true);
        string word = (string)(await group.SeeAsync())["word"]!["id"]!;
        await group.PostAsync("Bob", $"/words/{word}/comments", new { text = "Kwak" });
        await game.LoginAsync(admin, "baas@example.com");
        game.SetAdmins("baas@example.com");
        game.AtHome = true;

        JsonNode all = await GetAsync(admin, "/admin");
        Assert.Equal(["baas@example.com", null, null, null], all["users"]!.AsArray().Select(u => (string?)u!["email"]));
        Assert.Equal([null, "Anna", "Bob", "Cas"], all["users"]!.AsArray().Select(u => (string?)u!["name"]));
        Assert.Equal(group.Id, (string?)all["users"]![1]!["groups"]![0]!["id"]);
        Assert.Equal(("eend", 3), ((string?)all["groups"]![0]!["word"], (int)all["groups"]![0]!["players"]!));

        JsonNode topic = (await GetAsync(admin, $"/admin/groups/{group.Id}"))["words"]![0]!;
        Assert.Equal(("eend", "Anna"), ((string?)topic["word"], (string?)topic["chosenBy"]));
        Assert.Equal(sent, (string?)Assert.Single(topic["photos"]!.AsArray())!["id"]); // de bewaarde foto van Cas blijft geheim
        Assert.Equal("Kwak", (string?)Assert.Single(topic["comments"]!.AsArray())!["text"]);
        Assert.Equal(404, (await game.CallAsync(admin, HttpMethod.Get, $"/groups/{group.Id}/photos/{held}")).Status);
        Assert.Equal(403, (await game.CallAsync(admin, HttpMethod.Get, $"/groups/{group.Id}")).Status); // kijken, niet meespelen
    }

    [Fact]
    public async Task Only_an_admin_deletes_a_group_and_others_stay()
    {
        Game.TestGroup group = await game.GroupAsync("Anna", "Bob"), other = await game.GroupAsync("Cas", "Dirk");
        await group.WordAsync("Anna");
        string photo = await group.PhotoAsync("Bob"), path = $"/admin/groups/{group.Id}";
        await game.LoginAsync(admin, "baas@example.com");
        await game.LoginAsync(player, "speler@example.com");
        game.SetAdmins("baas@example.com");
        Assert.Equal(404, await DeleteAsync(admin, path)); // via internet
        game.AtHome = true;
        Assert.Equal(404, await DeleteAsync(player, path));
        Assert.Equal(200, (await game.CallAsync(admin, HttpMethod.Get, path)).Status);

        Assert.Equal(200, await DeleteAsync(admin, path));
        Assert.Equal("404, 404", await StatusesAsync(admin, [path, $"/groups/{group.Id}/photos/{photo}"]));
        Assert.Equal(404, await DeleteAsync(admin, path));
        Assert.Equal(other.Id, (string?)Assert.Single((await GetAsync(admin, "/admin"))["groups"]!.AsArray())!["id"]);
        Assert.Equal(2, (await other.SeeAsync())["players"]!.AsArray().Count);
    }

    private async Task<int> DeleteAsync(string who, string path) => (await game.CallAsync(who, HttpMethod.Delete, path)).Status;

    private async Task<JsonNode> GetAsync(string who, string path) => (await game.CallAsync(who, HttpMethod.Get, path)).Body;

    private async Task<string> StatusesAsync(string who, string[] paths)
    {
        List<int> statuses = [];
        foreach (string path in paths)
        {
            statuses.Add((await game.CallAsync(who, HttpMethod.Get, path)).Status);
        }

        return string.Join(", ", statuses);
    }
}
