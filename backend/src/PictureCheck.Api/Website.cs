using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.StaticFiles;

namespace PictureCheck.Api;

/// <summary>De schermen: de gebouwde Angular-app uit wwwroot.</summary>
public static partial class Website
{
    private const string NoncePlace = "__CSP_NONCE__";

    public static void UseWebsite(this WebApplication app, string? publicUrl)
    {
        string? page = ReadPage(app.Environment.WebRootPath, publicUrl);
        app.Use((context, next) =>
        {
            SecurityHeaders(context, "'self'");
            return next(context);
        });
        app.UseStaticFiles(new StaticFileOptions { OnPrepareResponse = CacheHeaders });
        app.MapMethods("/", ["GET", "HEAD"], Page);
        app.MapMethods("/index.html", ["GET", "HEAD"], Page);

        IResult Page(HttpContext context)
        {
            if (page is null)
            {
                return Results.NotFound();
            }

            // Angular voegt stijlen toe als <style>. Dat mag alleen met het geheim van dit ene antwoord.
            string nonce = Convert.ToBase64String(RandomNumberGenerator.GetBytes(16));
            SecurityHeaders(context, $"'self' 'nonce-{nonce}'");
            context.Response.Headers.CacheControl = "no-cache";
            return Results.Content(page.Replace(NoncePlace, nonce), "text/html; charset=utf-8");
        }
    }

    // Bestanden met een hash in de naam veranderen nooit; de rest controleert de browser elke keer.
    private static void CacheHeaders(StaticFileResponseContext file) => file.Context.Response.Headers.CacheControl =
        HashedName().IsMatch(file.File.Name) ? "public, max-age=31536000, immutable" : "no-cache";

    private static void SecurityHeaders(HttpContext context, string styles)
    {
        IHeaderDictionary headers = context.Response.Headers;
        headers.ContentSecurityPolicy = "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; "
            + $"img-src 'self' blob: data:; style-src {styles}; base-uri 'none'; frame-ancestors 'none'";
        headers["Referrer-Policy"] = "no-referrer";
        headers.XContentTypeOptions = "nosniff";
        headers["Permissions-Policy"] = "camera=(self), microphone=(), geolocation=()";
    }

    private static string? ReadPage(string? root, string? publicUrl)
    {
        string path = Path.Combine(root ?? "", "index.html");
        if (!File.Exists(path))
        {
            return null; // tijdens het ontwikkelen komen de schermen van "ng serve"
        }

        string page = File.ReadAllText(path);
        if (string.IsNullOrEmpty(publicUrl))
        {
            return page;
        }

        // Zoekmachines en gedeelde links hebben het volledige adres nodig.
        string url = HtmlEncoder.Default.Encode(new Uri(new Uri(publicUrl), "/").AbsoluteUri);
        return page.Replace("</head>", $"""
              <link rel="canonical" href="{url}">
              <meta property="og:url" content="{url}">
              <meta property="og:image" content="{url}delen.png">
              <meta property="og:image:width" content="1200">
              <meta property="og:image:height" content="630">
              <meta name="twitter:card" content="summary_large_image">
            </head>
            """);
    }

    [GeneratedRegex(@"-[\w-]{8}\.(js|css|woff2?)\z")]
    private static partial Regex HashedName();
}
