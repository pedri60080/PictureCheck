using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using PictureCheck.Application;
using PictureCheck.Application.Abstractions;
using PictureCheck.Application.Data;
using PictureCheck.Domain;

namespace PictureCheck.Tests;

/// <summary>De echte server met een nagebootste klok, zodat een dag geen dag duurt. Meldingen gaan naar een lijst.</summary>
public sealed class Game : IDisposable
{
    private static readonly byte[] Jpeg = [0xff, 0xd8, 0xff, 0xe0, 1, 2, 3];

    private readonly string folder = Directory.CreateTempSubdirectory("picturecheck-").FullName;
    private readonly WebApplicationFactory<Program> server;
    private readonly HttpClient http;
    private readonly FakeClock clock = new();
    private readonly FakePush push = new();
    private int ip;

    public Game()
    {
        server = new WebApplicationFactory<Program>().WithWebHostBuilder(builder => builder.UseSetting("DATA_DIR", folder).ConfigureTestServices(services =>
        {
            services.RemoveAll<IHostedService>();
            services.AddSingleton<TimeProvider>(clock);
            services.AddSingleton<IPushSender>(push);
        }));
        http = server.CreateClient();
    }

    public string Zone { get; set; } = PlayClock.DefaultZone;

    /// <summary>Rechtstreeks op het eigen netwerk in plaats van via Cloudflare.</summary>
    public bool AtHome { get; set; }

    public void SetAdmins(string text) => File.WriteAllText(Path.Combine(folder, "admin.txt"), text);

    /// <summary>Logt dit toestel in, zonder de mail met de code.</summary>
    public Task LoginAsync(string token, string email) => UseAsync<GameDb>(async db =>
    {
        string id = Guid.NewGuid().ToString();
        await db.TryInsertAsync(new Account { Id = id, Email = email, Created = Now });
        await db.TryInsertAsync(new Session { TokenHash = Input.Hash(token), AccountId = id, Created = Now });
    });

    public List<string> Pushed => push.Sent;

    public long Now => clock.Now;

    public static long Time(string text) => DateTimeOffset.Parse(text).ToUnixTimeMilliseconds();

    public void Set(string time) => clock.Now = Time(time);

    /// <summary>Zoveel speeltijd later.</summary>
    public void Pass(long time) => clock.Now = PlayClock.AfterPlay(clock.Now, time, PlayClock.DefaultZone);

    public async Task<(int Status, JsonNode Body)> CallAsync(string token, HttpMethod method, string path, object? data = null)
    {
        using HttpRequestMessage request = new(method, $"/api{path}");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        request.Headers.Add("x-zone", Zone);
        if (!AtHome)
        {
            request.Headers.Add("cf-connecting-ip", $"10.0.0.{++ip % 250}");
        }

        request.Content = data switch { null => null, byte[] bytes => new ByteArrayContent(bytes), _ => new StringContent(JsonSerializer.Serialize(data), Encoding.UTF8) };
        using HttpResponseMessage response = await http.SendAsync(request);
        await server.Services.GetRequiredService<BackgroundJobs>().WhenIdleAsync();
        Assert.NotEqual(HttpStatusCode.InternalServerError, response.StatusCode);
        return ((int)response.StatusCode, JsonNode.Parse(await response.Content.ReadAsStringAsync())!);
    }

    public Task UpkeepAsync() => UseAsync<Upkeep>(upkeep => upkeep.RunAsync());

    public async Task UseAsync<T>(Func<T, Task> action) where T : notnull
    {
        await using AsyncServiceScope scope = server.Services.CreateAsyncScope();
        await action(scope.ServiceProvider.GetRequiredService<T>());
    }

    /// <summary>Maakt een groep; de eerste naam is de spelleider.</summary>
    public async Task<TestGroup> GroupAsync(params string[] names)
    {
        Dictionary<string, string> tokens = names.ToDictionary(name => name, _ => Guid.NewGuid().ToString());
        (_, JsonNode created) = await CallAsync(tokens[names[0]], HttpMethod.Post, "/groups", new { name = "Test", player = names[0] });
        string id = (string)created["id"]!;
        foreach (string name in names[1..])
        {
            await CallAsync(tokens[name], HttpMethod.Post, $"/groups/{id}/join", new { player = name });
        }

        return new TestGroup(this, id, names[0], tokens);
    }

    public void Dispose()
    {
        server.Dispose();
        SqliteConnection.ClearAllPools();
        Directory.Delete(folder, true);
    }

    /// <summary>De functies lezen als: de speler doet iets.</summary>
    public sealed class TestGroup(Game game, string id, string host, Dictionary<string, string> tokens)
    {
        public string Id => id;

        public async Task<JsonNode> SeeAsync(string? name = null) => (await game.CallAsync(tokens[name ?? host], HttpMethod.Get, $"/groups/{id}")).Body;

        public async Task<(int Status, JsonNode Body)> PostAsync(string name, string path, object? data = null) =>
            await game.CallAsync(tokens[name], HttpMethod.Post, $"/groups/{id}{path}", data ?? new { });

        public async Task<int> WordAsync(string name, string word = "zwaan") => (await PostAsync(name, "/words", new { word })).Status;

        public Task<(int Status, JsonNode Body)> TryPhotoAsync(string name, bool hold = false) => PostAsync(name, $"/photos{(hold ? "?hold=1" : "")}", Jpeg);

        public async Task<string> PhotoAsync(string name, bool hold = false) => (string)(await TryPhotoAsync(name, hold)).Body["id"]!;

        public async Task<int> SubmitAsync(string name, string photo) => (await PostAsync(name, $"/photos/{photo}/submit")).Status;

        public async Task<int> VoteAsync(string name, string photo, bool up = true) => (await PostAsync(name, $"/photos/{photo}/vote", new { up })).Status;

        public async Task<int> ReportAsync(string name, string photo) => (await PostAsync(name, $"/photos/{photo}/report", new { fake = true })).Status;

        public async Task<int> RefuseAsync(string name, bool refuse = true)
        {
            string word = (string?)(await SeeAsync(name))["word"]?["id"] ?? Guid.NewGuid().ToString();
            return (await PostAsync(name, $"/words/{word}/refuse", new { refuse })).Status;
        }

        public async Task RemoveAsync(string name) =>
            Assert.Equal(200, (await PostAsync(host, $"/players/{(await SeeAsync(name))["me"]!["id"]}", new { action = "remove" })).Status);

        public async Task<int> ScoreAsync(string name) => (int)(await PlayerAsync(name))["score"]!;

        public async Task<int> WinsAsync(string name) => (int)(await PlayerAsync(name))["wins"]!;

        public Task GiveAsync(string name, int score) => game.UseAsync<GameDb>(db =>
            db.Players.Where(p => p.GroupId == id && p.Name == name).ExecuteUpdateAsync(set => set.SetProperty(p => p.Score, score)));

        public async Task<string> PhotoStatusAsync(string photo)
        {
            string status = "";
            await game.UseAsync<GameDb>(async db => status = await db.Photos.Where(p => p.Id == photo).Select(p => p.Status).SingleAsync());
            return status;
        }

        private async Task<JsonNode> PlayerAsync(string name) => (await SeeAsync())["players"]!.AsArray().Single(p => (string)p!["name"]! == name)!;
    }

    private sealed class FakeClock : TimeProvider
    {
        public long Now { get; set; } = Time("2027-01-11T09:00:00+01:00");

        public override DateTimeOffset GetUtcNow() => DateTimeOffset.FromUnixTimeMilliseconds(Now);
    }

    private sealed class FakePush : IPushSender
    {
        public List<string> Sent { get; } = [];

        public VapidKeys CreateKeys() => new("publiek", []);

        public bool IsValid(JsonObject subscription) => true;

        public Task<int> SendAsync(JsonObject subscription, string payload, VapidKeys keys, string contact)
        {
            lock (Sent)
            {
                Sent.Add(((string)subscription["endpoint"]!).Split('/')[^1]);
            }

            return Task.FromResult(201);
        }
    }
}
