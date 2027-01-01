using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using PictureCheck.Application.Data;

namespace PictureCheck.Application;

public static class Setup
{
    public static IServiceCollection AddPictureCheck(this IServiceCollection services, string database)
    {
        string connection = new SqliteConnectionStringBuilder { DataSource = database }.ToString();
        services.AddDbContext<GameDb>(options => options.UseSqlite(connection).UseQueryTrackingBehavior(QueryTrackingBehavior.NoTracking));
        services.AddSingleton<BackgroundJobs>().AddSingleton<Notifier>();
        services.AddScoped<Caller>().AddScoped<Guard>().AddScoped<GameFlow>().AddScoped<Members>().AddScoped<Names>().AddScoped<Passwords>().AddScoped<Cleanup>().AddScoped<Accounts>()
            .AddScoped<Groups>().AddScoped<GroupViews>().AddScoped<Admin>().AddScoped<PushDelivery>().AddScoped<Upkeep>();
        return services;
    }
}
