using System.Globalization;
using System.Net.Security;
using System.Net.Sockets;
using System.Text;
using PictureCheck.Application.Abstractions;

namespace PictureCheck.Infrastructure;

/// <summary>Verstuurt mail via SMTP met TLS vanaf de eerste byte (poort 465, bijvoorbeeld Resend). De SmtpClient van .NET kan dat niet.</summary>
public sealed class SmtpMail(SmtpOptions options) : IMailSender
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(15);

    public bool Enabled => options.Host.Length > 0 && options.User.Length > 0 && options.Password.Length > 0;

    public async Task SendAsync(string to, string subject, string text)
    {
        using CancellationTokenSource timeout = new(Timeout);
        CancellationToken stop = timeout.Token;
        using TcpClient client = new();
        await client.ConnectAsync(options.Host, options.Port, stop);
        await using Stream stream = await SecureAsync(client.GetStream(), stop);
        using StreamReader reader = new(stream, Encoding.ASCII);
        string from = options.From;

        await ExpectAsync("220", "verbinding");
        await SayAsync("EHLO picturecheck", "250", "EHLO");
        await SayAsync($"AUTH PLAIN {Base64($"\0{options.User}\0{options.Password}")}", "235", "aanmelden");
        await SayAsync($"MAIL FROM:<{from}>", "250", "afzender");
        await SayAsync($"RCPT TO:<{to}>", "250", "ontvanger");
        await SayAsync("DATA", "354", "DATA");
        string date = DateTimeOffset.UtcNow.ToString("ddd, dd MMM yyyy HH:mm:ss '+0000'", CultureInfo.InvariantCulture);
        await SayAsync(string.Join("\r\n",
        [
            $"From: PictureCheck <{from}>", $"To: <{to}>", $"Subject: {Header(subject)}",
            $"Date: {date}", $"Message-ID: <{Guid.NewGuid()}@{from.Split('@')[^1]}>",
            "Auto-Submitted: auto-generated", "MIME-Version: 1.0", "Content-Type: text/plain; charset=utf-8", "Content-Transfer-Encoding: quoted-printable",
            "", .. QuotedPrintable(text), ".",
        ]), "250", "bericht");
        await WriteAsync("QUIT");

        async Task SayAsync(string line, string code, string step)
        {
            await WriteAsync(line);
            await ExpectAsync(code, step);
        }

        async Task WriteAsync(string line)
        {
            await stream.WriteAsync(Encoding.ASCII.GetBytes($"{line}\r\n"), stop);
            await stream.FlushAsync(stop);
        }

        // Een antwoord kan uit meer regels bestaan; de laatste heeft geen streepje na de code.
        async Task ExpectAsync(string code, string step)
        {
            string? line;
            do
            {
                line = await reader.ReadLineAsync(stop);
            }
            while (line is { Length: > 3 } && line[3] == '-');
            if (line is null || !line.StartsWith(code, StringComparison.Ordinal))
            {
                throw new IOException($"SMTP: {step} gaf {(line is { Length: >= 3 } ? line[..3] : "geen antwoord")}");
            }
        }
    }

    private async Task<Stream> SecureAsync(NetworkStream plain, CancellationToken stop)
    {
        if (options.PlainForTest)
        {
            return plain;
        }

        SslStream secure = new(plain);
        await secure.AuthenticateAsClientAsync(new SslClientAuthenticationOptions { TargetHost = options.Host }, stop);
        return secure;
    }

    // Alleen coderen wat niet anders kan: spamfilters wantrouwen onnodig base64.
    private static string Header(string text) => text.All(c => c is >= ' ' and <= '~') ? text : $"=?UTF-8?B?{Base64(text)}?=";

    // Leesbare tekst, in regels van hoogstens 76 tekens (RFC 2045).
    private static IEnumerable<string> QuotedPrintable(string text)
    {
        foreach (string source in text.ReplaceLineEndings("\n").Split('\n'))
        {
            byte[] bytes = Encoding.UTF8.GetBytes(source);
            StringBuilder line = new();
            for (int i = 0; i < bytes.Length; i++)
            {
                byte b = bytes[i];
                // Een spatie aan het eind valt anders weg.
                bool plain = (b is >= 33 and <= 126 && b != '=') || (b == ' ' && i < bytes.Length - 1);
                string part = plain ? ((char)b).ToString() : $"={b:X2}";
                if (line.Length + part.Length > 75)
                {
                    yield return Stuff($"{line}=");
                    line.Clear();
                }

                line.Append(part);
            }

            yield return Stuff(line.ToString());
        }

        // Een punt aan het begin betekent in SMTP het einde van het bericht.
        static string Stuff(string line) => line.StartsWith('.') ? $"=2E{line[1..]}" : line;
    }

    private static string Base64(string text) => Convert.ToBase64String(Encoding.UTF8.GetBytes(text));
}

public sealed record SmtpOptions(string Host, int Port, string User, string Password, string From, bool PlainForTest)
{
    public static SmtpOptions Parse(string? host, string? port, string? user, string? password, string? from, string? tls) => new(
        host ?? "", int.TryParse(port, out int number) ? number : 465, user ?? "",
        string.Concat((password ?? "").Where(c => !char.IsWhiteSpace(c))), // Google toont een app-wachtwoord met spaties
        string.IsNullOrEmpty(from) ? user ?? "" : from,
        // Zonder TLS gaat het wachtwoord leesbaar over de lijn, dus dat kan alleen voor een test op deze machine.
        tls == "false" && host == "127.0.0.1");
}
