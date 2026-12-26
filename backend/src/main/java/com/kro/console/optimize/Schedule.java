package com.kro.console.optimize;

import java.time.DateTimeException;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.List;

/** Weekly hours in one time zone. days are 1 for Monday to 7 for Sunday. When to is before from, the hours run past midnight. */
public record Schedule(List<Integer> days, String from, String to, String zone) {
    public boolean covers(Instant moment) {
        ZonedDateTime t = moment.atZone(ZoneId.of(zone));
        LocalTime time = t.toLocalTime();
        LocalTime start = LocalTime.parse(from);
        LocalTime end = LocalTime.parse(to);
        boolean today = on(t.getDayOfWeek());
        if (start.isBefore(end)) {
            return today && !time.isBefore(start) && time.isBefore(end);
        }
        return today && !time.isBefore(start) || on(t.getDayOfWeek().minus(1)) && time.isBefore(end);
    }

    private boolean on(DayOfWeek day) {
        return days.contains(day.getValue());
    }

    /** The part of a week that is covered, from 0 to 1. */
    public double share() {
        double hours = (LocalTime.parse(to).toSecondOfDay() - LocalTime.parse(from).toSecondOfDay()) / 3600d;
        return (hours <= 0 ? hours + 24 : hours) * days.stream().distinct().count() / 168;
    }

    /** What is wrong with it, or null. */
    public String problem() {
        if (days == null || days.isEmpty() || days.stream().anyMatch(d -> d == null || d < 1 || d > 7)) {
            return "Choose at least one day.";
        }
        try {
            LocalTime.parse(from);
            LocalTime.parse(to);
            ZoneId.of(zone);
            return from.equals(to) ? "The start and the end must differ." : null;
        } catch (DateTimeException | NullPointerException e) {
            return "Enter the times as 08:00 and a time zone such as Asia/Kolkata.";
        }
    }
}
