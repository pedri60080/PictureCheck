using System.Text.Json.Nodes;
using PictureCheck.Application;
using PictureCheck.Application.Abstractions;
using PictureCheck.Domain;

namespace PictureCheck.Api;

public static class Endpoints
{
    private sealed record LoginBody(string? Email, string? Code, string? Password);

    private sealed record LogoutBody(string? Endpoint);

    private sealed record CreateBody(string? Name, string? Player, bool? IsPublic, string? Turnstile);

    private sealed record NameBody(string? Name);

    private sealed record JoinBody(string? Player, string? Code);

    private sealed record WordBody(string? Word);

    private sealed record RefuseBody(bool? Refuse);

    private sealed record VoteBody(bool? Up);

    private sealed record ReportBody(bool? Fake);

    private sealed record CommentBody(string? Text);

    private sealed record ActionBody(string? Action);

    private sealed record PushBody(JsonObject? Subscription);

    private static readonly IResult Done = Results.Json(new { ok = true });

    public static void MapGameApi(this WebApplication app)
    {
        RouteGroupBuilder api = app.MapGroup("/api");

        api.MapGet("/config", async (GameOptions options, PushDelivery push, IMailSender mail) => Results.Json(new
        {
            turnstile = options.TurnstileEnabled ? options.TurnstileSiteKey : null,
            vapid = (await push.KeysAsync()).PublicKey,
            cameraRequired = options.CameraRequired,
            mail = mail.Enabled, // kan iemand inloggen met een code per e-mail?
        }));

        // Een account is optioneel: het bewaart je spelers onder een e-mailadres.
        api.MapGet("/me", (GroupViews views) => views.MeAsync());
        api.MapPost("/login", async (HttpRequest request, Accounts accounts) =>
        {
            await accounts.SendCodeAsync((await request.JsonAsync<LoginBody>()).Email);
            return Done;
        });
        api.MapPost("/login/status", async (HttpRequest request, Accounts accounts) =>
            new { refused = await accounts.IsMailRefusedAsync((await request.JsonAsync<LoginBody>()).Email) });
        api.MapPost("/mail/events", MailWebhook.HandleAsync);
        api.MapPost("/login/password", async (HttpRequest request, Accounts accounts) =>
        {
            LoginBody body = await request.JsonAsync<LoginBody>();
            return new { dropped = await accounts.LoginAsync(body.Email, body.Password) };
        });
        api.MapPost("/login/verify", async (HttpRequest request, Accounts accounts) =>
        {
            LoginBody body = await request.JsonAsync<LoginBody>();
            return new { dropped = await accounts.VerifyAsync(body.Email, body.Code, body.Password) };
        });
        api.MapPost("/logout", async (HttpRequest request, Accounts accounts) =>
        {
            await accounts.LogoutAsync((await request.JsonAsync<LogoutBody>()).Endpoint);
            return Done;
        });
        api.MapDelete("/account", async (Accounts accounts) =>
        {
            await accounts.DeleteAsync();
            return Done;
        });
        api.MapPost("/name", async (HttpRequest request, Accounts accounts) =>
        {
            await accounts.RenameAsync((await request.JsonAsync<NameBody>()).Name);
            return Done;
        });
        api.MapPost("/language", async (Groups groups) =>
        {
            await groups.SetLanguageAsync();
            return Done;
        });

        api.MapGet("/public", (GroupViews views) => views.PublicAsync());
        api.MapGet("/mine", (GroupViews views) => views.MineAsync());
        api.MapPost("/groups", async (HttpRequest request, Groups groups) =>
        {
            CreateBody body = await request.JsonAsync<CreateBody>();
            return Results.Json(new { id = await groups.CreateAsync(body.Name, body.Player, body.IsPublic == true, body.Turnstile) }, statusCode: 201);
        });

        RouteGroupBuilder group = api.MapGroup($"/groups/{Id("id")}");
        group.MapGet("", (string id, GroupViews views) => views.GroupAsync(id));
        group.MapDelete("", async (string id, Groups groups) =>
        {
            await groups.DeleteAsync(id);
            return Done;
        });
        group.MapGet("/invite", (string id, string? code, GroupViews views) => views.InviteAsync(id, code));
        group.MapPost("/invite", async (string id, Groups groups) =>
        {
            await groups.ResetInviteAsync(id);
            return Done;
        });
        group.MapPost("/join", async (string id, HttpRequest request, Groups groups) =>
        {
            JoinBody body = await request.JsonAsync<JoinBody>();
            (string status, bool joined) = await groups.JoinAsync(id, body.Player, body.Code);
            return Results.Json(new { status }, statusCode: joined ? 201 : 200);
        });
        group.MapPost("/leave", async (string id, Groups groups) =>
        {
            await groups.LeaveAsync(id);
            return Done;
        });
        group.MapPost("/restart", async (string id, Groups groups) =>
        {
            await groups.RestartAsync(id);
            return Done;
        });
        group.MapPost("/push", async (string id, HttpRequest request, Groups groups) =>
        {
            await groups.SetPushAsync(id, (await request.JsonAsync<PushBody>()).Subscription);
            return Done;
        });
        group.MapPost($"/players/{Id("playerId")}", async (string id, string playerId, HttpRequest request, Groups groups) =>
        {
            await groups.ManagePlayerAsync(id, playerId, (await request.JsonAsync<ActionBody>()).Action);
            return Done;
        });

        group.MapPost("/words", async (string id, HttpRequest request, Groups groups) =>
        {
            await groups.ChooseWordAsync(id, (await request.JsonAsync<WordBody>()).Word);
            return Results.Json(new { ok = true }, statusCode: 201);
        });
        group.MapPost($"/words/{Id("wordId")}/refuse", async (string id, string wordId, HttpRequest request, Groups groups) =>
        {
            await groups.RefuseWordAsync(id, wordId, (await request.JsonAsync<RefuseBody>()).Refuse == true);
            return Done;
        });
        group.MapGet("/chat", (string id, string? words, GroupViews views) => views.ChatAsync(id, Size(words)));
        group.MapGet($"/words/{Id("wordId")}/comments", (string id, string wordId, GroupViews views) => views.CommentsAsync(id, wordId));
        group.MapPost($"/words/{Id("wordId")}/comments", async (string id, string wordId, HttpRequest request, Groups groups) =>
            Results.Json(new { id = await groups.CommentAsync(id, wordId, (await request.JsonAsync<CommentBody>()).Text) }, statusCode: 201));
        group.MapDelete($"/comments/{Id("commentId")}", async (string id, string commentId, Groups groups) =>
        {
            await groups.DeleteCommentAsync(id, commentId);
            return Done;
        });

        // Met ?hold=1 wacht de speler nog: de foto wordt bewaard en pas later ingestuurd.
        group.MapPost("/photos", async (string id, string? hold, HttpRequest request, Groups groups) => Results.Json(
            new { id = await groups.AddPhotoAsync(id, hold == "1", () => request.BytesAsync(Rules.MaxPhotoBytes, "photoTooBig")) }, statusCode: 201));
        RouteGroupBuilder photo = group.MapGroup($"/photos/{Id("photoId")}");
        photo.MapGet("", async (string id, string photoId, HttpResponse response, Groups groups) =>
        {
            byte[] jpeg = await groups.ReadPhotoAsync(id, photoId);
            response.Headers.CacheControl = "private, max-age=86400";
            return Results.Bytes(jpeg, "image/jpeg");
        });
        photo.MapDelete("", async (string id, string photoId, Groups groups) =>
        {
            await groups.DiscardPhotoAsync(id, photoId);
            return Done;
        });
        photo.MapPost("/submit", async (string id, string photoId, Groups groups) =>
        {
            await groups.SubmitPhotoAsync(id, photoId);
            return Done;
        });
        photo.MapPost("/vote", async (string id, string photoId, HttpRequest request, Groups groups) =>
        {
            await groups.VoteAsync(id, photoId, (await request.JsonAsync<VoteBody>()).Up == true);
            return Done;
        });
        photo.MapPost("/report", async (string id, string photoId, HttpRequest request, Groups groups) =>
        {
            await groups.ReportPhotoAsync(id, photoId, (await request.JsonAsync<ReportBody>()).Fake == true);
            return Done;
        });

        api.MapGet("/admin", (Admin admin) => admin.OverviewAsync());
        api.MapGet($"/admin/groups/{Id("id")}", (string id, string? words, Admin admin) => admin.GroupAsync(id, Size(words)));
        api.MapDelete($"/admin/groups/{Id("id")}", async (string id, Admin admin) =>
        {
            await admin.DeleteGroupAsync(id);
            return Done;
        });

        api.Map("/{**rest}", IResult () => throw new GameException(404, "notFound"));
    }

    private static int Size(string? words) => int.TryParse(words, out int size) && size != 0 ? Math.Clamp(size, 1, 500) : 20;

    private static string Id(string name) => $"{{{name}:regex(^[0-9a-f-]{{{{36}}}}$)}}";
}
