using PictureCheck.Api;
using PictureCheck.Application;
using PictureCheck.Application.Abstractions;
using PictureCheck.Application.Data;
using PictureCheck.Infrastructure;

WebApplicationBuilder builder = WebApplication.CreateBuilder(args);
IConfiguration config = builder.Configuration;

// Alle instellingen zijn omgevingsvariabelen; zie README.md.
string version = config["APP_VERSION"] is { Length: > 0 } tag ? tag : "dev";
string data = Path.GetFullPath(config["DATA_DIR"] is { Length: > 0 } folder ? folder : "data");
if (config["PORT"] is { Length: > 0 } port)
{
    builder.WebHost.UseUrls($"http://+:{port}");
}

builder.WebHost.ConfigureKestrel(kestrel => kestrel.AddServerHeader = false);
builder.Logging.AddFilter("Microsoft.EntityFrameworkCore", LogLevel.Critical); // een botsende sleutel is hier geen fout
builder.Logging.AddFilter("System.Net.Http", LogLevel.Warning);
builder.Logging.AddFilter("Microsoft.AspNetCore", LogLevel.Warning);

Directory.CreateDirectory(data);
builder.Services.AddPictureCheck(Path.Combine(data, "picturecheck.db"));
builder.Services.AddSingleton(new GameOptions
{
    CameraRequired = config["CAMERA_REQUIRED"] != "false",
    TurnstileSiteKey = config["TURNSTILE_SITE_KEY"],
    TurnstileSecret = config["TURNSTILE_SECRET"],
    PushContact = config["PUSH_CONTACT"] is { Length: > 0 } contact ? contact : "mailto:beheer@example.com",
});
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddHttpClient(WebPush.HttpClientName, client => client.Timeout = TimeSpan.FromSeconds(15))
    .ConfigurePrimaryHttpMessageHandler(() => new SocketsHttpHandler { AllowAutoRedirect = false });
builder.Services.AddSingleton<IPhotoStore>(new PhotoFiles(Path.Combine(data, "photos")));
builder.Services.AddSingleton<IAdminList>(new AdminFile(Path.Combine(data, "admin.txt")));
builder.Services.AddSingleton<IWebhookKey>(new WebhookKeyFile(Path.Combine(data, "resend-webhook.txt")));
builder.Services.AddSingleton<IPushSender, WebPush>();
builder.Services.AddSingleton<IMailSender>(new SmtpMail(SmtpOptions.Parse(
    config["SMTP_HOST"], config["SMTP_PORT"], config["SMTP_USER"], config["SMTP_PASS"], config["MAIL_FROM"], config["SMTP_TLS"])));
builder.Services.AddHostedService<UpkeepTimer>();

WebApplication app = builder.Build();
await using (AsyncServiceScope scope = app.Services.CreateAsyncScope())
{
    await Schema.PrepareAsync(scope.ServiceProvider.GetRequiredService<GameDb>(), TimeProvider.System.GetUtcNow().ToUnixTimeMilliseconds());
}

app.UseWhen(context => context.Request.Path.StartsWithSegments("/api"), api => api.UseMiddleware<ApiErrors>());
app.UseWebsite(config["PUBLIC_URL"]);
app.UseRouting();
app.MapGet("/api/deploy-version", () => new { version });
app.MapGameApi();
app.Logger.LogInformation("PictureCheck {Version}", version);
app.Run();

public partial class Program;
