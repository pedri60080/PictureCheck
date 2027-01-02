using PictureCheck.Application.Abstractions;

namespace PictureCheck.Infrastructure;

/// <summary>De ondertekensleutel (whsec_…) van de webhook van Resend. Een wijziging geldt meteen, zonder herstart.</summary>
public sealed class WebhookKeyFile(string path) : IWebhookKey
{
    public async Task<byte[]?> ReadAsync()
    {
        try
        {
            string text = (await File.ReadAllTextAsync(path)).Trim();
            byte[] key = Convert.FromBase64String(text.StartsWith("whsec_", StringComparison.Ordinal) ? text[6..] : text);
            return key.Length > 0 ? key : null;
        }
        catch (Exception e) when (e is IOException or FormatException)
        {
            return null; // geen bestand of geen sleutel: dan bestaat de ingang niet
        }
    }
}
