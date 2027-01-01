using PictureCheck.Domain;
using static PictureCheck.Domain.Rules;

namespace PictureCheck.Tests;

public class RulesTests
{
    [Fact]
    public void Points_rise_the_longer_a_word_is_open()
    {
        double[] hours = [-1, 0, 0.24, 0.25, 0.5, 0.75, 1, 2, 3, 4, 6, 8, 10.9, 11, 13, 16];
        Assert.Equal([1, 1, 1, 2, 3, 4, 6, 10, 15, 20, 26, 33, 33, 41, 50, 50], hours.Select(h => PointsFor((long)(h * Hour))));
        Assert.Equal((15 * Minute, 2), NextPoints(0));
        Assert.Equal((Hour, 6), NextPoints((long)(0.8 * Hour)));
        Assert.Equal((11 * Hour, 41), NextPoints(10 * Hour));
        Assert.Null(NextPoints(13 * Hour));
    }

    [Fact]
    public void Bonus_and_penalty_follow_the_points()
    {
        Assert.Equal([1, 2, 5, 8, 25], new[] { 1, 3, 10, 15, 50 }.Select(BonusFor));
        Assert.Equal([10, 10, 20, 25, 25], new[] { 1, 10, 20, 26, 50 }.Select(PenaltyFor));
    }

    [Fact]
    public void Larger_groups_need_more_votes()
    {
        // Van 2 tot en met 20 spelers, en 30. De functies krijgen iedereen behalve de maker of kiezer.
        int[] sizes = [.. Enumerable.Range(2, 19), 30];
        Assert.Equal([1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 8], sizes.Select(n => VotesNeeded(n - 1)));
        Assert.Equal([1, 2, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 15], sizes.Select(n => RefusalsNeeded(n - 1)));
        Assert.Equal([1, 2, 2, 3, 10], new[] { 1, 2, 6, 7, 29 }.Select(ReportsNeeded));
    }

    [Theory]
    [InlineData(1, 0, 3, 0, "approved")]
    [InlineData(1, 0, 4, 0, null)]
    [InlineData(1, 1, 3, 0, null)]
    [InlineData(0, 2, 4, 0, "rejected")]
    [InlineData(0, 0, 4, 2 * Hour, "approved")]
    [InlineData(0, 1, 4, 2 * Hour, "rejected")]
    [InlineData(1, 1, 4, 2 * Hour, "approved")]
    public void Verdict_needs_enough_votes_or_enough_time(int up, int down, int voters, long age, string? expected) =>
        Assert.Equal(expected, Verdict(up, down, voters, age));
}
