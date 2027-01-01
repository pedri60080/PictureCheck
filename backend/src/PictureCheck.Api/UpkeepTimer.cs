using PictureCheck.Application;

namespace PictureCheck.Api;

public sealed class UpkeepTimer(IServiceScopeFactory scopes, ILogger<UpkeepTimer> log) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using PeriodicTimer timer = new(TimeSpan.FromMinutes(5));
        do
        {
            try
            {
                await using AsyncServiceScope scope = scopes.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<Upkeep>().RunAsync();
            }
            catch (Exception e)
            {
                log.LogError(e, "Het onderhoud is mislukt");
            }
        }
        while (await timer.WaitForNextTickAsync(stoppingToken));
    }
}
