using System.Collections.Concurrent;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;

namespace PictureCheck.Application;

/// <summary>Werk waar de speler niet op hoeft te wachten, zoals meldingen versturen.</summary>
public sealed class BackgroundJobs(IServiceScopeFactory scopes, ILogger<BackgroundJobs> log)
{
    private readonly ConcurrentDictionary<Task, bool> running = [];

    public void Run(Func<IServiceProvider, Task> work)
    {
        Task job = Task.Run(async () =>
        {
            try
            {
                await using AsyncServiceScope scope = scopes.CreateAsyncScope();
                await work(scope.ServiceProvider);
            }
            catch (Exception e)
            {
                log.LogError(e, "Achtergrondtaak mislukt");
            }
        });
        running[job] = true;
        job.ContinueWith(done => running.TryRemove(done, out _), TaskScheduler.Default);
    }

    /// <summary>Wacht tot al het lopende werk klaar is.</summary>
    public Task WhenIdleAsync() => Task.WhenAll(running.Keys);
}
