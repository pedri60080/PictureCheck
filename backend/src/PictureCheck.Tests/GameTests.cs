using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using PictureCheck.Application.Data;
using static PictureCheck.Domain.Rules;
using static PictureCheck.Tests.Game;

namespace PictureCheck.Tests;

/// <summary>De spelregels, gespeeld via de API met een nagebootste klok.</summary>
public sealed class GameTests : IDisposable
{
    private readonly Game game = new();

    public void Dispose() => game.Dispose();

    [Fact]
    public async Task Waiting_pays_what_the_word_is_worth_when_the_photo_is_submitted()
    {
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas");
        await g.WordAsync("Anna");
        JsonNode word = (await g.SeeAsync("Bob"))["word"]!;
        Assert.Equal(Time("2027-01-12T09:00:00+01:00"), (long)word["expires"]!);
        Assert.Equal(game.Now + (15 * Minute), (long)word["next"]!["at"]!);
        AssertJson("[1,3,1]", new JsonArray((int)word["points"]!, (int)word["attemptsLeft"]!, word["nights"]!.AsArray().Count));
        string late = await g.PhotoAsync("Bob", hold: true), held = await g.PhotoAsync("Cas", hold: true);
        game.Pass(11 * Hour);
        Assert.Equal(200, await g.SubmitAsync("Cas", held));
        await g.VoteAsync("Anna", held);
        Assert.Equal((41, 21, "late"), (await g.ScoreAsync("Cas"), await g.ScoreAsync("Anna"), await g.PhotoStatusAsync(late)));
        Assert.Equal(409, await g.SubmitAsync("Bob", late));

        // Een fake na de winst: de Pinkies van de foto en de straf, en ook de kiezer levert in.
        await g.GiveAsync("Cas", 90);
        JsonNode past = (await g.SeeAsync("Bob"))["history"]![0]!;
        Assert.Equal((true, 25), ((bool)past["canReport"]!, (int)past["penalty"]!));
        await g.ReportAsync("Anna", held);
        await g.ReportAsync("Bob", held);
        Assert.Equal((90 - 41 - 25, 0), (await g.ScoreAsync("Cas"), await g.ScoreAsync("Anna")));
    }

    [Fact]
    public async Task The_night_does_not_count()
    {
        game.Set("2027-01-13T22:30:00+01:00");
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas", "Dirk", "Eva");
        await g.WordAsync("Anna");
        game.Set("2027-01-14T03:00:00+01:00");
        JsonNode seen = await g.SeeAsync("Bob");
        Assert.Equal(Time("2027-01-14T07:00:00+01:00"), (long)seen["night"]!);
        Assert.Equal((3, true), ((int)seen["word"]!["points"]!, (bool)seen["word"]!["canSubmit"]!));
        Assert.Equal((Time("2027-01-14T07:15:00+01:00"), 4), ((long)seen["word"]!["next"]!["at"]!, (int)seen["word"]!["next"]!["points"]!));

        string photo = await g.PhotoAsync("Bob"); // insturen en stemmen mag 's nachts
        Assert.Equal(200, await g.VoteAsync("Cas", photo));
        game.Set("2027-01-14T08:59:00+01:00");
        Assert.Single((await g.SeeAsync())["photos"]!.AsArray()); // nog geen 2 uur speeltijd, en 1 van de 2 duimen
        foreach (string who in new[] { "Bob", "Cas", "Dirk" })
        {
            Assert.Single((await g.SeeAsync(who))["photos"]![0]!["votes"]!.AsArray()); // iedereen ziet altijd wie stemde
        }

        game.Set("2027-01-14T09:00:00+01:00");
        Assert.Equal(3, await g.ScoreAsync("Bob")); // na 2 uur beslist de stand
    }

    [Fact]
    public async Task A_rejected_photo_costs_3_and_after_3_attempts_it_is_over()
    {
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas");
        await g.GiveAsync("Bob", 7);
        await g.WordAsync("Anna");
        foreach ((int left, int score) in new[] { (2, 4), (1, 1), (0, 0) })
        {
            await g.VoteAsync("Anna", await g.PhotoAsync("Bob"), up: false);
            JsonNode word = (await g.SeeAsync("Bob"))["word"]!;
            Assert.Equal((left, left > 0, score), ((int)word["attemptsLeft"]!, (bool)word["canSubmit"]!, await g.ScoreAsync("Bob")));
        }

        Assert.Equal(409, (await g.TryPhotoAsync("Bob")).Status);
        await g.VoteAsync("Anna", await g.PhotoAsync("Cas"));
        await g.WordAsync("Cas", "fiets");
        Assert.Equal(3, (int)(await g.SeeAsync("Bob"))["word"]!["attemptsLeft"]!);

        // Een fake kost alleen de fake-straf.
        await g.GiveAsync("Bob", 50);
        string fake = await g.PhotoAsync("Bob");
        await g.ReportAsync("Anna", fake);
        await g.ReportAsync("Cas", fake);
        Assert.Equal((40, 2), (await g.ScoreAsync("Bob"), (int)(await g.SeeAsync("Bob"))["word"]!["attemptsLeft"]!));
    }

    [Fact]
    public async Task Refusing_a_word_means_waiting_2_hours_and_stops_after_8()
    {
        game.Set("2027-01-15T08:00:00+01:00");
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas", "Dirk");
        await g.GiveAsync("Anna", 20);
        await g.WordAsync("Anna");
        string held = await g.PhotoAsync("Bob", hold: true);
        await g.RefuseAsync("Bob");
        await g.RefuseAsync("Bob", refuse: false);
        JsonNode word = (await g.SeeAsync("Bob"))["word"]!;
        Assert.Equal((0, game.Now + (2 * Hour), false), ((int)word["refusals"]!, (long)word["blocked"]!, (bool)word["canSubmit"]!)); // intrekken helpt niet
        Assert.Equal(409, await g.SubmitAsync("Bob", held));
        game.Pass(Hour);
        await g.RefuseAsync("Bob");
        Assert.Equal(game.Now + (2 * Hour), (long)(await g.SeeAsync("Bob"))["word"]!["blocked"]!); // opnieuw afkeuren, opnieuw wachten
        game.Pass(2 * Hour);
        Assert.Null((await g.SeeAsync("Bob"))["word"]!["blocked"]);
        game.Pass(5 * Hour);
        Assert.False((bool)(await g.SeeAsync("Cas"))["word"]!["canRefuse"]!);
        Assert.Equal(409, await g.RefuseAsync("Cas"));
        await g.RemoveAsync("Dirk");
        await g.RemoveAsync("Cas");
        Assert.NotNull((await g.SeeAsync())["word"]); // ook een vertrek keurt het dan niet meer af

        game.Pass(8 * Hour);
        JsonNode over = await g.SeeAsync("Bob");
        AssertJson("""{"why":"expired","word":"zwaan"}""", over["race"]);
        Assert.Equal((true, -10, 10), ((bool)over["canChoose"]!, (int)over["history"]![0]!["chooserPoints"]!, await g.ScoreAsync("Anna")));
    }

    [Fact]
    public async Task A_refused_word_costs_the_chooser_3_and_anyone_may_choose()
    {
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas", "Dirk");
        await g.GiveAsync("Anna", 20);
        await g.WordAsync("Anna");
        Assert.Equal(200, await g.RefuseAsync("Bob"));
        Assert.Equal(200, await g.RefuseAsync("Cas"));
        AssertJson("""{"why":"refused","word":"zwaan"}""", (await g.SeeAsync("Dirk"))["race"]);
        Assert.Equal(17, await g.ScoreAsync("Anna"));
    }

    [Fact]
    public async Task No_penalty_when_nobody_could_play()
    {
        TestGroup g = await game.GroupAsync("Anna");
        await g.GiveAsync("Anna", 20);
        await g.WordAsync("Anna");
        game.Pass(16 * Hour);
        Assert.Equal(20, await g.ScoreAsync("Anna"));
    }

    [Fact]
    public async Task After_an_hour_anyone_may_choose_and_notifications_wait_until_morning()
    {
        game.Set("2027-01-18T22:10:00+01:00");
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas");
        foreach (string name in new[] { "Anna", "Bob", "Cas" })
        {
            Assert.Equal(200, (await g.PostAsync(name, "/push", new { subscription = WebPushTests.Subscription($"https://fcm.googleapis.com/fcm/send/{name}") })).Status);
        }

        await g.WordAsync("Anna");
        await g.VoteAsync("Anna", await g.PhotoAsync("Bob"));
        await g.SeeAsync();
        game.Set("2027-01-18T22:59:00+01:00");
        JsonNode waiting = await g.SeeAsync("Cas");
        Assert.Equal((false, Time("2027-01-19T07:10:00+01:00")), ((bool)waiting["canChoose"]!, (long)waiting["anyoneAt"]!));
        Assert.Null(waiting["race"]);

        game.Pushed.Clear();
        game.Set("2027-01-19T02:00:00+01:00");
        string talk = $"/words/{waiting["history"]![0]!["id"]}/comments";
        await g.PostAsync("Cas", talk, new { text = "Slapen jullie?" });
        await g.PostAsync("Cas", talk, new { text = "Hallo?" });
        await game.UpkeepAsync();
        Assert.Empty(game.Pushed);
        game.Set("2027-01-19T07:05:00+01:00");
        await game.UpkeepAsync();
        await game.UpkeepAsync();
        Assert.Equal(["Anna", "Bob"], game.Pushed.Order()); // in de ochtend één keer

        game.Pushed.Clear();
        game.Set("2027-01-19T07:10:00+01:00");
        await game.UpkeepAsync();
        await game.UpkeepAsync();
        Assert.Equal(["Anna", "Cas"], game.Pushed.Order()); // niet voor wie al aan de beurt was
        JsonNode bob = await g.SeeAsync("Bob"), cas = await g.SeeAsync("Cas");
        Assert.True((bool)bob["canChoose"]! && bob["race"] is null && bob["anyoneAt"] is null);
        Assert.True((bool)cas["canChoose"]!);
        AssertJson("""{"why":"late"}""", cas["race"]);
        Assert.Equal([201, 409], (await Task.WhenAll(g.WordAsync("Cas", "a"), g.WordAsync("Bob", "b"))).Order()); // de eerste wint
    }

    [Fact]
    public async Task Winning_a_game_gives_a_cup_and_everyone_starts_at_0()
    {
        game.Set("2027-01-20T09:00:00+01:00");
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas");
        await g.GiveAsync("Bob", 98);
        await g.GiveAsync("Cas", 60);
        await g.WordAsync("Anna");
        game.Pass(15 * Minute);
        string photo = await g.PhotoAsync("Bob"); // 2 waard: precies 100
        await g.VoteAsync("Cas", photo);
        JsonNode seen = await g.SeeAsync("Cas");
        Assert.All(seen["players"]!.AsArray(), player => Assert.Equal(0, (int)player!["score"]!));
        await AssertWinsAsync(g, 0, 1, 0);
        Assert.Equal(("Bob", 100), ((string)seen["champion"]!["name"]!, (int)seen["champion"]!["points"]!));
        Assert.Equal((false, true), ((bool)seen["canChoose"]!, (bool)(await g.SeeAsync("Bob"))["canChoose"]!));
        Assert.False((bool)seen["history"]![0]!["canReport"]!);
        Assert.Equal(409, await g.ReportAsync("Cas", photo)); // de uitslag ligt vast
        await g.WordAsync("Bob", "fiets");
        Assert.Null((await g.SeeAsync())["champion"]);

        // Allebei over de 100: de hoogste wint, ook als dat de kiezer is.
        await g.GiveAsync("Bob", 105);
        await g.GiveAsync("Cas", 99);
        await g.VoteAsync("Anna", await g.PhotoAsync("Cas"));
        await AssertWinsAsync(g, 0, 2, 0);
        Assert.Equal((true, false), ((bool)(await g.SeeAsync("Bob"))["canChoose"]!, (bool)(await g.SeeAsync("Cas"))["canChoose"]!));

        // Gelijke stand: de fotograaf wint.
        await g.WordAsync("Bob", "maan");
        await g.GiveAsync("Bob", 99);
        await g.GiveAsync("Cas", 99);
        await g.VoteAsync("Anna", await g.PhotoAsync("Cas"));
        await AssertWinsAsync(g, 0, 2, 1);

        // Opnieuw beginnen: alleen de spelleider. Bekers en het lopende onderwerp blijven.
        await g.WordAsync("Cas", "zon");
        await g.GiveAsync("Anna", 30);
        Assert.Equal(403, (await g.PostAsync("Bob", "/restart")).Status);
        Assert.Equal(200, (await g.PostAsync("Anna", "/restart")).Status);
        Assert.Equal((0, "zon"), (await g.ScoreAsync("Anna"), (string)(await g.SeeAsync())["word"]!["word"]!));
        await AssertWinsAsync(g, 0, 2, 1);
        await g.VoteAsync("Anna", await g.PhotoAsync("Bob"));
        Assert.True((bool)(await g.SeeAsync("Anna"))["history"]![0]!["canReport"]!); // het lopende onderwerp telt in het nieuwe spel
    }

    [Fact]
    public async Task The_night_follows_the_host_but_not_during_a_word()
    {
        game.Set("2027-01-21T12:00:00+01:00");
        game.Zone = "Asia/Tokyo"; // daar is het 20:00
        TestGroup g = await game.GroupAsync("Anna", "Bob");
        await g.WordAsync("Anna");
        game.Zone = "Europe/Amsterdam";
        game.Set("2027-01-21T16:00:00+01:00");
        Assert.NotNull((await g.SeeAsync("Anna"))["night"]);
        await g.VoteAsync("Anna", await g.PhotoAsync("Bob"));
        Assert.NotNull((await g.SeeAsync("Bob"))["night"]); // een andere speler verandert niets
        Assert.Null((await g.SeeAsync("Anna"))["night"]); // zonder onderwerp volgt de nacht de spelleider
    }

    [Theory]
    [InlineData("weg", 1, "approved")] // alleen Anna telt mee
    [InlineData("terug", 2, "pending")] // wie weer kijkt, telt weer mee
    [InlineData("account", 1, "approved")] // ook met een account
    public async Task Players_who_stay_away_for_a_day_do_not_raise_the_number_of_votes(string others, int needed, string status)
    {
        TestGroup g = await game.GroupAsync("Anna", "Bob", "Cas", "Dee", "Eva", "Fay");
        Assert.Equal(2, (int)(await g.SeeAsync())["reportsNeeded"]!);
        game.Set("2027-01-12T09:30:00+01:00");
        string[] away = ["Cas", "Dee", "Eva", "Fay"];
        if (others == "account")
        {
            await game.UseAsync<GameDb>(db => db.Players.Where(p => away.Contains(p.Name))
                .ExecuteUpdateAsync(set => set.SetProperty(p => p.TokenHash, p => "account:" + p.Name)));
        }

        foreach (string name in others == "terug" ? away : [])
        {
            await g.SeeAsync(name);
        }

        await g.WordAsync("Anna");
        string photo = await g.PhotoAsync("Bob");
        JsonNode seen = await g.SeeAsync();
        Assert.Equal(6, seen["players"]!.AsArray().Count); // ze blijven gewoon in de groep
        Assert.Equal(others == "terug" ? [] : away, seen["players"]!.AsArray().Where(p => (bool)p!["idle"]!).Select(p => (string)p!["name"]!));
        Assert.Equal(needed, (int)seen["reportsNeeded"]!);
        await g.VoteAsync("Anna", photo);
        Assert.Equal(status, await g.PhotoStatusAsync(photo));
    }

    private static async Task AssertWinsAsync(TestGroup g, int anna, int bob, int cas) =>
        Assert.Equal((anna, bob, cas), (await g.WinsAsync("Anna"), await g.WinsAsync("Bob"), await g.WinsAsync("Cas")));

    private static void AssertJson(string expected, JsonNode? actual) => Assert.Equal(expected, actual?.ToJsonString());
}
