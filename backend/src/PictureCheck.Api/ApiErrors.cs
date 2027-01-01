using PictureCheck.Application;
using PictureCheck.Domain;

namespace PictureCheck.Api;

/// <summary>Elke fout in de API wordt JSON met een tekst in de taal van de speler.</summary>
public sealed class ApiErrors(RequestDelegate next, ILogger<ApiErrors> log)
{
    public async Task InvokeAsync(HttpContext context, Caller caller)
    {
        ApiRequest.Identify(context, caller);
        context.Response.Headers.CacheControl = "no-store";
        context.Response.Headers.XContentTypeOptions = "nosniff";
        try
        {
            await next(context);
        }
        catch (GameException e) when (!context.Response.HasStarted)
        {
            await WriteAsync(context, e.Status, Texts.Translate(caller.Language, $"error.{e.Key}", e.Values));
        }
        catch (OperationCanceledException) when (context.RequestAborted.IsCancellationRequested)
        {
        }
        catch (Exception e) when (!context.Response.HasStarted)
        {
            log.LogError(e, "Verzoek mislukt: {Method} {Path}", context.Request.Method, context.Request.Path);
            await WriteAsync(context, e is BadHttpRequestException bad ? bad.StatusCode : 500, Texts.Translate(caller.Language, "error.generic"));
        }
    }

    private static Task WriteAsync(HttpContext context, int status, string error)
    {
        context.Response.StatusCode = status;
        return context.Response.WriteAsJsonAsync(new { error });
    }
}
