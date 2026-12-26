package com.kro.console.access;

import com.fasterxml.jackson.annotation.JsonIgnore;
import java.time.Instant;
import java.util.List;

public record Person(String id, String name, String mail, String via, String title, List<String> groups, boolean service, @JsonIgnore boolean sample, Instant lastSeen) {}
