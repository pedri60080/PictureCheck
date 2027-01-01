using PictureCheck.Domain;
using static PictureCheck.Domain.PlayClock;
using static PictureCheck.Domain.Rules;

namespace PictureCheck.Tests;

public class PlayClockTests
{
    private const string Nl = DefaultZone;

    private static long At(string text) => DateTimeOffset.Parse(text).ToUnixTimeMilliseconds();

    [Theory]
    [InlineData(Nl, Nl)]
    [InlineData("Mars/Base", null)]
    [InlineData("../etc/passwd", null)]
    [InlineData("", null)]
    [InlineData(null, null)]
    public void Only_real_zones_are_valid(string? zone, string? expected) => Assert.Equal(expected, ValidZone(zone));

    [Theory]
    [InlineData("22:59:59", false)]
    [InlineData("23:00:00", true)]
    [InlineData("03:00:00", true)]
    [InlineData("06:59:59", true)]
    [InlineData("07:00:00", false)]
    public void The_night_is_from_23_to_7(string time, bool night) =>
        Assert.Equal(night, NightUntil(At($"2027-01-10T{time}+01:00"), Nl) is not null);

    [Fact]
    public void The_clock_stands_still_at_night()
    {
        Assert.Equal(At("2027-01-11T07:00:00+01:00"), NightUntil(At("2027-01-10T23:30:00+01:00"), Nl));
        Assert.Equal(2 * Hour, PlayTime(At("2027-01-10T22:00:00+01:00"), At("2027-01-11T08:00:00+01:00"), Nl));
        Assert.Equal(0, PlayTime(At("2027-01-10T23:30:00+01:00"), At("2027-01-11T05:00:00+01:00"), Nl));
        Assert.Equal(At("2027-01-11T15:00:00+01:00"), AfterPlay(At("2027-01-10T15:00:00+01:00"), WordLifetime, Nl)); // een onderwerp duurt een etmaal
        Assert.Equal(At("2027-01-10T08:00:00+01:00"), AfterPlay(At("2027-01-10T02:00:00+01:00"), Hour, Nl));
        Assert.Equal(At("2027-01-11T07:30:00+01:00"), AfterPlay(At("2027-01-10T22:30:00+01:00"), Hour, Nl));
        Assert.Equal([[At("2027-01-10T23:00:00+01:00"), At("2027-01-11T07:00:00+01:00")]],
            NightsBetween(At("2027-01-10T15:00:00+01:00"), At("2027-01-11T15:00:00+01:00"), Nl));
    }

    [Fact]
    public void The_night_ends_at_7_when_the_clocks_change()
    {
        Assert.Equal(At("2027-03-28T07:00:00+02:00"), NightUntil(At("2027-03-27T23:30:00+01:00"), Nl));
        Assert.Equal(At("2027-10-31T07:00:00+01:00"), NightUntil(At("2027-10-30T23:30:00+02:00"), Nl));
        Assert.Equal(2 * Hour, PlayTime(At("2027-03-27T22:00:00+01:00"), At("2027-03-28T08:00:00+02:00"), Nl));
    }
}
